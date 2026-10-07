/**
 * ROI 测算器算式层——机制推演，不是收益承诺。
 *
 * 所有假设常量都在此导出，并逐条展示在页面「这套账是怎么算的」折叠区，
 * 禁止为让数字更好看而调参（文案红线：全页禁用「客户实测」「平均提升 X%」）。
 *
 * 埋点路标：本阶段测算交互不上报（需动 Prisma landingPageView + api + admin 三处，
 * 伪 path hack 会污染 PV 统计）。若后续需要信号，可给 landingPageView 加可空
 * event 列，在滑杆首次拖动时（每 session 一次）上报 roi_calc_used。
 *
 * 行业模板（美妆/母婴/服装/零食）见 industries.ts：只预设输入参数与痛点叙事，
 * 不改这里的任何算式常量。
 */

export interface RoiInputs {
  /** 客服/顾问在编人数（商家自报，是模型的基准，不由容量反推） */
  agents: number;
  /** 客服人均月薪（元） */
  salary: number;
  /** 每月咨询量（次） */
  inquiries: number;
  /** 店铺客单价（元） */
  aov: number;
  /** 每月订单量（单） */
  orders: number;
  /** 复购唤醒率档位 key */
  recallTier: RecallTier;
}

/**
 * 机制假设：
 * - AI_HANDLED_SHARE：十次咨询里约六次是查订单、问用法、催发货这类标准问题，
 *   AI 客服可直接承接。刻意封顶 60%，不做「全托管」幻想。
 * - HUMAN_MONTHLY_CAPACITY：一个熟练客服每月（约 22 个工作日）可承接的会话数。
 * - RECALL_RATES：每 100 个老客里，几位因「在对的时候被问了一句」而多下一次单。
 *   默认取最低档 conservative，宁小勿大。
 */
export const RECALL_RATES = { conservative: 0.01, neutral: 0.03, optimistic: 0.05 } as const;

export type RecallTier = keyof typeof RECALL_RATES;

export const ROI_ASSUMPTIONS = {
  AI_HANDLED_SHARE: 0.6,
  HUMAN_MONTHLY_CAPACITY: 1500,
  RECALL_RATES,
} as const;

export interface RoiResult {
  /** 引入 AI 接待后，承载剩余人工咨询所需的客服人数 */
  headcountAfter: number;
  /** 或可精简的客服人数（封顶「在编 − 1」：再省也要留人处理复杂与售后） */
  savedHeads: number;
  /** 对应的每月人力费用节省（元） */
  laborSavingMonthly: number;
  /** 每月多回捞的复购订单（单） */
  recoveredOrders: number;
  /** 回捞订单对应营业额（元，不是利润） */
  recoveredRevenue: number;
  /** 一年的人力费用节省（月省 × 12，与回捞分开列，禁止加总） */
  laborSavingAnnual: number;
  /** 一年回捞的营业额（月回捞 × 12，是营业额不是利润，禁止与人力节省加总） */
  recoveredRevenueAnnual: number;
}

export function computeRoi(input: RoiInputs): RoiResult {
  const { AI_HANDLED_SHARE, HUMAN_MONTHLY_CAPACITY, RECALL_RATES } = ROI_ASSUMPTIONS;

  const headcountAfter = Math.ceil(
    (input.inquiries * (1 - AI_HANDLED_SHARE)) / HUMAN_MONTHLY_CAPACITY,
  );
  const savedHeads = Math.min(
    Math.max(input.agents - headcountAfter, 0),
    Math.max(input.agents - 1, 0),
  );
  const laborSavingMonthly = savedHeads * input.salary;
  const recoveredOrders = Math.round(input.orders * RECALL_RATES[input.recallTier]);
  const recoveredRevenue = recoveredOrders * input.aov;

  return {
    headcountAfter,
    savedHeads,
    laborSavingMonthly,
    recoveredOrders,
    recoveredRevenue,
    laborSavingAnnual: laborSavingMonthly * 12,
    recoveredRevenueAnnual: recoveredRevenue * 12,
  };
}

/** 千分位格式化。手写而非 toLocaleString，避免 SSR 与客户端水合差异。 */
export function formatThousand(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
