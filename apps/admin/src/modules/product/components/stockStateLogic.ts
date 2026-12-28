import type { InventoryStockState } from '@meiliclub/shared';

export type ConcreteStockState = Exclude<InventoryStockState, 'ALL'>;

export function resolveStockState(
  stock: number | null | undefined,
  threshold?: number | null,
  defaultThreshold = 5,
): ConcreteStockState {
  if (stock == null) return 'UNLIMITED';
  if (stock <= 0) return 'OUT';
  const effective = threshold ?? defaultThreshold;
  if (stock <= effective) return 'LOW';
  return 'NORMAL';
}
