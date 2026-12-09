import { describe, expect, it, vi } from 'vitest';
import {
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  StaffContentListQuerySchema,
  StaffContentPublishInputSchema,
  StaffContentRemixInputSchema,
  collectStaffRemixTexts,
  parseStaffRemixContent,
} from '@meiliclub/shared';
import { StaffContentService, buildStaffContentScopeWhere } from './staff-content.service';
import type { ComplianceCheckResult } from '../../conversation/services/kf-compliance.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * M5-M1 员工端营销内容面单测：范围可见性矩阵（HQ/DEALER 辖区命中与越界/
 * STORE 本人或本店/无范围标记不可见）、发布回填幂等（同平台一次、异平台两条）、
 * 统计三指标聚合、receipt upsert。Prisma 按 staff 模块既有 spec 范式 mock。
 * M5-M2 一键成稿：缓存幂等与 refresh、违禁词命中重写一次/二次命中 422、
 * 场景关闭 503、结构解析失败重试（LLM 无本地 key，chatJson mock，实测挂账同 #11）。
 */

const HQ: StaffIdentity = {
  accountId: 'acc-hq',
  staffExtId: 1,
  scope: 'HQ',
  dealerId: 1,
  name: '总部',
  identities: [],
};
const DEALER: StaffIdentity = {
  accountId: 'acc-d1',
  staffExtId: 2,
  scope: 'DEALER',
  dealerId: 88,
  name: '经销商88',
  identities: [],
};
const STORE: StaffIdentity = {
  accountId: 'acc-s1',
  staffExtId: 3,
  scope: 'STORE',
  dealerId: 501, // 一物一码门店节点 id（Store.externalId 同源）
  name: '店长小美',
  identities: [],
};
const SELF: StaffIdentity = { ...STORE, accountId: 'acc-self', staffExtId: 4, scope: 'SELF' };

describe('buildStaffContentScopeWhere 范围可见性矩阵（M5-M1）', () => {
  const MARKER_PRESENCE = [
    { staffAccountId: { not: null } },
    { staffStoreId: { not: null } },
    { staffDealerExternalId: { not: null } },
  ];

  it('恒带：未删 + 状态窗（READY/EXPORTED/DISTRIBUTING/DISTRIBUTED）+ 有范围标记（纯企微派发不可见）', () => {
    const where = buildStaffContentScopeWhere(HQ);
    expect(where.deletedAt).toBeNull();
    expect((where.status as { in: string[] }).in).toEqual([
      'READY',
      'EXPORTED',
      'DISTRIBUTING',
      'DISTRIBUTED',
    ]);
    expect(where.OR).toEqual(MARKER_PRESENCE);
  });

  it('HQ：全量带范围标记的内容，无附加范围条件', () => {
    const where = buildStaffContentScopeWhere(HQ);
    expect(where.AND).toBeUndefined();
    expect(where.OR).toEqual(MARKER_PRESENCE);
  });

  it('DEALER：本级命中（staffDealerExternalId=本级）或下级命中（staffDealerPath 含本级）', () => {
    const where = buildStaffContentScopeWhere(DEALER);
    const scope = (where.AND as Record<string, unknown>[])[1] as { OR: unknown[] };
    expect(scope.OR).toEqual([
      { staffDealerExternalId: 88 },
      { staffDealerPath: { array_contains: [88] } },
    ]);
  });

  it('DEALER 越界：不在 OR 分支内的 staffDealerExternalId 值不会被 where 命中（结构上排除）', () => {
    const where = buildStaffContentScopeWhere(DEALER);
    const scope = (where.AND as Record<string, unknown>[])[1] as { OR: unknown[] };
    // where 里出现的外键只允许本级 88；他级（如 999）只能由数据库行差异排除
    const serialized = JSON.stringify(scope);
    expect(serialized).toContain('88');
    expect(serialized).not.toContain('999');
  });

  it('STORE/SELF：派给我本人（staffAccountId=我）或我的店（staffStoreId=本店节点）', () => {
    for (const staff of [STORE, SELF]) {
      const where = buildStaffContentScopeWhere(staff);
      const scope = (where.AND as Record<string, unknown>[])[1] as { OR: unknown[] };
      expect(scope.OR).toEqual([
        { staffAccountId: staff.accountId },
        { staffStoreId: staff.dealerId },
      ]);
    }
  });
});

describe('StaffContentService 员工端营销内容面（M5-M1）', () => {
  function taskRow(partial: Record<string, unknown> = {}) {
    return {
      id: 'ct1',
      title: '秋促朋友圈文案',
      brief: '推秋季护理套餐',
      channel: 'XIAOHONGSHU',
      contentType: 'COPY',
      status: 'READY',
      output: { variants: ['文案一'] },
      compliance: { ok: true },
      assetIds: ['asset-1'],
      staffDispatchedAt: new Date('2026-12-08T10:00:00Z'),
      ...partial,
    };
  }

  /** 默认 LLM 返回的合法小红书成稿（各用例可覆盖 mock 返回值） */
  const XHS_OK = {
    titles: ['主推标题', '备选1', '备选2'],
    body: '秋日护理套餐正文',
    tags: ['#秋促', '#美业'],
    images: ['产品主图特写'],
    hint: '自然光棚拍',
  };
  const RESOLVED_OK = {
    sceneKey: 'staff_content_remix',
    enabled: true,
    apiUrl: 'http://llm.test',
    apiKey: 'key-test',
    model: 'test-model',
    llmConfigId: 'lc1',
    temperature: null,
    thinkingParam: { type: 'disabled' as const },
  };

  /** receipt 模拟 DB 行状态（upsert/update 同步推进，读回最新） */
  function setup(prismaTaskOverrides: Record<string, unknown> = {}) {
    const receiptState: Record<string, unknown> = {
      id: 'r1',
      status: 'ALLOCATED',
      remix: null,
      publishedPlatforms: null,
      publishedAt: null,
    };
    const prisma = {
      contentTask: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn(async () => 0),
        findFirst: vi.fn().mockResolvedValue(taskRow(prismaTaskOverrides)),
      },
      staffContentReceipt: {
        upsert: vi.fn(async () => ({})),
        findUniqueOrThrow: vi.fn(async () => ({ ...receiptState })),
        update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(receiptState, data);
          return { ...receiptState };
        }),
      },
      contentAsset: {
        findMany: vi.fn(async () => [
          { id: 'asset-1', type: 'IMAGE', caption: '主图', assetUrl: 'images/a.jpg' },
        ]),
      },
      copilotTask: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      },
    };
    const agentResolver = { resolve: vi.fn(async () => ({ ...RESOLVED_OK })) };
    const llmClient = {
      chatJson: vi.fn(async (_params: { messages: Array<{ role: string; content: string }> }) =>
        JSON.stringify(XHS_OK),
      ),
    };
    const audit = { recordRun: vi.fn(async () => 'run-1') };
    const compliance = {
      checkWords: vi.fn((): ComplianceCheckResult => ({ ok: true })),
    };
    const service = new StaffContentService(
      prisma as any,
      agentResolver as any,
      llmClient as any,
      audit as any,
      compliance as any,
    );
    return { service, prisma, receiptState, agentResolver, llmClient, audit, compliance };
  }

  describe('列表筛选与统计', () => {
    it('filter=pending/published 换成对「我的 PUBLISHED 回执」的 none/some；all 不加回执条件', async () => {
      const { service, prisma } = setup();
      await service.list(STORE, StaffContentListQuerySchema.parse({ filter: 'pending' }));
      let where = (prisma.contentTask.findMany as ReturnType<typeof vi.fn>).mock.calls[0][0]
        .where as { AND: unknown[] };
      expect(JSON.stringify(where.AND[1])).toContain('"none"');

      await service.list(STORE, StaffContentListQuerySchema.parse({ filter: 'published' }));
      where = (prisma.contentTask.findMany as ReturnType<typeof vi.fn>).mock.calls[1][0].where as {
        AND: unknown[];
      };
      expect(JSON.stringify(where.AND[1])).toContain('"some"');

      await service.list(STORE, StaffContentListQuerySchema.parse({}));
      where = (prisma.contentTask.findMany as ReturnType<typeof vi.fn>).mock.calls[2][0].where as {
        AND: unknown[];
      };
      expect(where.AND[1]).toEqual({});
    });

    it('meta 三指标按可见范围聚合：dispatched=范围计数，pending=dispatched-published', async () => {
      const { service, prisma } = setup();
      prisma.contentTask.count
        .mockResolvedValueOnce(3) // filter=all 页内 total
        .mockResolvedValueOnce(7) // dispatched（范围计数）
        .mockResolvedValueOnce(2); // published（范围内已回填）
      const res = await service.list(DEALER, StaffContentListQuerySchema.parse({}));
      expect(res.meta).toEqual({ dispatched: 7, pending: 5, published: 2 });
    });

    it('行带我的回执（未查看 receiptStatus=null）；分页 skip 生效', async () => {
      const { service, prisma } = setup();
      prisma.contentTask.findMany.mockResolvedValueOnce([
        {
          ...taskRow(),
          staffContentReceipts: [
            {
              status: 'PUBLISHED',
              remix: null,
              publishedPlatforms: ['WECOM_MOMENT'],
              publishedAt: new Date(),
            },
          ],
        },
        { ...taskRow({ id: 'ct2' }), staffContentReceipts: [] },
      ]);
      prisma.contentTask.count.mockResolvedValue(2);
      const res = await service.list(
        HQ,
        StaffContentListQuerySchema.parse({ page: 2, pageSize: 10 }),
      );
      expect(res.items[0]).toMatchObject({
        id: 'ct1',
        receiptStatus: 'PUBLISHED',
        publishedPlatforms: ['WECOM_MOMENT'],
      });
      expect(res.items[1]).toMatchObject({
        id: 'ct2',
        receiptStatus: null,
        publishedPlatforms: [],
      });
      expect(prisma.contentTask.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 10 }),
      );
    });
  });

  describe('详情与 receipt upsert', () => {
    it('详情首次访问 upsert ALLOCATED（update 为空不回退已推进状态）+ 素材列表 + 回执兜底 ALLOCATED', async () => {
      const { service, prisma } = setup();
      // include 先于 upsert 读的：首访时 receipts 为空
      prisma.contentTask.findFirst.mockResolvedValueOnce({
        ...taskRow(),
        staffContentReceipts: [],
      });
      const detail = await service.getDetail(STORE, 'ct1');
      expect(prisma.staffContentReceipt.upsert).toHaveBeenCalledWith({
        where: { contentTaskId_staffAccountId: { contentTaskId: 'ct1', staffAccountId: 'acc-s1' } },
        create: { contentTaskId: 'ct1', staffAccountId: 'acc-s1' },
        update: {},
      });
      expect(detail.receipt).toMatchObject({ status: 'ALLOCATED', remix: null });
      expect(detail.assets).toEqual([
        { id: 'asset-1', type: 'IMAGE', caption: '主图', assetUrl: 'images/a.jpg' },
      ]);
      expect(detail).toMatchObject({ id: 'ct1', output: { variants: ['文案一'] } });
    });

    it('已查看过（回执存在）详情不覆盖状态', async () => {
      const { service, prisma } = setup();
      prisma.contentTask.findFirst.mockResolvedValueOnce({
        ...taskRow(),
        staffContentReceipts: [
          {
            status: 'PUBLISHED',
            remix: null,
            publishedPlatforms: ['DOUYIN'],
            publishedAt: new Date(),
          },
        ],
      });
      const detail = await service.getDetail(HQ, 'ct1');
      expect(detail.receipt).toMatchObject({ status: 'PUBLISHED', publishedPlatforms: ['DOUYIN'] });
    });

    it('范围外内容 404 且不建回执（越权不泄露存在性，同 staff-info 口径）', async () => {
      const { service, prisma } = setup();
      prisma.contentTask.findFirst.mockResolvedValueOnce(null);
      await expect(service.getDetail(STORE, 'ct1')).rejects.toThrow(NotFoundException);
      expect(prisma.staffContentReceipt.upsert).not.toHaveBeenCalled();
    });
  });

  describe('发布回填与幂等', () => {
    it('回填：publishedPlatforms 追加 + status=PUBLISHED + 自动生成已完成内容任务（每平台一条）', async () => {
      const { service, prisma, receiptState } = setup();
      // 第一次：回填小红书
      let res = await service.publish(
        DEALER,
        'ct1',
        StaffContentPublishInputSchema.parse({ platform: 'XIAOHONGSHU' }),
      );
      expect(res.taskCreated).toBe(true);
      expect(receiptState.status).toBe('PUBLISHED');
      expect(receiptState.publishedPlatforms).toEqual(['XIAOHONGSHU']);
      let task = (prisma.copilotTask.create as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
        data: Record<string, unknown>;
      };
      expect(task.data).toMatchObject({
        surface: 'STAFFAPP',
        taskType: 'STAFF_FOLLOW_UP',
        subjectType: 'CONTENT',
        status: 'DONE',
        sourceType: 'STAFF_MANUAL',
        sourceId: 'r1:XIAOHONGSHU',
        subjectRef: 'r1',
        staffAccountId: 'acc-d1',
      });
      expect(String(task.data.title)).toBe('已发布：秋促朋友圈文案（小红书）');

      // 第二次：换平台（企微朋友圈）→ 第二条任务
      res = await service.publish(
        DEALER,
        'ct1',
        StaffContentPublishInputSchema.parse({ platform: 'WECOM_MOMENT' }),
      );
      expect(res.taskCreated).toBe(true);
      expect(receiptState.publishedPlatforms).toEqual(['XIAOHONGSHU', 'WECOM_MOMENT']);
      task = (prisma.copilotTask.create as ReturnType<typeof vi.fn>).mock.calls[1][0] as {
        data: Record<string, unknown>;
      };
      expect(task.data.sourceId).toBe('r1:WECOM_MOMENT');
      expect(String(task.data.title)).toBe('已发布：秋促朋友圈文案（企微朋友圈）');
    });

    it('同平台重复回填：platforms 去重不追加 + 三元唯一撞 P2002 静默跳过（不重复建任务）', async () => {
      const { service, prisma, receiptState } = setup();
      receiptState.publishedPlatforms = ['XIAOHONGSHU'];
      prisma.copilotTask.create.mockRejectedValueOnce({ code: 'P2002' }); // 已建过该平台任务
      const res = await service.publish(
        HQ,
        'ct1',
        StaffContentPublishInputSchema.parse({ platform: 'XIAOHONGSHU' }),
      );
      expect(res.taskCreated).toBe(false);
      expect(receiptState.publishedPlatforms).toEqual(['XIAOHONGSHU']); // 去重
      expect(receiptState.status).toBe('PUBLISHED');
    });

    it('非唯一键冲突照常抛出（不吞真错误）', async () => {
      const { service, prisma } = setup();
      prisma.copilotTask.create.mockRejectedValueOnce(new Error('db down'));
      await expect(
        service.publish(HQ, 'ct1', StaffContentPublishInputSchema.parse({ platform: 'DOUYIN' })),
      ).rejects.toThrow('db down');
    });

    it('范围外内容 404，不落回执不建任务', async () => {
      const { service, prisma } = setup();
      prisma.contentTask.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.publish(HQ, 'ct1', StaffContentPublishInputSchema.parse({ platform: 'DOUYIN' })),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.staffContentReceipt.upsert).not.toHaveBeenCalled();
      expect(prisma.copilotTask.create).not.toHaveBeenCalled();
    });
  });

  describe('一键成稿 remix（M5-M2）', () => {
    const CACHED_ENTRY = {
      content: { ...XHS_OK },
      fixed: '已自动改掉 1 处不合规表述',
      generatedAt: '2026-12-08T00:00:00.000Z',
    };
    const call = (
      svc: {
        remix: (
          s: StaffIdentity,
          id: string,
          i: { platform: string; refresh?: boolean },
        ) => Promise<unknown>;
      },
      platform: 'fx' | 'xhs' | 'dy' = 'xhs',
      refresh?: boolean,
    ) =>
      svc.remix(
        STORE,
        'ct1',
        StaffContentRemixInputSchema.parse(
          refresh === undefined ? { platform } : { platform, refresh },
        ),
      ) as ReturnType<StaffContentService['remix']>;

    it('缓存幂等：remix 已有该平台且非 refresh → 直接返回缓存，不重调模型不重写库', async () => {
      const { service, receiptState, llmClient, prisma } = setup();
      receiptState.remix = { xhs: { ...CACHED_ENTRY } };
      const res = await call(service);
      expect(res).toMatchObject({
        platform: 'xhs',
        cached: true,
        fixed: '已自动改掉 1 处不合规表述',
        content: { xhs: XHS_OK }, // 契约：content 按平台键，只含所请求平台键
      });
      expect(llmClient.chatJson).not.toHaveBeenCalled();
      expect(prisma.staffContentReceipt.update).not.toHaveBeenCalled();
    });

    it('refresh=true 忽略缓存重写：重调模型并覆盖缓存；ALLOCATED→REMIXED', async () => {
      const { service, receiptState, llmClient } = setup();
      receiptState.remix = { xhs: { ...CACHED_ENTRY } };
      const res = await call(service, 'xhs', true);
      expect(res.cached).toBe(false);
      expect(llmClient.chatJson).toHaveBeenCalledTimes(1);
      expect(receiptState.status).toBe('REMIXED');
      const entry = (receiptState.remix as Record<string, any>).xhs;
      expect(entry.content).toEqual(XHS_OK);
      expect(entry.fixed).toBeNull();
      expect(entry.generatedAt).toBeTruthy();
    });

    it('首次成稿：生成→违禁词未命中→落缓存 fixed=null（审计 SUCCESS）', async () => {
      const { service, receiptState, llmClient, compliance, audit } = setup();
      const res = await call(service);
      expect(llmClient.chatJson).toHaveBeenCalledTimes(1);
      expect(compliance.checkWords).toHaveBeenCalledTimes(1);
      expect(res).toMatchObject({
        platform: 'xhs',
        cached: false,
        fixed: null,
        content: { xhs: XHS_OK },
      });
      expect(receiptState.status).toBe('REMIXED');
      expect(audit.recordRun).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'SUCCESS', sceneKey: 'staff_content_remix' }),
      );
    });

    it('违禁词命中：自动重写一次（提示词注入命中词），改写通过 → fixed 提示 + 落缓存', async () => {
      const { service, receiptState, llmClient, compliance } = setup();
      compliance.checkWords
        .mockReturnValueOnce({ ok: false, words: ['最好'] } as ComplianceCheckResult)
        .mockReturnValueOnce({ ok: true } as ComplianceCheckResult);
      const res = await call(service);
      expect(llmClient.chatJson).toHaveBeenCalledTimes(2);
      // 改写轮 system prompt 注入命中词
      const secondCall = llmClient.chatJson.mock.calls[1][0] as {
        messages: Array<{ content: string }>;
      };
      expect(secondCall.messages[0].content).toContain('最好');
      expect(res.fixed).toBe('已自动改掉 1 处不合规表述');
      expect(res.cached).toBe(false);
      expect((receiptState.remix as Record<string, any>).xhs.fixed).toBe(
        '已自动改掉 1 处不合规表述',
      );
    });

    it('违禁词二次命中：422 人工修改提示，不落缓存状态不推进', async () => {
      const { service, receiptState, llmClient, compliance, audit } = setup();
      compliance.checkWords.mockReturnValue({
        ok: false,
        words: ['最好'],
      } as ComplianceCheckResult);
      await expect(call(service)).rejects.toThrow(UnprocessableEntityException);
      expect(llmClient.chatJson).toHaveBeenCalledTimes(2);
      expect(receiptState.remix).toBeNull(); // 不落缓存
      expect(receiptState.status).toBe('ALLOCATED'); // 状态不推进
      expect(audit.recordRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'ERROR' }));
    });

    it('场景关闭 → 503 不调模型不落缓存（审计 DEGRADED）', async () => {
      const { service, receiptState, llmClient, agentResolver, audit } = setup();
      (agentResolver.resolve as any).mockResolvedValue({ ...RESOLVED_OK, enabled: false });
      await expect(call(service)).rejects.toThrow(ServiceUnavailableException);
      expect(llmClient.chatJson).not.toHaveBeenCalled();
      expect(receiptState.remix).toBeNull();
      expect(receiptState.status).toBe('ALLOCATED');
      expect(audit.recordRun).toHaveBeenCalledWith(expect.objectContaining({ status: 'DEGRADED' }));
    });

    it('LLM 连接缺失（enabled 但无 apiUrl）→ 503', async () => {
      const { service, llmClient, agentResolver } = setup();
      (agentResolver.resolve as any).mockResolvedValue({ ...RESOLVED_OK, apiUrl: undefined });
      await expect(call(service)).rejects.toThrow(ServiceUnavailableException);
      expect(llmClient.chatJson).not.toHaveBeenCalled();
    });

    it('结构解析失败：重试一次后仍畸形 → 503 不落缓存', async () => {
      const { service, receiptState, llmClient } = setup();
      llmClient.chatJson.mockResolvedValue('不是 JSON');
      await expect(call(service)).rejects.toThrow(ServiceUnavailableException);
      expect(llmClient.chatJson).toHaveBeenCalledTimes(2);
      expect(receiptState.remix).toBeNull();
    });

    it('结构解析失败重试一次成功 → 正常落缓存（两次调用）', async () => {
      const { service, receiptState, llmClient } = setup();
      llmClient.chatJson
        .mockResolvedValueOnce('garbage{{{')
        .mockResolvedValueOnce(JSON.stringify(XHS_OK));
      const res = await call(service);
      expect(llmClient.chatJson).toHaveBeenCalledTimes(2);
      expect(res.content).toEqual({ xhs: XHS_OK });
      expect(receiptState.status).toBe('REMIXED');
    });

    it('LLM 调用抛错 → 503 不落缓存', async () => {
      const { service, receiptState, llmClient } = setup();
      llmClient.chatJson.mockRejectedValue(new Error('llm down'));
      await expect(call(service)).rejects.toThrow(ServiceUnavailableException);
      expect(llmClient.chatJson).toHaveBeenCalledTimes(1);
      expect(receiptState.remix).toBeNull();
    });

    it('PUBLISHED 保持：已发布回执成稿后状态仍 PUBLISHED', async () => {
      const { service, receiptState } = setup();
      receiptState.status = 'PUBLISHED';
      await call(service);
      expect(receiptState.status).toBe('PUBLISHED');
    });

    it('范围外内容 404：不建回执不调模型', async () => {
      const { service, prisma, llmClient } = setup();
      prisma.contentTask.findFirst.mockResolvedValueOnce(null);
      await expect(call(service)).rejects.toThrow(NotFoundException);
      expect(prisma.staffContentReceipt.upsert).not.toHaveBeenCalled();
      expect(llmClient.chatJson).not.toHaveBeenCalled();
    });

    it('LLM 入参：system 带平台 JSON schema，userContent 携带任务 title 与素材 caption', async () => {
      const { service, llmClient } = setup();
      await call(service);
      const first = llmClient.chatJson.mock.calls[0][0] as unknown as {
        messages: Array<{ content: string }>;
        maxTokens: number;
        timeoutMs: number;
      };
      expect(first.maxTokens).toBe(2000);
      expect(first.messages[0].content).toContain('"titles"'); // 小红书 JSON schema
      expect(first.messages[1].content).toContain('秋促朋友圈文案'); // task.title
      expect(first.messages[1].content).toContain('主图'); // asset caption
    });
  });
});

describe('契约 schema（zod strict，M5-M1）', () => {
  it('列表查询：filter 缺省 all；字符串数字 coerce', () => {
    expect(StaffContentListQuerySchema.parse({})).toEqual({ filter: 'all', page: 1, pageSize: 20 });
    expect(StaffContentListQuerySchema.parse({ filter: 'pending', page: '2' })).toEqual({
      filter: 'pending',
      page: 2,
      pageSize: 20,
    });
  });

  it('未知字段拒绝；filter 越界值拒绝', () => {
    expect(() => StaffContentListQuerySchema.parse({ foo: 1 })).toThrow();
    expect(() => StaffContentListQuerySchema.parse({ filter: 'mine' })).toThrow();
  });

  it('发布入参：平台枚举只收三平台；未知字段拒绝', () => {
    expect(StaffContentPublishInputSchema.parse({ platform: 'DOUYIN' })).toEqual({
      platform: 'DOUYIN',
    });
    expect(() => StaffContentPublishInputSchema.parse({ platform: 'GENERIC' })).toThrow();
    expect(() => StaffContentPublishInputSchema.parse({ platform: 'DOUYIN', extra: 1 })).toThrow();
  });

  it('一键成稿入参：platform 只收 fx|xhs|dy；refresh 可选布尔；未知字段拒绝', () => {
    expect(StaffContentRemixInputSchema.parse({ platform: 'fx' })).toEqual({ platform: 'fx' });
    expect(StaffContentRemixInputSchema.parse({ platform: 'xhs', refresh: true })).toEqual({
      platform: 'xhs',
      refresh: true,
    });
    expect(() => StaffContentRemixInputSchema.parse({ platform: 'WECOM_MOMENT' })).toThrow();
    expect(() => StaffContentRemixInputSchema.parse({ platform: 'xhs', extra: 1 })).toThrow();
    expect(() => StaffContentRemixInputSchema.parse({ platform: 'xhs', refresh: 'yes' })).toThrow();
  });
});

describe('parseStaffRemixContent 三平台结构收敛（M5-M2）', () => {
  it('fx：text 必填（空/缺失/null → null）；images 去空截断；hint 缺省空串', () => {
    expect(
      parseStaffRemixContent('fx', { text: '文案', images: ['图1', '', '图2', 3], hint: null }),
    ).toEqual({
      text: '文案',
      images: ['图1', '图2', '3'],
      hint: '',
    });
    expect(parseStaffRemixContent('fx', { text: '  ' })).toBeNull();
    expect(parseStaffRemixContent('fx', {})).toBeNull();
    expect(parseStaffRemixContent('fx', null)).toBeNull();
    expect(parseStaffRemixContent('fx', '纯文本也拒绝')).toBeNull();
  });

  it('xhs：titles+body 必填；titles 截断 3；tags 保留 # 前缀', () => {
    expect(
      parseStaffRemixContent('xhs', {
        titles: ['a', 'b', 'c', 'd'],
        body: '正文',
        tags: ['#x'],
        images: [],
        hint: 'h',
      }),
    ).toEqual({ titles: ['a', 'b', 'c'], body: '正文', tags: ['#x'], images: [], hint: 'h' });
    expect(parseStaffRemixContent('xhs', { titles: [], body: '正文' })).toBeNull();
    expect(parseStaffRemixContent('xhs', { titles: ['a'] })).toBeNull(); // body 缺失
  });

  it('dy：hook+shots 必填；shots 行宽容化为 [时间段,画面,台词]（短行补空、全空行与非数组行丢弃）', () => {
    expect(
      parseStaffRemixContent('dy', {
        hook: '钩子',
        shots: [['0-3s', '产品', '台词'], ['3-10s'], '不是数组的行', []],
        tags: ['#x'],
      }),
    ).toEqual({
      hook: '钩子',
      shots: [
        ['0-3s', '产品', '台词'],
        ['3-10s', '', ''],
      ],
      tags: ['#x'],
      tip: '',
    });
    expect(parseStaffRemixContent('dy', { hook: '钩子', shots: [] })).toBeNull();
    expect(parseStaffRemixContent('dy', { shots: [['0-3s']] })).toBeNull(); // hook 缺失
  });

  it('collectStaffRemixTexts：拼接该平台全部文本字段（违禁词校验输入）', () => {
    expect(collectStaffRemixTexts('fx', { text: '文案', images: ['图'], hint: '提示' })).toEqual([
      '文案',
      '图',
      '提示',
    ]);
    expect(
      collectStaffRemixTexts('dy', {
        hook: '钩子',
        shots: [['0-3s', '画面', '台词']],
        tags: ['#x'],
        tip: '提示',
      }),
    ).toEqual(['钩子', '0-3s', '画面', '台词', '#x', '提示']);
  });
});
