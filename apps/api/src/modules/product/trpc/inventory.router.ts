import {
  InventoryAdjustInputSchema,
  InventoryListInputSchema,
  InventoryLogsInputSchema,
  InventorySettingsSchema,
} from '@meiliclub/shared';
import { router, permissionProcedure, getInventoryService } from '../../../trpc/trpc';

/**
 * 库存管理 tRPC router（挂在 appRouter.inventory）：
 * - 查询类（list / logs / getSettings）需 inventory:read；
 * - 写操作（adjust / updateSettings）需 inventory:adjust。
 */
export const inventoryRouter = router({
  list: permissionProcedure('inventory', 'read')
    .input(InventoryListInputSchema.optional())
    .query(async ({ input }) => getInventoryService().list(input ?? {})),

  logs: permissionProcedure('inventory', 'read')
    .input(InventoryLogsInputSchema.optional())
    .query(async ({ input }) => getInventoryService().logs(input ?? {})),

  getSettings: permissionProcedure('inventory', 'read').query(async () =>
    getInventoryService().getSettings(),
  ),

  adjust: permissionProcedure('inventory', 'adjust')
    .input(InventoryAdjustInputSchema)
    .mutation(async ({ ctx, input }) => getInventoryService().adjust(input, ctx.user?.id)),

  updateSettings: permissionProcedure('inventory', 'adjust')
    .input(InventorySettingsSchema)
    .mutation(async ({ input }) => getInventoryService().updateSettings(input)),
});
