import { Injectable } from '@nestjs/common';
import { SidebarProfileService } from './sidebar-profile.service';
import { SidebarProductsService } from './sidebar-products.service';
import { SidebarCouponService } from './sidebar-coupon.service';
import { MarketingRunService } from '../../marketing/services/marketing-run.service';

// ─── 出参形状（前端 recommendations.ts 对齐） ─────────────────

export interface RecommendationItem {
  product: { id: string; name: string; priceFen: number; slug: string; category: string | null };
  score: number;
  /** 推荐理由（模板字符串，≤2 条，纯展示不调 LLM） */
  reasons: string[];
}

export interface CouponRecommendation {
  template: {
    id: string;
    name: string;
    validDays: number;
    totalCount: number | null;
    issuedCount: number;
    remaining: number | null;
    product: { id: string; name: string; priceFen: number; coverImage: string | null } | null;
  };
  reason: string;
  /** 营销引擎建议（F13）：携带 MarketingRun id，发券时回写 CONFIRMED / 忽略时 DISMISSED */
  runId?: string;
  isAiSuggestion?: boolean;
}

export interface SidebarRecommendations {
  products: RecommendationItem[];
  coupons: CouponRecommendation[];
}

const TOP_PRODUCTS = 5;
const TOP_COUPONS = 3;
const HIGH_VALUE_FEN = 10_000; // 对齐 SidebarTagsService.highValueFen（单笔 ≥ ¥100）
const DAY_MS = 86_400_000;

/**
 * 画像驱动的产品/兑换卡推荐（纯规则引擎，零 LLM 零写库）：
 * 信号 = 订单品类分布 + CYCLE 复购周期记忆 + 券关联 + 品类深度 + 高客单价档位。
 * 理由即命中即 push 的模板字符串；P1 红线：只做展示，发送仍走人工确认链路。
 */
@Injectable()
export class SidebarRecommendService {
  constructor(
    private readonly profileService: SidebarProfileService,
    private readonly productsService: SidebarProductsService,
    private readonly couponService: SidebarCouponService,
    private readonly marketingRunService: MarketingRunService,
  ) {}

  async recommendFor(
    externalUserId: string,
    member: { userId: string; corpId: string },
  ): Promise<SidebarRecommendations> {
    // 营销建议（F13）与规则推荐并行查询；建议查询失败不阻断推荐主链路
    const [profile, products, templates, suggestionRuns] = await Promise.all([
      this.profileService.getProfile(externalUserId, member),
      this.productsService.listProducts(),
      this.couponService.listTemplates(),
      this.marketingRunService
        .listPendingSuggestionsByExternalUserId(externalUserId)
        .catch(() => []),
    ]);

    const paidOrders = (profile.orders as any[]).filter(
      (o) => o.status === 'PAID' || o.status === 'SHIPPED' || o.status === 'COMPLETED',
    );

    // 品类信号：top2 品类 + 各品类计数 + 各品类/单品最近支付时间
    const catCount = new Map<string, number>();
    const lastPaidByCat = new Map<string, number>();
    const lastPaidByProduct = new Map<string, number>();
    for (const o of paidOrders) {
      const t = o.paidAt ? new Date(o.paidAt).getTime() : null;
      if (o.category) {
        catCount.set(o.category, (catCount.get(o.category) ?? 0) + 1);
        const prev = lastPaidByCat.get(o.category);
        if (t && (!prev || t > prev)) lastPaidByCat.set(o.category, t);
      }
      if (o.productId) {
        const prev = lastPaidByProduct.get(o.productId);
        if (t && (!prev || t > prev)) lastPaidByProduct.set(o.productId, t);
      }
    }
    const topCats = [...catCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([cat]) => cat);

    // 复购周期：CYCLE 记忆 content 解析「N 天」取最大值（解析失败该信号跳过）
    let cycleDays: number | null = null;
    for (const m of (profile.memories as any[]) ?? []) {
      if (m.type !== 'CYCLE') continue;
      const hit = /(\d+)\s*天/.exec(String(m.content ?? ''));
      if (hit) cycleDays = Math.max(cycleDays ?? 0, Number(hit[1]));
    }

    // 券信号：有库存的 template → productId
    const templatesByProduct = new Map<string, (typeof templates)[number]>();
    for (const t of templates) {
      if (t.remaining !== null && t.remaining <= 0) continue;
      if (t.product?.id && !templatesByProduct.has(t.product.id)) {
        templatesByProduct.set(t.product.id, t);
      }
    }

    const hasHighValueTag = (profile.tags as any[]).some((t) => t.name === '高客单价');
    const now = Date.now();
    const daysSince = (t: number | undefined) =>
      t === undefined ? null : Math.max(0, Math.floor((now - t) / DAY_MS));

    const scored: RecommendationItem[] = products.map((p, sortIndex) => {
      let score = 0;
      const reasons: string[] = [];
      const catRank = p.category ? topCats.indexOf(p.category) : -1;

      // S1 品类偏好（主信号）
      if (catRank === 0 || catRank === 1) {
        score += catRank === 0 ? 30 : 18;
        reasons.push(`偏好${p.category}，回购正当时`);
      }
      // S2 复购周期到期（该单品或其品类上次支付距今 ≥ 周期×0.8）
      if (cycleDays) {
        const lastPaid =
          lastPaidByProduct.get(p.id) ?? (p.category ? lastPaidByCat.get(p.category) : undefined);
        const since = daysSince(lastPaid);
        if (since !== null && since >= cycleDays * 0.8) {
          score += 25;
          const bought = lastPaidByProduct.has(p.id);
          reasons.push(
            bought
              ? `上次买的「${p.name}」按周期该补货了`
              : `按 ${cycleDays} 天使用周期，差不多该回购了`,
          );
        }
      }
      // S3 券助攻
      if (templatesByProduct.has(p.id)) {
        score += 20;
        reasons.push('有专属优惠可领');
      }
      // S4 品类复购深度
      const count = p.category ? (catCount.get(p.category) ?? 0) : 0;
      if (count >= 2) {
        score += 15;
        reasons.push(`您已购 ${count} 件${p.category}类产品`);
      }
      // S5 高客单价 × 高价品
      if (hasHighValueTag && p.priceFen >= HIGH_VALUE_FEN) {
        score += 10;
        reasons.push('符合您的品质档位');
      }
      // S6 兜底曝光：零信号新客也有内容（sort 序微递减保稳定排序）
      if (score === 0) {
        score = 5 - sortIndex * 0.1;
        reasons.push('在售好物');
      }
      return { product: p, score, reasons: reasons.slice(0, 2) };
    });

    const topProducts = [...scored].sort((a, b) => b.score - a.score).slice(0, TOP_PRODUCTS);

    // 券推荐：关联产品 ∈ top5（理由跟随产品）或品类 ∈ topCats（品类理由）；按关联产品分降序取 3
    const scoreByProductId = new Map(topProducts.map((r) => [r.product.id, r]));
    const catByProductId = new Map(products.map((p) => [p.id, p.category]));
    const couponHits: (CouponRecommendation & { _score: number })[] = [];
    for (const t of templates) {
      if (t.remaining !== null && t.remaining <= 0) continue;
      const hit = t.product?.id ? scoreByProductId.get(t.product.id) : undefined;
      if (hit) {
        couponHits.push({
          template: t,
          reason: hit.reasons[0] ? `${hit.reasons[0]}，可发兑换卡` : '有专属优惠可领',
          _score: hit.score,
        });
        continue;
      }
      // 品类命中：模板绑定品（category 经产品目录映射）∈ 客户常买品类
      const cat = t.product?.id ? (catByProductId.get(t.product.id) ?? null) : null;
      if (cat && topCats.includes(cat)) {
        couponHits.push({ template: t, reason: `您常买${cat}，这张券用得上`, _score: 15 });
      }
    }
    const coupons: CouponRecommendation[] = couponHits
      .sort((a, b) => b._score - a._score)
      .slice(0, TOP_COUPONS)
      .map(({ template, reason }) => ({ template, reason }));

    // 营销引擎建议置顶（F13）：模板与库存校验后 merge 进券行头部；
    // AI 理由（run.decision.reason）直接作为 why 文案展示，销售一键确认/忽略。
    const aiCoupons: CouponRecommendation[] = [];
    for (const run of suggestionRuns) {
      const templateId = run.strategy?.couponTemplateId;
      const t = templateId ? templates.find((x) => x.id === templateId) : undefined;
      if (!t) continue;
      if (t.remaining !== null && t.remaining <= 0) continue;
      const decision = run.decision as { reason?: string } | null;
      aiCoupons.push({
        template: t,
        reason: decision?.reason ?? `AI 建议：${run.strategy?.name ?? '发放兑换卡'}`,
        runId: run.id,
        isAiSuggestion: true,
      });
    }

    return { products: topProducts, coupons: [...aiCoupons, ...coupons] };
  }
}
