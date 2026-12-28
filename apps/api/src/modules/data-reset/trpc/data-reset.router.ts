import { z } from 'zod';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { DataResetService } from '../data-reset.service';

/**
 * 数据重置 tRPC router（挂在 appRouter.dataReset）：
 * - status / list：返回开关状态、分组表清单与实时行数（未开启时 enabled=false + 空清单）；
 * - reset：执行清空（二次校验超管、开关、确认词、白名单与外键闭包）。
 *
 * 权限点 system:reset 控制入口；但真正的边界是 super_admin 角色校验（service 内显式断言），
 * 即使非超管被授予 system:reset 也会被拒绝。
 */
const resetInputSchema = z.object({
  tables: z.array(z.string().min(1)).min(1).max(200),
  confirmText: z.string(),
});

export const dataResetRouter = router({
  status: permissionProcedure('system', 'reset').query(({ ctx }) =>
    new DataResetService(ctx.prisma).list(ctx.user),
  ),

  list: permissionProcedure('system', 'reset').query(({ ctx }) =>
    new DataResetService(ctx.prisma).list(ctx.user),
  ),

  reset: permissionProcedure('system', 'reset')
    .input(resetInputSchema)
    .mutation(({ ctx, input }) => new DataResetService(ctx.prisma).reset(ctx.user, input)),
});
