import type { ProductStockLogType } from '@meiliclub/shared';

export const INVENTORY_LOG_TYPES: ProductStockLogType[] = [
  'INIT',
  'RESERVE',
  'RESTORE',
  'ADJUST_SET',
  'ADJUST_DELTA',
];

export const INVENTORY_LOG_TYPE_LABELS: Record<ProductStockLogType, string> = {
  INIT: '初始化',
  RESERVE: '下单预扣',
  RESTORE: '关单回补',
  ADJUST_SET: '盘点设置',
  ADJUST_DELTA: '出入库增减',
};

export function formatLogDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return String(delta);
}
