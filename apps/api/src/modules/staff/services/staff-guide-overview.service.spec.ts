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
  const mono: any = {
    queryGuideOverview: vi.fn(async () => monoPayload()),
    setGuideStores: vi.fn(async (_staffId: number, guideExtId: number, storeExtIds: number[]) => ({
      ok: true as const,
      guideExtId,
      storeExtIds: [...storeExtIds].sort((a, b) => a - b),
    })),
    setStoreGuides: vi.fn(async (_staffId: number, storeExtId: number, guideExtIds: number[]) => ({
      ok: true as const,
      storeExtId,
      guideExtIds: [...guideExtIds].sort((a, b) => a - b),
    })),
  };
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

  describe('stores（item 113 下辖门店，含未绑定门店）', () => {
    function storesPayload(extraStores: GuideOverviewResponse['stores']): GuideOverviewResponse {
      const base = monoPayload();
      return {
        ...base,
        stores: [...base.stores, ...extraStores],
      };
    }

    it('scope 校验：STORE/SELF → 403，不调 mono', async () => {
      await expect(ctx.service.stores(storeStaff, { days: 30 })).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.FORBIDDEN,
        status: 403,
      });
      await expect(ctx.service.stores(selfStaff, { days: 30 })).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.FORBIDDEN,
        status: 403,
      });
      expect(ctx.mono.queryGuideOverview).not.toHaveBeenCalled();
    });

    it('调 mono includeUnbound=true；未绑定门店合并 health:null 并映射 summary', async () => {
      ctx.mono.queryGuideOverview.mockResolvedValueOnce(
        storesPayload([
          {
            storeExtId: 90,
            name: '城西店',
            dealerId: 55,
            dealerName: '华东经销商',
            managingGuides: [],
            visitCount: 0,
            visited: false,
            lastVisitAt: null,
          },
        ]),
      );
      ctx.prisma.storeHealthSnapshot.findMany.mockResolvedValueOnce([
        { storeExternalId: 88, totalScore: 42.5, grade: 'RED' },
        { storeExternalId: 89, totalScore: 70, grade: 'GREEN' },
        { storeExternalId: 90, totalScore: 65, grade: 'YELLOW' },
      ]);

      const res = await ctx.service.stores(dealerStaff, { days: 7 });

      expect(ctx.mono.queryGuideOverview).toHaveBeenCalledWith(501, {
        days: 7,
        includeUnbound: true,
      });
      expect(res.scope).toBe('DEALER');
      expect(res.days).toBe(30); // 透传 mono 返回 days
      expect(res.healthDate).toBe('2026-12-19');
      expect(res.summary).toEqual({
        guideCount: 2,
        activeGuideCount: 1,
        visitRate: 0.5,
        visitedStoreCount: 1,
        boundStoreCount: 2, // mono summary.storeCount
        storeCount: 3, // stores.length
        redStoreCount: 1,
      });
      expect(res.stores.map((s) => s.storeName)).toEqual(['滨江银泰店', '城西店', '西湖店']);
      const unbound = res.stores.find((s) => s.storeExternalId === 90);
      expect(unbound).toMatchObject({
        managingGuides: [],
        health: { totalScore: 65, grade: 'YELLOW' },
        visitCount: 0,
        visited: false,
      });
      expect(res.guides).toHaveLength(2);
      expect(res.dataDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('无任何健康快照 → healthDate null、全部 health null', async () => {
      ctx.prisma.storeHealthSnapshot.findFirst.mockResolvedValueOnce(null);
      const res = await ctx.service.stores(hqStaff, { days: 30 });
      expect(res.healthDate).toBeNull();
      expect(res.stores.every((s) => s.health === null)).toBe(true);
      expect(res.summary.redStoreCount).toBe(0);
    });

    it('stores 为空 → 不查快照表，healthDate null，storeCount 0', async () => {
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
      const res = await ctx.service.stores(dealerStaff, { days: 30 });
      expect(res.stores).toEqual([]);
      expect(res.healthDate).toBeNull();
      expect(res.summary.storeCount).toBe(0);
      expect(res.summary.boundStoreCount).toBe(0);
      expect(ctx.prisma.storeHealthSnapshot.findFirst).not.toHaveBeenCalled();
    });

    it('mono 403 → 403 SCOPE_DENIED；上游异常 → 503', async () => {
      const scopeErr = new ItemcodeApiError('范围外', 'SCOPE_DENIED', 403, {});
      scopeErr.name = 'ItemcodeScopeError';
      ctx.mono.queryGuideOverview.mockRejectedValueOnce(scopeErr);
      await expect(ctx.service.stores(dealerStaff, { days: 30 })).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.SCOPE_DENIED,
        status: 403,
      });

      ctx.mono.queryGuideOverview.mockRejectedValueOnce(new ItemcodeNetworkError('ECONNRESET'));
      await expect(ctx.service.stores(dealerStaff, { days: 30 })).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.UPSTREAM_UNAVAILABLE,
        status: 503,
      });
    });
  });

  describe('setGuideStores（item 113 替换美导下辖门店）', () => {
    it('成功：去重后调 mono，返回该美导 detail 最新结果（days=30）', async () => {
      const res = await ctx.service.setGuideStores(dealerStaff, 301, [89, 88, 89]);
      expect(ctx.mono.setGuideStores).toHaveBeenCalledWith(501, 301, [89, 88]);
      expect(ctx.mono.queryGuideOverview).toHaveBeenCalledWith(501, {
        days: 30,
        dealerId: undefined,
      });
      expect(res.guide.guideExtId).toBe(301);
      expect(res.days).toBe(30);
    });

    it('scope 拒绝 → 403，不调 mono', async () => {
      await expect(ctx.service.setGuideStores(storeStaff, 301, [88])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.FORBIDDEN,
        status: 403,
      });
      expect(ctx.mono.setGuideStores).not.toHaveBeenCalled();
    });

    it('入参非法（负数/非整数/非正整数 guideExtId）→ 400，不调 mono', async () => {
      await expect(ctx.service.setGuideStores(dealerStaff, 301, [-1])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.INVALID_PARAM,
        status: 400,
      });
      await expect(ctx.service.setGuideStores(dealerStaff, 301, [1.5])).rejects.toMatchObject({
        status: 400,
      });
      await expect(ctx.service.setGuideStores(dealerStaff, 0, [88])).rejects.toMatchObject({
        status: 400,
      });
      expect(ctx.mono.setGuideStores).not.toHaveBeenCalled();
    });

    it('mono 403 → 403 SCOPE_DENIED；422 → 422 INVALID_PARAM；其他 → 503', async () => {
      const scopeErr = new ItemcodeApiError('范围外', 'SCOPE_DENIED', 403, {});
      scopeErr.name = 'ItemcodeScopeError';
      ctx.mono.setGuideStores.mockRejectedValueOnce(scopeErr);
      await expect(ctx.service.setGuideStores(dealerStaff, 301, [88])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.SCOPE_DENIED,
        status: 403,
      });

      ctx.mono.setGuideStores.mockRejectedValueOnce(
        new ItemcodeApiError('门店不存在', 'INVALID_PARAM', 422, {}),
      );
      await expect(ctx.service.setGuideStores(dealerStaff, 301, [88])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.INVALID_PARAM,
        status: 422,
        message: '门店不存在',
      });

      ctx.mono.setGuideStores.mockRejectedValueOnce(new ItemcodeNetworkError('ECONNRESET'));
      await expect(ctx.service.setGuideStores(dealerStaff, 301, [88])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.UPSTREAM_UNAVAILABLE,
        status: 503,
      });
    });
  });

  describe('setStoreGuides（item 113 替换门店管辖美导）', () => {
    it('成功：去重后调 mono，返回远端保存后的升序 guideExtIds', async () => {
      ctx.mono.setStoreGuides.mockResolvedValueOnce({
        ok: true,
        storeExtId: 88,
        guideExtIds: [301, 302],
      });
      const res = await ctx.service.setStoreGuides(dealerStaff, 88, [302, 301, 302]);
      expect(ctx.mono.setStoreGuides).toHaveBeenCalledWith(501, 88, [302, 301]);
      expect(res).toEqual({ ok: true, storeExternalId: 88, guideExtIds: [301, 302] });
    });

    it('scope 拒绝 → 403；入参非法 → 400，不调 mono', async () => {
      await expect(ctx.service.setStoreGuides(selfStaff, 88, [301])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.FORBIDDEN,
        status: 403,
      });
      await expect(
        ctx.service.setStoreGuides(dealerStaff, 88, [-5] as unknown as number[]),
      ).rejects.toMatchObject({
        status: 400,
      });
      await expect(ctx.service.setStoreGuides(dealerStaff, 0, [301])).rejects.toMatchObject({
        status: 400,
      });
      expect(ctx.mono.setStoreGuides).not.toHaveBeenCalled();
    });

    it('mono 403 → 403；422 → 422；其他上游异常 → 503', async () => {
      const scopeErr = new ItemcodeApiError('范围外', 'SCOPE_DENIED', 403, {});
      scopeErr.name = 'ItemcodeScopeError';
      ctx.mono.setStoreGuides.mockRejectedValueOnce(scopeErr);
      await expect(ctx.service.setStoreGuides(dealerStaff, 88, [301])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.SCOPE_DENIED,
        status: 403,
      });

      ctx.mono.setStoreGuides.mockRejectedValueOnce(
        new ItemcodeApiError('美导不存在', 'INVALID_PARAM', 422, {}),
      );
      await expect(ctx.service.setStoreGuides(dealerStaff, 88, [999])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.INVALID_PARAM,
        status: 422,
      });

      ctx.mono.setStoreGuides.mockRejectedValueOnce(new ItemcodeNetworkError('ECONNRESET'));
      await expect(ctx.service.setStoreGuides(dealerStaff, 88, [301])).rejects.toMatchObject({
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.UPSTREAM_UNAVAILABLE,
        status: 503,
      });
    });
  });
});
