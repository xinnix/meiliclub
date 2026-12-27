import type { InventoryAdjustMode } from '@meiliclub/shared';

export const INVENTORY_ADJUST_MODE_OPTIONS: { value: InventoryAdjustMode; label: string }[] = [
  { value: 'SET', label: '盘点设置（直接设为）' },
  { value: 'DELTA', label: '出入库增减（+ 或 −）' },
];

export function formatStockText(stock: number | null | undefined): string {
  if (stock == null) return '不限';
  return String(stock);
}

/** 计算调整后库存；DELTA 且当前库存不限时返回 null（需先盘点设置） */
export function computeAfterStock(
  beforeStock: number | null,
  mode: InventoryAdjustMode,
  quantity: number | null,
): number | null {
  if (quantity == null || Number.isNaN(quantity)) return null;
  if (mode === 'SET') return quantity;
  if (beforeStock == null) return null;
  return beforeStock + quantity;
}
