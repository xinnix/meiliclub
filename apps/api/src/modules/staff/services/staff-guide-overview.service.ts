import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type {
  GuideOverviewResponse,
  StaffGuideHealth,
  StaffGuideOverviewResponse,
  StaffGuideOverviewStore,
  StaffGuideDetailResponse,
  StaffGuideStoresResponse,
  StaffGuideStoresStore,
  StaffGuideStoresSaveResponse,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessException, ForbiddenBusinessException } from '../../../core/exceptions';
import { StaffMonoClientService } from './staff-mono-client.service';
import { todayStrUtc8 } from './staff-store-health.service';
import { ItemcodeApiError } from '../../itemcode/services/itemcode-client.service';
import type { StaffIdentity } from '../staff.tokens';

export const STAFF_GUIDE_OVERVIEW_ERRORS = {
  FORBIDDEN: 'STAFF_GUIDE_OVERVIEW_FORBIDDEN',
  SCOPE_DENIED: 'STAFF_GUIDE_OVERVIEW_SCOPE_DENIED',
  UPSTREAM_UNAVAILABLE: 'STAFF_GUIDE_OVERVIEW_UPSTREAM_UNAVAILABLE',
  GUIDE_NOT_FOUND: 'STAFF_GUIDE_OVERVIEW_GUIDE_NOT_FOUND',
  INVALID_PARAM: 'STAFF_GUIDE_OVERVIEW_INVALID_PARAM',
} as const;

const ALLOWED_GRADES: readonly StaffGuideHealth['grade'][] = ['GREEN', 'YELLOW', 'RED', 'UNKNOWN'];

/** item 113 写接口入参：非负整数数组（重复值由服务层去重后传 mono） */
const IdArraySchema = z.array(z.number().int().nonnegative());

/**
 * 员工端经销商美导看板（item 103）：
 * - overview：mono /open/mall/query/guide_overview 聚合 + 本地 store_health_snapshots
 *   最新可用日快照合并（health 缺 → null，不造数）；仅 DEALER / HQ 可看。
 * - detail：同源聚合后按 guideExtId 穿透，返回该美导下辖门店子集。
 * 上游异常一律 503 错误，不伪造 0/空数据；mono 403 SCOPE_DENIED 映射 403。
 */
@Injectable()
export class StaffGuideOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly monoClient: StaffMonoClientService,
  ) {}

  async overview(
    staff: StaffIdentity,
    opts: { days: number; dealerId?: number },
  ): Promise<StaffGuideOverviewResponse> {
    const scope = this.assertScope(staff);
    const days = Math.min(Math.max(opts.days, 1), 90);

    let upstream: GuideOverviewResponse;
    try {
      upstream = await this.monoClient.queryGuideOverview(staff.staffExtId, {
        days,
        dealerId: opts.dealerId,
      });
    } catch (e) {
      if (e instanceof ItemcodeApiError && e.status === 403) {
        throw new ForbiddenBusinessException(
          e.message || '无权查看该范围的美导巡店数据',
          STAFF_GUIDE_OVERVIEW_ERRORS.SCOPE_DENIED,
        );
      }
      throw new BusinessException({
        message: '美导巡店数据暂不可用，请稍后再试',
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.UPSTREAM_UNAVAILABLE,
        statusCode: 503,
      });
    }

    const { map: healthByStore } = await this.loadLatestHealth(
      upstream.stores.map((s) => s.storeExtId),
    );
    const stores: StaffGuideOverviewStore[] = upstream.stores.map((s) =>
      this.toStore(s, healthByStore),
    );
    const redStoreCount = stores.filter((s) => s.health?.grade === 'RED').length;

    return {
      scope,
      days: upstream.days,
      dataDate: todayStrUtc8(new Date()),
      summary: { ...upstream.summary, redStoreCount },
      guides: upstream.guides,
      stores,
    };
  }

  /**
   * item 113：下辖门店列表（含未被美导绑定的门店）。
   * mono includeUnbound=true 返回本辖区全部有效门店（DEALER=dealerSubtree、HQ=全部），
   * summary.storeCount 仍是「被美导绑定的门店数」→ 映射为 boundStoreCount；
   * storeCount 取本响应 stores.length。health 仍合并本地最新健康快照。
   */
  async stores(staff: StaffIdentity, opts: { days: number }): Promise<StaffGuideStoresResponse> {
    const scope = this.assertScope(staff);
    const days = Math.min(Math.max(opts.days, 1), 90);

    let upstream: GuideOverviewResponse;
    try {
      upstream = await this.monoClient.queryGuideOverview(staff.staffExtId, {
        days,
        includeUnbound: true,
      });
    } catch (e) {
      if (e instanceof ItemcodeApiError && e.status === 403) {
        throw new ForbiddenBusinessException(
          e.message || '无权查看该范围的美导巡店数据',
          STAFF_GUIDE_OVERVIEW_ERRORS.SCOPE_DENIED,
        );
      }
      throw new BusinessException({
        message: '美导巡店数据暂不可用，请稍后再试',
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.UPSTREAM_UNAVAILABLE,
        statusCode: 503,
      });
    }

    const { map: healthByStore, date: healthDate } = await this.loadLatestHealth(
      upstream.stores.map((s) => s.storeExtId),
    );
    const stores: StaffGuideStoresStore[] = upstream.stores
      .map((s) => this.toStore(s, healthByStore))
      .sort((a, b) => a.storeName.localeCompare(b.storeName, 'zh-CN'));
    const redStoreCount = stores.filter((s) => s.health?.grade === 'RED').length;

    return {
      scope,
      days: upstream.days,
      dataDate: todayStrUtc8(new Date()),
      healthDate,
      summary: {
        guideCount: upstream.summary.guideCount,
        activeGuideCount: upstream.summary.activeGuideCount,
        visitRate: upstream.summary.visitRate,
        visitedStoreCount: upstream.summary.visitedStoreCount,
        boundStoreCount: upstream.summary.storeCount,
        storeCount: stores.length,
        redStoreCount,
      },
      guides: upstream.guides,
      stores,
    };
  }

  /**
   * item 113：替换某美导下辖门店（PUT guides/:guideExtId/stores）。
   * 成功返回该美导 detail 最新结果（days=30）。mono 403→403 SCOPE_DENIED、
   * 422→422 INVALID_PARAM、其余上游异常→503。
   */
  async setGuideStores(
    staff: StaffIdentity,
    guideExtId: number,
    storeExternalIds: number[],
  ): Promise<StaffGuideDetailResponse> {
    this.assertScope(staff);
    const ids = this.parseIdList(storeExternalIds, 'storeExternalIds');
    if (!Number.isInteger(guideExtId) || guideExtId <= 0) {
      throw new BusinessException({
        message: 'guideExtId 参数无效',
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.INVALID_PARAM,
        statusCode: 400,
      });
    }
    await this.callMonoWrite(() =>
      this.monoClient.setGuideStores(staff.staffExtId, guideExtId, ids),
    );
    return this.detail(staff, guideExtId, { days: 30 });
  }

  /**
   * item 113：替换某门店管辖美导（PUT stores/:storeExternalId/guides）。
   * 返回 { ok, storeExternalId, guideExtIds: mono 保存后该门店全部绑定美导 id（升序） }。
   */
  async setStoreGuides(
    staff: StaffIdentity,
    storeExternalId: number,
    guideExtIds: number[],
  ): Promise<StaffGuideStoresSaveResponse> {
    this.assertScope(staff);
    const ids = this.parseIdList(guideExtIds, 'guideExtIds');
    if (!Number.isInteger(storeExternalId) || storeExternalId <= 0) {
      throw new BusinessException({
        message: 'storeExternalId 参数无效',
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.INVALID_PARAM,
        statusCode: 400,
      });
    }
    const res = await this.callMonoWrite(() =>
      this.monoClient.setStoreGuides(staff.staffExtId, storeExternalId, ids),
    );
    return { ok: true, storeExternalId, guideExtIds: res.guideExtIds };
  }

  async detail(
    staff: StaffIdentity,
    guideExtId: number,
    opts: { days: number; dealerId?: number },
  ): Promise<StaffGuideDetailResponse> {
    const agg = await this.overview(staff, opts);
    const guide = agg.guides.find((g) => g.guideExtId === guideExtId);
    if (!guide) {
      throw new BusinessException({
        message: '未找到该美导或不在您的范围内',
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.GUIDE_NOT_FOUND,
        statusCode: 404,
      });
    }
    const stores = agg.stores.filter((s) =>
      s.managingGuides.some((g) => g.guideExtId === guideExtId),
    );
    return {
      scope: agg.scope,
      days: agg.days,
      dataDate: agg.dataDate,
      guide,
      stores,
    };
  }

  private assertScope(staff: StaffIdentity): 'DEALER' | 'HQ' {
    if (staff.scope !== 'DEALER' && staff.scope !== 'HQ') {
      throw new ForbiddenBusinessException(
        '仅经销商或总部可查看美导巡店数据',
        STAFF_GUIDE_OVERVIEW_ERRORS.FORBIDDEN,
      );
    }
    return staff.scope;
  }

  private toStore(
    s: GuideOverviewResponse['stores'][number],
    healthByStore: Map<number, StaffGuideHealth>,
  ): StaffGuideOverviewStore {
    return {
      storeExternalId: s.storeExtId,
      storeName: s.name,
      dealerId: s.dealerId,
      dealerName: s.dealerName,
      health: healthByStore.get(s.storeExtId) ?? null,
      managingGuides: s.managingGuides,
      visitCount: s.visitCount,
      visited: s.visited,
      lastVisitAt: s.lastVisitAt,
    };
  }

  /** 写接口 id 数组 zod 校验（非负整数）+ 去重 */
  private parseIdList(ids: number[], field: string): number[] {
    const parsed = IdArraySchema.safeParse(ids);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BusinessException({
        message: `${field}: ${issue?.message || '必须是非负整数数组'}`,
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.INVALID_PARAM,
        statusCode: 400,
      });
    }
    return Array.from(new Set(parsed.data));
  }

  /** mono 写接口错误映射：403→403 SCOPE_DENIED、422→422 INVALID_PARAM、其余→503 */
  private async callMonoWrite<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ItemcodeApiError && e.status === 403) {
        throw new ForbiddenBusinessException(
          e.message || '无权调整该范围的美导门店关系',
          STAFF_GUIDE_OVERVIEW_ERRORS.SCOPE_DENIED,
        );
      }
      if (e instanceof ItemcodeApiError && e.status === 422) {
        throw new BusinessException({
          message: e.message || '美导门店关系参数无效',
          errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.INVALID_PARAM,
          statusCode: 422,
        });
      }
      throw new BusinessException({
        message: '美导门店关系保存失败，请稍后再试',
        errorCode: STAFF_GUIDE_OVERVIEW_ERRORS.UPSTREAM_UNAVAILABLE,
        statusCode: 503,
      });
    }
  }

  /** 取 store_health_snapshots 最新可用 date 那一批行，按 storeExternalId 映射 health */
  private async loadLatestHealth(
    storeExternalIds: number[],
  ): Promise<{ map: Map<number, StaffGuideHealth>; date: string | null }> {
    const map = new Map<number, StaffGuideHealth>();
    if (storeExternalIds.length === 0) return { map, date: null };
    const latest = await this.prisma.storeHealthSnapshot.findFirst({
      orderBy: { date: 'desc' },
      select: { date: true },
    });
    if (!latest) return { map, date: null };
    const rows = await this.prisma.storeHealthSnapshot.findMany({
      where: { date: latest.date, storeExternalId: { in: storeExternalIds } },
      select: { storeExternalId: true, totalScore: true, grade: true },
    });
    for (const row of rows) {
      const grade = (ALLOWED_GRADES as readonly string[]).includes(row.grade)
        ? (row.grade as StaffGuideHealth['grade'])
        : 'UNKNOWN';
      map.set(row.storeExternalId, {
        totalScore: row.totalScore ?? null,
        grade,
      });
    }
    return { map, date: latest.date };
  }
}
