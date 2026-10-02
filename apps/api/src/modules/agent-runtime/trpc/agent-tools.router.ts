import { z } from 'zod';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { ToolRegistryService } from '../services/tool-registry.service';

/**
 * 工具清单（只读内省）：把注册表里的业务工具暴露给管理端「AI 能力配置」查看。
 * 工具是代码定义的（非配置实体），只提供查询；权限与「Agent 配置」同源。
 */
const getManyInputSchema = z
  .object({
    search: z.string().optional(),
  })
  .optional();

export const agentToolsRouter = router({
  getMany: permissionProcedure('agentprofile', 'read')
    .input(getManyInputSchema)
    .query(async ({ ctx, input }) => {
      const registry = ctx.app.get(ToolRegistryService);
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
