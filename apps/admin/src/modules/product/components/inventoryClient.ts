import type {
  InventoryAdjustInput,
  InventoryListInput,
  InventoryListResponse,
  InventoryLogsInput,
  InventoryLogsResponse,
  InventorySettings,
} from '@meiliclub/shared';
import type { LooseValue } from '../../../types/api';

/** W1 inventory.adjust 返回形状（与 inventory.service adjust 返回一致） */
export interface InventoryAdjustResult {
  productId?: string;
  beforeStock?: number | null;
  afterStock?: number | null;
  stock?: number | null;
}

/**
 * 取库存 tRPC 子路由。
 * W1 后端约定挂载在 `trpc.inventory.*`（亦兼容挂在 `trpc.product.inventory.*`）。
 */
export function getInventoryRouter(trpc: LooseValue): LooseValue {
  return trpc?.inventory ?? trpc?.product?.inventory;
}

export const inventoryApi = {
  list: (trpc: LooseValue, input: InventoryListInput): Promise<InventoryListResponse> =>
    getInventoryRouter(trpc).list.query(input),
  adjust: (trpc: LooseValue, input: InventoryAdjustInput): Promise<InventoryAdjustResult> =>
    getInventoryRouter(trpc).adjust.mutate(input),
  logs: (trpc: LooseValue, input: InventoryLogsInput): Promise<InventoryLogsResponse> =>
    getInventoryRouter(trpc).logs.query(input),
  getSettings: (trpc: LooseValue): Promise<InventorySettings> =>
    getInventoryRouter(trpc).getSettings.query(),
  updateSettings: (trpc: LooseValue, input: InventorySettings): Promise<InventorySettings> =>
    getInventoryRouter(trpc).updateSettings.mutate(input),
};
