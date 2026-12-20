import { Injectable } from '@nestjs/common';
import type {
  GuideOverviewResponse,
  StaffGuideHealth,
  StaffGuideOverviewResponse,
  StaffGuideOverviewStore,
  StaffGuideDetailResponse,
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
} as const;

const ALLOWED_GRADES: readonly StaffGuideHealth['grade'][] = ['GREEN', 'YELLOW', 'RED', 'UNKNOWN'];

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

    const healthByStore = await this.loadLatestHealth(upstream.stores.map((s) => s.storeExtId));
    const stores: StaffGuideOverviewStore[] = upstream.stores.map((s) => ({
      storeExternalId: s.storeExtId,
      storeName: s.name,
      dealerId: s.dealerId,
      dealerName: s.dealerName,
      health: healthByStore.get(s.storeExtId) ?? null,
      managingGuides: s.managingGuides,
      visitCount: s.visitCount,
      visited: s.visited,
      lastVisitAt: s.lastVisitAt,
    }));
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

  /** 取 store_health_snapshots 最新可用 date 那一批行，按 storeExternalId 映射 health */
  private async loadLatestHealth(
    storeExternalIds: number[],
  ): Promise<Map<number, StaffGuideHealth>> {
    const map = new Map<number, StaffGuideHealth>();
    if (storeExternalIds.length === 0) return map;
    const latest = await this.prisma.storeHealthSnapshot.findFirst({
      orderBy: { date: 'desc' },
      select: { date: true },
    });
    if (!latest) return map;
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
    return map;
  }
}
