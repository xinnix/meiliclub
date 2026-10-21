import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
}));

import * as fs from 'fs/promises';
import { MomentPublishService } from './moment-publish.service';

/**
 * MomentPublishService.readImageBuffer 分流测试：
 * 本域绝对 URL（存量草稿）/ 相对路径 → fs 本地读（禁止回环请求自身）；
 * 外部 URL → FileStorage 签名后 fetch。
 */

const readFileMock = vi.mocked(fs.readFile);

const SERVER_URL = 'https://wesale.classmaster.cn';

function createService(serverUrl: string = SERVER_URL) {
  const settings = {
    get: (key: string) => (key === 'SERVER_URL' ? serverUrl : undefined),
  };
  const fileStorage = {
    getSignedUrl: vi.fn().mockResolvedValue('https://signed.example.com/x?sig=1'),
  };
  const config = { get: () => './uploads' };
  const service = new MomentPublishService(
    {} as any,
    settings as any,
    {} as any,
    fileStorage as any,
    config as any,
  );
  return { service, fileStorage };
}

describe('MomentPublishService.readImageBuffer', () => {
  beforeEach(() => {
    readFileMock.mockReset();
    readFileMock.mockResolvedValue(Buffer.from('img-bytes'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('本域绝对 URL（存量数据）：剥域后走 fs 本地读，不 fetch、不签名', async () => {
    const { service, fileStorage } = createService();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await (service as any).readImageBuffer(
      `${SERVER_URL}/images/moment_draft/1792410127584-abc.png`,
    );

    expect(readFileMock).toHaveBeenCalledWith(
      expect.stringContaining('uploads/images/moment_draft/1792410127584-abc.png'),
    );
    expect(fileStorage.getSignedUrl).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.filename).toBe('1792410127584-abc.png');
  });

  it('相对路径：直接 fs 本地读', async () => {
    const { service, fileStorage } = createService();

    const result = await (service as any).readImageBuffer('images/moment_draft/local.png');

    expect(readFileMock).toHaveBeenCalledWith(
      expect.stringContaining('uploads/images/moment_draft/local.png'),
    );
    expect(fileStorage.getSignedUrl).not.toHaveBeenCalled();
    expect(result.filename).toBe('local.png');
  });

  it('外部 URL：签名后 fetch，文件名取 pathname 末段', async () => {
    const { service, fileStorage } = createService();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(4),
    });
    vi.stubGlobal('fetch', fetchMock);
    fileStorage.getSignedUrl.mockResolvedValue('https://cdn.example.com/signed?sig=1');

    const result = await (service as any).readImageBuffer('https://cdn.example.com/raw/photo.jpg');

    expect(fileStorage.getSignedUrl).toHaveBeenCalledWith('https://cdn.example.com/raw/photo.jpg');
    expect(fetchMock).toHaveBeenCalledWith('https://cdn.example.com/signed?sig=1');
    expect(result.filename).toBe('photo.jpg');
  });

  it('外部 URL fetch 失败：抛出含状态码的错误', async () => {
    const { service } = createService();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));

    await expect(
      (service as any).readImageBuffer('https://cdn.example.com/gone.png'),
    ).rejects.toThrow('图片读取失败(HTTP 404)');
  });

  it('SERVER_URL 与落库域名不一致时：URL 视为外部，走 fetch 分支（不误写本地）', async () => {
    const { service } = createService('https://other.example.com');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }),
    );

    await (service as any).readImageBuffer(`${SERVER_URL}/images/moment_draft/a.png`);

    expect(readFileMock).not.toHaveBeenCalled();
  });
});

// ============================================
// P2.5：发表回执（get_moment_task）+ 互动数据（get_moment_detail）同步
// ============================================

function createSyncService(wecomApi: Record<string, any>, prisma: Record<string, any>) {
  const api = {
    getAccessToken: vi.fn().mockResolvedValue('token-test'),
    ...wecomApi,
  };
  const settings = {
    get: (key: string) =>
      key === 'WX_WORK_CORP_ID'
        ? 'corp-test'
        : key === 'WX_WORK_SECRET'
          ? 'secret-test'
          : undefined,
  };
  const service = new MomentPublishService(
    prisma as any,
    settings as any,
    api as any,
    { getSignedUrl: vi.fn() } as any,
    { get: () => './uploads' } as any,
  );
  return service;
}

function createPrismaMock(draftRow: Record<string, any> = {}) {
  return {
    momentDraft: {
      findFirst: vi.fn(),
      findUnique: vi.fn().mockResolvedValue({ id: 'd1', ...draftRow }),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'd1', ...data })),
    },
  };
}

describe('MomentPublishService 发表回执（P2.5 P0）', () => {
  const baseDraft = { id: 'd1', momentId: 'mom_1' };

  it('task_list 归一化：2=已发表 / 1=未发表（2026-10-21 真机实测结构）', async () => {
    const wecomApi = {
      getMomentTask: vi.fn().mockResolvedValue({
        errcode: 0,
        next_cursor: '',
        task_list: [
          { userid: 'a', publish_status: 2 },
          { userid: 'b', publish_status: 1 },
        ],
      }),
    };
    const prisma = createPrismaMock();
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncPublishReceipt(baseDraft);

    expect(wecomApi.getMomentTask).toHaveBeenCalledWith(expect.any(String), 'mom_1', '');
    expect(prisma.momentDraft.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: {
        publishStatus: [
          { userid: 'a', published: true },
          { userid: 'b', published: false },
        ],
        publishSyncedAt: expect.any(Date),
      },
    });
  });

  it('next_cursor 分页：循环取全（cap 10 页）', async () => {
    const wecomApi = {
      getMomentTask: vi
        .fn()
        .mockImplementation((_token: string, _mid: string, cursor: string) =>
          cursor === ''
            ? Promise.resolve({
                errcode: 0,
                next_cursor: 'c1',
                task_list: [{ userid: 'a', publish_status: 2 }],
              })
            : Promise.resolve({
                errcode: 0,
                next_cursor: '',
                task_list: [{ userid: 'b', publish_status: 1 }],
              }),
        ),
    };
    const prisma = createPrismaMock();
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncPublishReceipt(baseDraft);

    expect(wecomApi.getMomentTask).toHaveBeenCalledTimes(2);
    expect(wecomApi.getMomentTask).toHaveBeenLastCalledWith(expect.any(String), 'mom_1', 'c1');
    const arg = prisma.momentDraft.update.mock.calls[0][0];
    expect(arg.data.publishStatus).toEqual([
      { userid: 'a', published: true },
      { userid: 'b', published: false },
    ]);
  });

  it('errcode≠0：只记同步时间不存脏数据（下轮重试或 30d 退役兜底）', async () => {
    const wecomApi = {
      getMomentTask: vi.fn().mockResolvedValue({ errcode: 84061, errmsg: 'moment 不存在' }),
    };
    const prisma = createPrismaMock();
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncPublishReceipt(baseDraft);

    const arg = prisma.momentDraft.update.mock.calls[0][0];
    expect(arg.data.publishSyncedAt).toBeInstanceOf(Date);
    expect('publishStatus' in arg.data).toBe(false);
  });

  it('task_list 缺失/为空（任务刚创建企微侧尚未生成明细）：只记同步时间', async () => {
    const wecomApi = {
      getMomentTask: vi.fn().mockResolvedValue({ errcode: 0, next_cursor: '', task_list: [] }),
    };
    const prisma = createPrismaMock();
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncPublishReceipt(baseDraft);

    const arg = prisma.momentDraft.update.mock.calls[0][0];
    expect('publishStatus' in arg.data).toBe(false);
  });

  it('momentId 为空直接跳过（不调企微）', async () => {
    const wecomApi = { getMomentTask: vi.fn() };
    const prisma = createPrismaMock();
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncPublishReceipt({ id: 'd1', momentId: null });

    expect(wecomApi.getMomentTask).not.toHaveBeenCalled();
    expect(prisma.momentDraft.update).not.toHaveBeenCalled();
  });
});

describe('MomentPublishService 互动数据（P2.5 P1，get_moment_comments）', () => {
  const baseDraft = { id: 'd1', momentId: 'mom_1' };

  it('顶层 like_list/comment_list → 计数 + 列表（≤500 截断）', async () => {
    const likes = Array.from({ length: 501 }, (_, i) => ({
      userid: `u${i}`,
      createtime: 1700000000,
    }));
    const wecomApi = {
      getMomentComments: vi.fn().mockResolvedValue({
        errcode: 0,
        like_list: likes,
        comment_list: [{ userid: 'c1', createtime: 1700000001 }],
      }),
    };
    const prisma = createPrismaMock();
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncInteractions(baseDraft);

    expect(wecomApi.getMomentComments).toHaveBeenCalledWith(expect.any(String), 'mom_1');
    const arg = prisma.momentDraft.update.mock.calls[0][0];
    expect(arg.data.interactions.likeCount).toBe(501);
    expect(arg.data.interactions.commentCount).toBe(1);
    expect(arg.data.interactions.likeList).toHaveLength(500); // 截断
    expect(arg.data.interactionsSyncedAt).toBeInstanceOf(Date);
  });

  it('双字段均缺（空返回）：只记同步时间不存脏结构', async () => {
    const wecomApi = { getMomentComments: vi.fn().mockResolvedValue({ errcode: 0 }) };
    const prisma = createPrismaMock();
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncInteractions(baseDraft);

    const arg = prisma.momentDraft.update.mock.calls[0][0];
    expect('interactions' in arg.data).toBe(false);
    expect(arg.data.interactionsSyncedAt).toBeInstanceOf(Date);
  });

  it('post 抛错（如 60011 未开通互动数据权限）：只记同步时间防 cron 热循环', async () => {
    const wecomApi = {
      getMomentComments: vi
        .fn()
        .mockRejectedValue(new Error('企业微信 API 错误: no privilege (errcode: 60011)')),
    };
    const prisma = createPrismaMock();
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncInteractions(baseDraft);

    const arg = prisma.momentDraft.update.mock.calls[0][0];
    expect('interactions' in arg.data).toBe(false);
    expect(arg.data.interactionsSyncedAt).toBeInstanceOf(Date);
  });
});

describe('MomentPublishService 手动刷新（syncStatus）', () => {
  it('TASK_CREATED 草稿：强制拉回执+互动（绕过 cron 节流）后返回最新行', async () => {
    const wecomApi = {
      getMomentTask: vi
        .fn()
        .mockResolvedValue({
          errcode: 0,
          next_cursor: '',
          task_list: [{ userid: 'a', publish_status: 2 }],
        }),
      getMomentComments: vi
        .fn()
        .mockResolvedValue({ errcode: 0, like_list: [{ userid: 'c1' }], comment_list: [] }),
    };
    const prisma = createPrismaMock();
    prisma.momentDraft.findFirst.mockResolvedValue({
      id: 'd1',
      status: 'TASK_CREATED',
      momentId: 'mom_1',
      jobId: null,
    });
    const service = createSyncService(wecomApi, prisma);

    await service.syncStatus('d1');

    expect(wecomApi.getMomentTask).toHaveBeenCalled();
    expect(wecomApi.getMomentComments).toHaveBeenCalled();
    expect(prisma.momentDraft.findUnique).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });

  it('SUBMITTED 草稿：仍走原 jobid 查询链路（不碰回执）', async () => {
    const wecomApi = {
      getMomentTask: vi.fn(),
      getMomentComments: vi.fn(),
      getMomentTaskResult: vi.fn().mockResolvedValue({ status: 1 }),
    };
    const prisma = createPrismaMock();
    prisma.momentDraft.findFirst.mockResolvedValue({
      id: 'd1',
      status: 'SUBMITTED',
      momentId: null,
      jobId: 'job1',
    });
    prisma.momentDraft.update.mockResolvedValue({ id: 'd1', status: 'SUBMITTED' });
    const service = createSyncService(wecomApi, prisma);

    await service.syncStatus('d1');

    expect(wecomApi.getMomentTaskResult).toHaveBeenCalled();
    expect(wecomApi.getMomentTask).not.toHaveBeenCalled();
    expect(wecomApi.getMomentComments).not.toHaveBeenCalled();
  });
});

describe('MomentPublishService cron 扫描（P2.5）', () => {
  it('syncPublishReceipts：只扫 TASK_CREATED+有 momentId+过节流的草稿并逐条同步', async () => {
    const wecomApi = {
      getMomentTask: vi.fn().mockResolvedValue({ errcode: 0, moment: { publish_status: [] } }),
    };
    const prisma = createPrismaMock();
    prisma.momentDraft.findMany.mockResolvedValue([{ id: 'd1', momentId: 'mom_1' }]);
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncPublishReceipts();

    const where = prisma.momentDraft.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('TASK_CREATED');
    expect(where.momentId).toEqual({ not: null });
    expect(wecomApi.getMomentTask).toHaveBeenCalledWith(expect.any(String), 'mom_1', '');
  });

  it('syncInteractionsSweep：同样只扫 TASK_CREATED 草稿', async () => {
    const wecomApi = {
      getMomentComments: vi.fn().mockResolvedValue({ errcode: 0, like_list: [], comment_list: [] }),
    };
    const prisma = createPrismaMock();
    prisma.momentDraft.findMany.mockResolvedValue([{ id: 'd1', momentId: 'mom_1' }]);
    const service = createSyncService(wecomApi, prisma);

    await (service as any).syncInteractionsSweep();

    const where = prisma.momentDraft.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('TASK_CREATED');
    expect(wecomApi.getMomentComments).toHaveBeenCalled();
  });
});
