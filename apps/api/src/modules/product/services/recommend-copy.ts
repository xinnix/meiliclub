/**
 * 「今日为你选」推荐理由文案——纯模板拼真实快照。
 * 诚实红线(2026-11-11 处方化拍板):理由=选品依据的真实陈述——什么信号把商品选中,
 * 就展示什么信号;零 LLM、不虚构数字/匹配度。匿名或 aiPersonalization=false 的用户
 * 只出通用理由(HOT/NEW/FEATURED),个人化文案模板在无数据时不会被调用。
 * 渲染失败由调用方静默降级(前端回落 shortDescription)。
 */

/** 理由类型(与选品信号一一对应,优先级序见 recommendation.service) */
export type RecommendReasonType =
  | 'REPURCHASE'
  | 'PREFERENCE'
  | 'VIEWED'
  | 'HOT'
  | 'NEW'
  | 'FEATURED';

export interface RecommendReason {
  type: RecommendReasonType;
  text: string;
}

const DAY_MS = 24 * 3600 * 1000;
/** 理由行防御截断(卡片两行显示,服务端上限放宽到两行容量;视觉溢出由 CSS line-clamp 收口) */
const TEXT_MAX = 40;
/** 月份展示(买家视角真实收货月份) */
function monthLabel(date: Date): number {
  return date.getMonth() + 1;
}

function clamp(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/** 距今天数(与 greeting.ts 同口径) */
export function daySince(date: Date, now: Date): number {
  return Math.floor((now.getTime() - date.getTime()) / DAY_MS) + 1;
}

/**
 * 理由文案六模板。facts 全部来自真实快照,缺失字段在服务层就不会进入对应分支;
 * 文案内禁止 undefined(模板变量全部有硬兜底或必传)。
 */
export function buildReason(
  type: RecommendReasonType,
  facts: {
    /** REPURCHASE:最近一次确认收货时间 */
    confirmedAt?: Date;
    /** REPURCHASE:使用周期天数(文案口径「按 N 天一个使用周期」不重复,greeting 已承担) */
    cycleDays?: number;
    /** PREFERENCE:命中的偏好词(用户自填 favorites 之一) */
    favorite?: string;
    /** HOT:近 30 天真实已售件数(OrderItem quantity 合计) */
    soldCount?: number;
  },
): RecommendReason {
  switch (type) {
    case 'REPURCHASE': {
      const m = facts.confirmedAt ? monthLabel(facts.confirmedAt) : null;
      return {
        type,
        text: clamp(m ? `你 ${m} 月买过它,现在补正合适` : '你买过它,现在补正合适', TEXT_MAX),
      };
    }
    case 'PREFERENCE': {
      const fav = facts.favorite?.trim();
      return {
        type,
        text: clamp(fav ? `按你偏好的「${fav}」挑的` : '按你填的偏好挑的', TEXT_MAX),
      };
    }
    case 'VIEWED':
      return { type, text: '你最近看过它' };
    case 'HOT': {
      const n = facts.soldCount != null && facts.soldCount > 0 ? Math.floor(facts.soldCount) : null;
      return { type, text: clamp(n ? `本月热销,已售 ${n} 件` : '本月热销款', TEXT_MAX) };
    }
    case 'NEW':
      return { type, text: '新上架,给你留意着' };
    case 'FEATURED':
      return { type, text: '本期主推' };
  }
}
