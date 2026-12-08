import { describe, expect, it, vi } from 'vitest';
import { NotImplementedException, NotFoundException } from '@nestjs/common';
import { StaffContentListQuerySchema, StaffContentPublishInputSchema } from '@meiliclub/shared';
import { StaffContentService, buildStaffContentScopeWhere } from './staff-content.service';
import type { StaffIdentity } from '../staff.tokens';

/**
 * M5-M1 员工端营销内容面单测：范围可见性矩阵（HQ/DEALER 辖区命中与越界/
 * STORE 本人或本店/无范围标记不可见）、发布回填幂等（同平台一次、异平台两条）、
 * 统计三指标聚合、receipt upsert。Prisma 按 staff 模块既有 spec 范式 mock。
 */

const HQ: StaffIdentity = {
  accountId: 'acc-hq',
  staffExtId: 1,
  scope: 'HQ',
  dealerId: 1,
  name: '总部',
};
const DEALER: StaffIdentity = {
  accountId: 'acc-d1',
  staffExtId: 2,
  scope: 'DEALER',
  dealerId: 88,
  name: '经销商88',
};
const STORE: StaffIdentity = {
  accountId: 'acc-s1',
  staffExtId: 3,
  scope: 'STORE',
  dealerId: 501, // 一物一码门店节点 id（Store.externalId 同源）
  name: '店长小美',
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
    return { service: new StaffContentService(prisma as any), prisma, receiptState };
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

  it('remix 端点 501 占位（M5-M2）', () => {
    const { service } = setup();
    expect(() => service.remix()).toThrow(NotImplementedException);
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
});
