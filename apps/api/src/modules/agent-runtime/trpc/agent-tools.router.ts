import { z } from 'zod';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { ToolRegistryService } from '../services/tool-registry.service';
import { KF_TOOL_REGISTRY } from '../../wechat-kf/kf-tokens';

/**
 * 工具清单（只读内省）：把注册表里的业务工具暴露给管理端「AI 能力配置」查看。
 * 工具是代码定义的（非配置实体），只提供查询；权限与「Agent 配置」同源。
 * scope 选注册表实例：boss = agent-runtime 全局注册表；kf = KF 顾客自助查询注册表（DI 隔离实例）。
 */
const getManyInputSchema = z
  .object({
    search: z.string().optional(),
    scope: z.enum(['boss', 'kf']).default('boss'),
  })
  .optional();

export const agentToolsRouter = router({
  getMany: permissionProcedure('agentprofile', 'read')
    .input(getManyInputSchema)
    .query(async ({ ctx, input }) => {
      const registry =
        input?.scope === 'kf'
          ? (ctx.app.get(KF_TOOL_REGISTRY) as ToolRegistryService)
          : ctx.app.get(ToolRegistryService);
      const search = input?.search?.trim().toLowerCase();

      const items = registry
        .list()
        .filter(
          (d) =>
            !search ||
            d.name.toLowerCase().includes(search) ||
            d.label.includes(search) ||
            d.description.toLowerCase().includes(search),
        )
        .map((d) => ({
          name: d.name,
          label: d.label,
          description: d.description,
          parameters: z.toJSONSchema(d.inputSchema) as Record<string, unknown>,
        }));

      return { items, total: items.length };
    }),
});
