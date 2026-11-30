import type { AgentTriggerSchedule } from '@meiliclub/shared';

/**
 * 受限调度的下次执行时间纯函数（导出供单测）：
 * HOURLY → 下一个整点（严格晚于 from）；DAILY_HH → 今天该时刻否则明天；
 * ON_EVENT（事件驱动）→ null 不排程，由 dispatcher 的事件监听器评估。
 * 整点对齐让扫表窗口天然不重不漏；加新时段 = 加枚举值（PG ADD VALUE 零成本迁移）。
 */
export function computeNextRunAt(schedule: AgentTriggerSchedule, from: Date): Date | null {
  if (schedule === 'ON_EVENT') return null;
  const next = new Date(from);
  next.setMinutes(0, 0, 0);
  if (schedule === 'HOURLY') {
    next.setHours(next.getHours() + 1);
    return next;
  }
  const hour = Number(schedule.slice('DAILY_'.length));
  next.setHours(hour);
  if (next.getTime() <= from.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next;
}
