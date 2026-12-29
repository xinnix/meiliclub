import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { UserServiceProfileService } from '../../service-desk/services/user-service-profile.service';
import { SettingsService } from '../../settings/settings.service';
import {
  buildReason,
  daySince,
  type RecommendReason,
  type RecommendReasonType,
} from './recommend-copy';
import { EXCLUDE_DISPLAY_ONLY_PRODUCTS } from './display-only.util';

/**
 * 「今日为你选」推荐引擎——理由与选品同源(诚实红线)。
 * 什么信号把商品选进来,就展示什么信号:先按真实数据命中信号,再按信号优先级排序,
 * 选中商品的理由文案由 recommend-copy 纯模板生成。零 LLM。
 *
 * 信号优先级:REPURCHASE(回购窗口)> PREFERENCE(偏好命中)> VIEWED(近期浏览)
 *   > HOT(30 天真实销量)> NEW(30 天内新品)> FEATURED(sort 前 3 运营主推位)。
 * 个人化信号(前三个)仅「登录 + aiPersonalization=true」时参与;匿名/关闸走通用池。
 * 任一信号收集失败静默降级(宁可通用理由,不可白屏)。
 */

const DAY_MS = 24 * 3600 * 1000;
/** 复购窗口默认天数(用户未自填 cycleDays 时的兜底;平台参数填 0 = 关闭,与 reminder 同口径) */
const REPURCHASE_WINDOW_DAYS_DEFAULT = 35;
/** 复购窗口提前量:周期结束前 7 天即可推荐(与 reminder REPURCHASE_WINDOW offsetDays 对齐) */
const REPURCHASE_LEAD_DAYS = 7;
/** 浏览信号回看窗口 */
const VIEWED_DAYS = 14;
/** 新品判定(上架 30 天内) */
const NEW_DAYS = 30;
/** 热销统计窗口与门槛(近 30 天已售件数 ≥3 才算热销) */
const HOT_DAYS = 30;
const HOT_MIN_SOLD = 3;
/** 运营主推位:sort 前 3(理由文案「本期主推」= 运营排序事实,不多推) */
const FEATURED_TOP = 3;

const TIER: Record<RecommendReasonType, number> = {
  REPURCHASE: 1,
  PREFERENCE: 2,
  VIEWED: 3,
  HOT: 4,
  NEW: 5,
  FEATURED: 6,
};

/** 与 getActive 同款字段 + createdAt(NEW 判定;多下发的字段前端无感) */
const PRODUCT_SELECT = {
  id: true,
  name: true,
  slug: true,
  shortDescription: true,
  coverImage: true,
  priceFen: true,
  originalPriceFen: true,
  billingCycle: true,
  features: true,
  category: true,
  trialDays: true,
  createdAt: true,
} satisfies Prisma.ProductSelect;

export type ProductCandidate = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>;

export interface ProductRecommendation extends ProductCandidate {
  reason: RecommendReason | null;
}

/** 个人化信号集(userId 存在且 aiPersonalization=true 时收集;任一查询失败整体弃用) */
export interface PersonalSignals {
  /** 商品 id → 最近一次确认收货时间(COMPLETED 单,含存量 Order.productId 回落) */
  repurchase: Map<string, Date>;
  /** 用户自填使用周期天数(>0) */
  cycleDays: number;
  /** 自声明偏好词(favorites 原值,文案引用) */
  favorites: string[];
  /** 自声明禁忌词(只做排除) */
  taboo: string[];
  /** 近期浏览过的商品 slug */
  viewedSlugs: Set<string>;
}

// ─── 纯函数(单测锚点)──────────────────────────────────────────

/** 关键词命中:favorite/taboo 词(去空白小写)作为子串出现在 商品类目+品名 中 */
export function matchKeyword(
  keywords: string[],
  product: Pick<ProductCandidate, 'category' | 'name'>,
): string | null {
  const hay = `${product.category ?? ''} ${product.name}`.toLowerCase();
  for (const kw of keywords) {
    const k = kw.trim().toLowerCase();
    if (k && hay.includes(k)) return kw;
  }
  return null;
}

/**
 * 选品排序:逐商品取最高优先级命中信号 → 信号档位升序(同档保持 sort 序,稳定)→ 截 take。
 * FEATURED 仅 sort 前 FEATURED_TOP(理由=运营排序事实);其余无命中商品 reason=null,
 * 前端回落 shortDescription(卖点文案)。
 */
export function rankProducts(
  products: ProductCandidate[],
  facts: {
    now: Date;
    take: number;
    personal: PersonalSignals | null;
    /** 商品 id → 近 30 天已售件数 */
    hotSold: Map<string, number>;
  },
): ProductRecommendation[] {
  const { now, take, personal, hotSold } = facts;

  // taboo 只做排除,不出理由(负向过滤,先于一切信号)
  const candidates = personal
    ? products.filter((p) => matchKeyword(personal.taboo, p) == null)
    : products;

  const decorated = candidates.map((product, index) => {
    let hit: { type: RecommendReasonType; reason: RecommendReason } | null = null;
    const assign = (type: RecommendReasonType, reason: RecommendReason) => {
      if (!hit) hit = { type, reason };
    };

    if (personal) {
      const confirmedAt = personal.repurchase.get(product.id);
      if (confirmedAt && daySince(confirmedAt, now) >= personal.cycleDays - REPURCHASE_LEAD_DAYS) {
        assign('REPURCHASE', buildReason('REPURCHASE', { confirmedAt }));
      }
      const favorite = matchKeyword(personal.favorites, product);
      if (favorite) assign('PREFERENCE', buildReason('PREFERENCE', { favorite }));
      if (personal.viewedSlugs.has(product.slug)) {
        assign('VIEWED', buildReason('VIEWED', {}));
      }
    }

    const sold = hotSold.get(product.id) ?? 0;
    if (sold >= HOT_MIN_SOLD) assign('HOT', buildReason('HOT', { soldCount: sold }));

    if (now.getTime() - product.createdAt.getTime() <= NEW_DAYS * DAY_MS) {
      assign('NEW', buildReason('NEW', {}));
    }

    if (index < FEATURED_TOP) assign('FEATURED', buildReason('FEATURED', {}));

    return {
      product,
      index,
      tier: hit ? TIER[hit.type] : TIER.FEATURED + 1,
      reason: hit ? hit.reason : null,
    };
  });

  decorated.sort((a, b) => a.tier - b.tier || a.index - b.index);

  return decorated.slice(0, take).map(({ product, reason }) => ({ ...product, reason }));
}

// ─── 服务(信号收集 + 组装)──────────────────────────────────────

@Injectable()
export class RecommendationService {
  private readonly logger = new Logger(RecommendationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly profileService: UserServiceProfileService,
    private readonly settings: SettingsService,
  ) {}

  async getRecommendations(userId: string | null, take = 6): Promise<ProductRecommendation[]> {
    const products = await this.prisma.product.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        marketingOnly: false,
        ...EXCLUDE_DISPLAY_ONLY_PRODUCTS,
      },
      orderBy: { sort: 'asc' },
      select: PRODUCT_SELECT,
    });
    if (products.length === 0) return [];

    const now = new Date();
    // 通用信号与个人化信号分开兜底:任一收集失败降级为空,不影响另一侧
    const hotSold = await this.collectHotSold(now).catch(() => new Map<string, number>());
    const personal = userId
      ? await this.collectPersonalSignals(userId, now).catch((err: unknown) => {
          this.logger.warn(`collectPersonalSignals failed, degrade to general: ${String(err)}`);
          return null;
        })
      : null;

    return rankProducts(products, { now, take, personal, hotSold });
  }

  /** 热销:近 30 天付费单(OrderItem 明细聚合;存量无明细老单不计入,排序用途可接受) */
  private async collectHotSold(now: Date): Promise<Map<string, number>> {
    const since = new Date(now.getTime() - HOT_DAYS * DAY_MS);
    const rows = await this.prisma.orderItem.groupBy({
      by: ['productId'],
      where: {
        order: { paidAt: { gte: since }, status: { in: ['PAID', 'SHIPPED', 'COMPLETED'] } },
      },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: 'desc' } },
    });
    return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? 0]));
  }

  /** 个人化信号:回购(真实订单)+ 偏好/禁忌(自声明)+ 浏览(事件流) */
  private async collectPersonalSignals(userId: string, now: Date): Promise<PersonalSignals> {
    const profile = await this.profileService.get(userId);
    if (!profile.aiPersonalization) {
      // 源头关闸(红线 3 简化版):视同匿名,只出通用理由
      throw new Error('aiPersonalization disabled');
    }
    const prefs = profile.preferences;

    const repurchase = await this.collectRepurchase(userId, prefs?.cycleDays);

    const since = new Date(now.getTime() - VIEWED_DAYS * DAY_MS);
    const events = await this.prisma.event.findMany({
      where: { userId, type: 'behavior.product_viewed', occurredAt: { gte: since } },
      orderBy: { occurredAt: 'desc' },
      take: 50,
      select: { payload: true },
    });
    const viewedSlugs = new Set<string>();
    for (const e of events) {
      const slug = readPayloadString(e.payload, 'slug');
      if (slug) viewedSlugs.add(slug);
    }

    return {
      repurchase,
      cycleDays: this.resolveCycleDays(prefs?.cycleDays) ?? 0,
      favorites: prefs?.favorites ?? [],
      taboo: prefs?.taboo ?? [],
      viewedSlugs,
    };
  }

  /** 最近一次确认收货时间(按商品;含存量单 Order.productId 回落) */
  private async collectRepurchase(
    userId: string,
    userCycleDays: number | null | undefined,
  ): Promise<Map<string, Date>> {
    const map = new Map<string, Date>();
    if (this.resolveCycleDays(userCycleDays) == null) return map; // 平台参数 0 = 关闭复购信号

    const orders = await this.prisma.order.findMany({
      where: { userId, status: 'COMPLETED', confirmedAt: { not: null } },
      orderBy: { confirmedAt: 'desc' },
      take: 50,
      select: { productId: true, confirmedAt: true, items: { select: { productId: true } } },
    });
    for (const order of orders) {
      if (!order.confirmedAt) continue;
      const productIds = order.items.map((i) => i.productId);
      if (order.productId) productIds.push(order.productId); // 存量单明细缺失回落
      for (const pid of productIds) {
        if (!map.has(pid)) map.set(pid, order.confirmedAt); // confirmedAt 倒序,首个即最新
      }
    }
    return map;
  }

  /**
   * 周期解析(轻量复刻 reminder resolveCycleDays 优先级链):
   * 用户自填 cycleDays → 平台参数 SERVICE_REPURCHASE_WINDOW_DAYS(0=关闭返回 null)→ 默认 35。
   * 已知偏差(自觉决策):不复刻「题被禁用不采信旧答案」守卫——理由行是软信号非提醒派生。
   */
  private resolveCycleDays(userCycleDays: number | null | undefined): number | null {
    if (userCycleDays != null && userCycleDays > 0) return Math.floor(userCycleDays);
    const raw = this.settings.get('SERVICE_REPURCHASE_WINDOW_DAYS');
    if (raw === undefined || raw === '') return REPURCHASE_WINDOW_DAYS_DEFAULT;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null; // 填 0/非法 = 关闭
    return Math.floor(n);
  }
}

/** payload JsonValue 安全读字符串(沿 greeting readProductName 模式) */
function readPayloadString(payload: unknown, key: string): string | null {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const v = (payload as Record<string, unknown>)[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}
