/**
 * 档位：对话动作，不是语气程度。
 * 稳住 = 不推进 / 说清 = 给依据 / 推进 = 收口；UPSELL 是横向「加一件」，不在纵向轴上。
 * 命名刻意用普通动词——隐喻只留在产品名「副驾」上。
 */
export type Gear = 'STEADY' | 'CLARIFY' | 'ADVANCE' | 'UPSELL';

export const GEAR_ORDER: Gear[] = ['STEADY', 'CLARIFY', 'ADVANCE'];

/** 档位中文名（唯一展示真源） */
export const GEAR_LABEL: Record<Gear, string> = {
  STEADY: '稳住',
  CLARIFY: '说清',
  ADVANCE: '推进',
  UPSELL: '加推',
};

/** 档位一句话解释（下拉里显示，帮销售理解"这一档在做什么"） */
export const GEAR_HINT: Record<Gear, string> = {
  STEADY: '先接住情绪，不报价不催',
  CLARIFY: '给成分与依据，建立信任',
  ADVANCE: '给理由给台阶，收口成交',
  UPSELL: '顺带加一件，不提紧迫感',
};

/**
 * 档位 → 后端归因策略（CopilotStrategy 枚举不变，历史报表口径连续）。
 * 稳住/推进都落 B_EMOTIONAL：wire 枚举只做归因标签，persona 由 gear 决定。
 */
export const GEAR_STRATEGY: Record<Gear, 'A_RATIONAL' | 'B_EMOTIONAL' | 'C_UPSELL'> = {
  STEADY: 'B_EMOTIONAL',
  CLARIFY: 'A_RATIONAL',
  ADVANCE: 'B_EMOTIONAL',
  UPSELL: 'C_UPSELL',
};
