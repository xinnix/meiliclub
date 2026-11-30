import type { UserServiceReminder } from '@meiliclub/database';

/**
 * 首页服务台开屏文案（问候语 + 建议 chips）——纯模板拼装真实快照。
 * 红线 7：不经 LLM、不虚构（周期天数只说事实、没送券不提券、无品名不出品名 chip）。
 * 个性化来自真实数据（提醒快照 + 复购周期）而非文采；组装失败由调用方静默降级。
 */

const DAY_MS = 24 * 3600 * 1000;
/** chips 上限（横向滚动一行） */
const CHIPS_MAX = 4;
/** chip 标签里品名的截断长度（q 参数里用全名） */
const CHIP_NAME_MAX = 10;

/** 提醒行形状（prisma 行，只消费 type/occurredAt/metadata） */
export type DeskReminderRow = Pick<UserServiceReminder, 'type' | 'occurredAt' | 'metadata'>;

export interface DeskChip {
  id: string;
  label: string;
  action: { type: 'chat'; q: string } | { type: 'path'; url: string };
}

export interface DeskGreeting {
  text: string;
  /** 服务周期信号命中时的真实天数（前端不做计算，透传备展示） */
  cycleDay?: number;
  cycleTotal?: number;
  productName?: string;
}

/** 时段称呼（与 AiServiceDeskCard 演示文案口径一致） */
export function timeBucketGreeting(now: Date): string {
  const h = now.getHours();
  if (h >= 5 && h < 11) return '早上好';
  if (h >= 11 && h < 14) return '中午好';
  if (h >= 14 && h < 18) return '下午好';
  return '晚上好';
}

/** metadata 快照里读品名（JsonValue 安全读取，缺失/脏数据返回 null） */
function readProductName(metadata: unknown): string | null {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    const v = (metadata as Record<string, unknown>).productName;
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

function clampName(name: string, max: number): string {
  return name.length <= max ? name : `${name.slice(0, max)}…`;
}

/**
 * 问候语：信号优先级命中即停（周期进行中 > 有提醒 > 时段兜底）。
 * 周期信号要求：最近一条可见 DELIVERED + 品名在快照 + 周期天数启用（null=关闭）+ 第 N 天 ∈ [1, cycleDays]。
 */
export function buildGreeting(facts: {
  now: Date;
  reminders: DeskReminderRow[];
  latestDelivered: DeskReminderRow | null;
  cycleDays: number | null;
}): DeskGreeting {
  const period = timeBucketGreeting(facts.now);

  const delivered = facts.latestDelivered;
  const productName = delivered ? readProductName(delivered.metadata) : null;
  if (delivered && productName && facts.cycleDays != null && facts.cycleDays > 0) {
    const dayN = Math.floor((facts.now.getTime() - delivered.occurredAt.getTime()) / DAY_MS) + 1;
    if (dayN >= 1 && dayN <= facts.cycleDays) {
      return {
        text: `${period}。你的${productName}到第 ${dayN} 天了，按 ${facts.cycleDays} 天一个使用周期，我到点会提醒你回购。`,
        cycleDay: dayN,
        cycleTotal: facts.cycleDays,
        productName,
      };
    }
  }

  const n = facts.reminders.length;
  if (n > 0) {
    return { text: `${period}。今天有 ${n} 个服务提醒需要你看一眼，我帮你整理好了。` };
  }
  return { text: `${period}。今天没有待办，有问题随时问我。` };
}

/** 提醒类型 → chip（无品名的 DELIVERED/REPURCHASE 不出带品名的文案，走无品名变体或 null） */
function chipFromReminder(row: DeskReminderRow): DeskChip | null {
  const name = readProductName(row.metadata);
  switch (row.type) {
    case 'LOGISTICS_DELIVERED':
      return name
        ? {
            id: 'usage',
            label: `${clampName(name, CHIP_NAME_MAX)}怎么用`,
            action: { type: 'chat', q: `${name}怎么用效果最好？` },
          }
        : null;
    case 'LOGISTICS_SHIPPED':
      return {
        id: 'logistics',
        label: '包裹到哪了',
        action: { type: 'path', url: '/pages/order/list' },
      };
    case 'REPURCHASE_WINDOW':
      return {
        id: 'repurchase',
        label: name ? `回购${clampName(name, CHIP_NAME_MAX)}` : '回购装推荐',
        action: {
          type: 'chat',
          q: name
            ? `${name}快用完了，有回购装或搭配推荐吗？`
            : '我上次买的东西快用完了，有回购装或搭配推荐吗？',
        },
      };
    case 'ADVISOR_ACTION':
      return {
        id: 'advisor-action',
        label: '看看顾问建议',
        action: { type: 'path', url: '/pages/service-feed/index' },
      };
    default:
      return null;
  }
}

/** 兜底 chips（提醒不足时按序补位；顾问/客服入口常驻服务台卡，不在此重复） */
const FALLBACK_CHIPS: DeskChip[] = [
  { id: 'mall', label: '逛逛好物', action: { type: 'path', url: '/pages/mall/index' } },
  { id: 'orders', label: '查我的订单', action: { type: 'path', url: '/pages/order/list' } },
];

/**
 * 建议 chips：按提醒类型动态映射（同类型只取最新一枚，时间倒序），不足按序兜底补到 ≤4。
 * 积分入口不在此处（前端状态徽标行已承载，避免双入口重复）。
 */
export function buildChips(facts: {
  reminders: DeskReminderRow[];
  latestDelivered: DeskReminderRow | null;
}): DeskChip[] {
  const rows = [...facts.reminders, ...(facts.latestDelivered ? [facts.latestDelivered] : [])].sort(
    (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime(),
  );

  const chips: DeskChip[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (chips.length >= CHIPS_MAX) return chips;
    if (seen.has(row.type)) continue;
    const chip = chipFromReminder(row);
    if (chip) {
      chips.push(chip);
      seen.add(row.type);
    }
  }
  for (const fallback of FALLBACK_CHIPS) {
    if (chips.length >= CHIPS_MAX) break;
    chips.push(fallback);
  }
  return chips;
}
