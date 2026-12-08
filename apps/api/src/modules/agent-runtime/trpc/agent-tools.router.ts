import { z } from 'zod';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { ToolRegistryService } from '../services/tool-registry.service';
import { KF_TOOL_REGISTRY } from '../../wechat-kf/kf-tokens';
import { STAFF_TOOL_REGISTRY } from '../../staff/staff.tokens';
import { MALL_TOOL_REGISTRY } from '../../assistant/assistant.tokens';

/**
 * 工具清单（只读内省）：把注册表里的业务工具暴露给管理端「AI 能力配置」查看。
 * 工具是代码定义的（非配置实体），只提供查询；权限与「Agent 配置」同源。
 * scope 选注册表实例：boss = agent-runtime 全局注册表；kf/staff/mall = 各渠道 DI 隔离实例
 * （只读内省，不改变注册表物理隔离——身份边界仍在各渠道实例，见 staff.tokens 注释）。
 */
const TOOL_SCOPES = ['boss', 'kf', 'staff', 'mall'] as const;
type ToolScope = (typeof TOOL_SCOPES)[number];

/** scope → 渠道注册表 DI token（boss 用全局默认注册表，无独立 token） */
const SCOPE_REGISTRY_TOKENS: Record<Exclude<ToolScope, 'boss'>, string | symbol> = {
  kf: KF_TOOL_REGISTRY,
  staff: STAFF_TOOL_REGISTRY,
  mall: MALL_TOOL_REGISTRY,
};

const getManyInputSchema = z
  .object({
    search: z.string().optional(),
    scope: z.enum(TOOL_SCOPES).default('boss'),
  })
  .optional();

export const agentToolsRouter = router({
  getMany: permissionProcedure('agentprofile', 'read')
    .input(getManyInputSchema)
    .query(async ({ ctx, input }) => {
      const scope = input?.scope ?? 'boss';
      const registry =
        scope === 'boss'
          ? ctx.app.get(ToolRegistryService)
          : (ctx.app.get(SCOPE_REGISTRY_TOKENS[scope]) as ToolRegistryService);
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
          platform: d.platform,
          description: d.description,
          parameters: z.toJSONSchema(d.inputSchema) as Record<string, unknown>,
        }));

      return { items, total: items.length };
    }),
});
