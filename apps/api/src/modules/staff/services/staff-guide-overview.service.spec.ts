import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuideOverviewResponse } from '@meiliclub/shared';
import type { StaffIdentity } from '../staff.tokens';
import {
  STAFF_GUIDE_OVERVIEW_ERRORS,
  StaffGuideOverviewService,
} from './staff-guide-overview.service';
import {
  ItemcodeNetworkError,
  ItemcodeApiError,
} from '../../itemcode/services/itemcode-client.service';

const dealerStaff: StaffIdentity = {
  accountId: 'acct_dealer',
  staffExtId: 501,
  scope: 'DEALER',
  dealerId: 55,
  name: '经销商甲',
  identities: [],
};
const hqStaff: StaffIdentity = {
  accountId: 'acct_hq',
  staffExtId: 1,
  scope: 'HQ',
  dealerId: 1,
  name: '总部乙',
  identities: [],
};
const storeStaff: StaffIdentity = { ...dealerStaff, scope: 'STORE' };
const selfStaff: StaffIdentity = { ...dealerStaff, scope: 'SELF' };

function monoPayload(overrides: Partial<GuideOverviewResponse> = {}): GuideOverviewResponse {
  return {
    days: 30,
    generatedAt: '2026-12-20T02:00:00.000Z',
    summary: {
      guideCount: 2,
      activeGuideCount: 1,
      storeCount: 2,
      visitedStoreCount: 1,
      visitRate: 0.5,
    },
    guides: [
      {
        guideExtId: 301,
        name: '王小丽',
        guideCode: 'MD0301',
        phoneTail: '0001',
        status: 1,
        ownerType: 'DEALER',
        dealerId: 55,
        dealerName: '华东经销商',
        storeCount: 2,
        visitedStoreCount: 1,
        visitRate: 0.5,
        lastVisitAt: '2026-12-19T09:30:00.000Z',
      },
      {
        guideExtId: 302,
        name: '李小红',
        guideCode: null,
        phoneTail: '0002',
        status: 1,
        ownerType: 'HQ',
        dealerId: null,
        dealerName: null,
        storeCount: 1,
        visitedStoreCount: 0,
        visitRate: 0,
        lastVisitAt: null,
      },
    ],
    stores: [
      {
        storeExtId: 88,
        name: '滨江银泰店',
        dealerId: 55,
        dealerName: '华东经销商',
        managingGuides: [
          {
            guideExtId: 301,
            name: '王小丽',
            ownerType: 'DEALER',
            visited: true,
            lastVisitAt: '2026-12-19T09:30:00.000Z',
          },
        ],
        visitCount: 2,
        visited: true,
        lastVisitAt: '2026-12-19T09:30:00.000Z',
      },
      {
        storeExtId: 89,
        name: '西湖店',
        dealerId: 55,
        dealerName: '华东经销商',
        managingGuides: [
          {
            guideExtId: 302,
            name: '李小红',
            ownerType: 'HQ',
            visited: false,
            lastVisitAt: null,
          },
        ],
        visitCount: 0,
        visited: false,
        lastVisitAt: null,
      },
    ],
    ...overrides,
  };
}

function createCtx() {
  const prisma: any = {
    storeHealthSnapshot: {
      findFirst: vi.fn(async () => ({ date: '2026-12-19' }) as any),
      findMany: vi.fn(async () => [{ storeExternalId: 88, totalScore: 42.5, grade: 'RED' }] as any),
    },
  };
  const mono: any = { queryGuideOverview: vi.fn(async () => monoPayload()) };
  const service = new StaffGuideOverviewService(prisma, mono);
  return { service, prisma, mono };
}

describe('StaffGuideOverviewService', () => {
  let ctx: ReturnType<typeof createCtx>;
  beforeEach(() => {
    ctx = createCtx();
  });

  describe('scope 校验', () => {
    it.each(['STORE', 'SELF'] as const)('%s → 403 Forbidden，不调 mono', async (scope) => {
      const staff = scope === 'STORE' ? storeStaff : selfStaff;
      await expect(ctx.service.overview(staff, { days: 30 })).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.FORBIDDEN,
        status: 403,
      });
      expect(ctx.mono.queryGuideOverview).not.toHaveBeenCalled();
      expect(ctx.prisma.storeHealthSnapshot.findFirst).not.toHaveBeenCalled();
    });

    it('DEALER / HQ 通过并回传 scope', async () => {
      const d = await ctx.service.overview(dealerStaff, { days: 30 });
      expect(d.scope).toBe('DEALER');
      const h = await ctx.service.overview(hqStaff, { days: 7, dealerId: 55 });
      expect(h.scope).toBe('HQ');
      expect(ctx.mono.queryGuideOverview).toHaveBeenLastCalledWith(1, { days: 7, dealerId: 55 });
    });
  });

  describe('mono 上游异常', () => {
    it('网络失败 → 503 UPSTREAM_UNAVAILABLE，不返回伪造 0/空', async () => {
      ctx.mono.queryGuideOverview.mockRejectedValueOnce(new ItemcodeNetworkError('ECONNRESET'));
      const err = await ctx.service.overview(dealerStaff, { days: 30 }).catch((e) => e);
      expect(err).toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.UPSTREAM_UNAVAILABLE,
        status: 503,
      });
      expect(ctx.prisma.storeHealthSnapshot.findFirst).not.toHaveBeenCalled();
    });

    it('响应契约错（ItemcodeApiError RESPONSE_INVALID）→ 503', async () => {
      ctx.mono.queryGuideOverview.mockRejectedValueOnce(
        new ItemcodeApiError('响应不符合契约', 'RESPONSE_INVALID', 200, {}),
      );
      await expect(ctx.service.overview(dealerStaff, { days: 30 })).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.UPSTREAM_UNAVAILABLE,
        status: 503,
      });
    });

    it('mono 403 SCOPE_DENIED → 403 Forbidden', async () => {
      const scopeErr = new ItemcodeApiError('该经销商不在您的范围内', 'SCOPE_DENIED', 403, {});
      scopeErr.name = 'ItemcodeScopeError';
      ctx.mono.queryGuideOverview.mockRejectedValueOnce(scopeErr);
      await expect(
        ctx.service.overview(dealerStaff, { days: 30, dealerId: 99 }),
      ).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.SCOPE_DENIED,
        status: 403,
      });
    });
  });

  describe('health 合并与汇总', () => {
    it('取最新 date 批次，合并 totalScore/grade；无快照 → null；redStoreCount 统计 RED', async () => {
      const res = await ctx.service.overview(dealerStaff, { days: 30 });

      expect(ctx.prisma.storeHealthSnapshot.findFirst).toHaveBeenCalledWith({
        orderBy: { date: 'desc' },
        select: { date: true },
      });
      expect(ctx.prisma.storeHealthSnapshot.findMany).toHaveBeenCalledWith({
        where: { date: '2026-12-19', storeExternalId: { in: [88, 89] } },
        select: { storeExternalId: true, totalScore: true, grade: true },
      });

      expect(res.stores[0]).toMatchObject({
        storeExternalId: 88,
        storeName: '滨江银泰店',
        health: { totalScore: 42.5, grade: 'RED' },
        managingGuides: [{ guideExtId: 301 }],
        visitCount: 2,
        visited: true,
      });
      expect(res.stores[1]).toMatchObject({ storeExternalId: 89, health: null });
      expect(res.summary).toEqual({
        guideCount: 2,
        activeGuideCount: 1,
        storeCount: 2,
        visitedStoreCount: 1,
        visitRate: 0.5,
        redStoreCount: 1,
      });
      expect(res.dataDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(res.guides).toHaveLength(2);
    });

    it('无任何快照（findFirst null）→ 全部 health: null，redStoreCount 0，不查 findMany', async () => {
      ctx.prisma.storeHealthSnapshot.findFirst.mockResolvedValueOnce(null);
      const res = await ctx.service.overview(dealerStaff, { days: 30 });
      expect(res.stores.every((s) => s.health === null)).toBe(true);
      expect(res.summary.redStoreCount).toBe(0);
      expect(ctx.prisma.storeHealthSnapshot.findMany).not.toHaveBeenCalled();
    });

    it('stores 为空 → 不查快照表', async () => {
      ctx.mono.queryGuideOverview.mockResolvedValueOnce(
        monoPayload({
          guides: [],
          stores: [],
          summary: {
            guideCount: 0,
            activeGuideCount: 0,
            storeCount: 0,
            visitedStoreCount: 0,
            visitRate: null,
          },
        }),
      );
      const res = await ctx.service.overview(dealerStaff, { days: 30 });
      expect(res.stores).toEqual([]);
      expect(ctx.prisma.storeHealthSnapshot.findFirst).not.toHaveBeenCalled();
    });

    it('非法 grade 收敛为 UNKNOWN（不计 RED）', async () => {
      ctx.prisma.storeHealthSnapshot.findMany.mockResolvedValueOnce([
        { storeExternalId: 88, totalScore: null, grade: 'WEIRD' },
      ]);
      const res = await ctx.service.overview(dealerStaff, { days: 30 });
      expect(res.stores[0].health).toEqual({ totalScore: null, grade: 'UNKNOWN' });
      expect(res.summary.redStoreCount).toBe(0);
    });
  });

  describe('detail', () => {
    it('找到美导 → 返回该美导下辖门店子集', async () => {
      const res = await ctx.service.detail(dealerStaff, 301, { days: 30 });
      expect(res.guide.guideExtId).toBe(301);
      expect(res.stores.map((s) => s.storeExternalId)).toEqual([88]);
      expect(res.scope).toBe('DEALER');
      expect(res.dataDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('HQ 美导 302 只返回管理的 89 店', async () => {
      const res = await ctx.service.detail(hqStaff, 302, { days: 30 });
      expect(res.stores.map((s) => s.storeExternalId)).toEqual([89]);
    });

    it('美导不存在或不在范围 → 404', async () => {
      await expect(ctx.service.detail(dealerStaff, 999, { days: 30 })).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.GUIDE_NOT_FOUND,
        status: 404,
      });
    });

    it('STORE scope 调 detail → 403', async () => {
      await expect(ctx.service.detail(storeStaff, 301, { days: 30 })).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.FORBIDDEN,
      });
      expect(ctx.mono.queryGuideOverview).not.toHaveBeenCalled();
    });
  });
});
