import type { KfRouteIntent } from '@meiliclub/shared';

/**
 * 前置意图分类结果的通道无关形状（自 wechat-kf/kf-intent.service 上移）。
 * 分类器本身留各通道（KF=KfIntentService；mall v1 无分类）。
 */
export interface KfIntentResult {
  intent: KfRouteIntent;
  confidence: number;
  product?: { id: string; name: string; slug: string };
}
