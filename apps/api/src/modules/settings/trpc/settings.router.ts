import { TRPCError } from '@trpc/server';
import {
  GetSettingGroupInputSchema,
  SaveSettingGroupSchema,
  SETTING_GROUPS,
} from '@meiliclub/shared';
import { router, protectedProcedure, getSettingsService } from '../../../trpc/trpc';
import {
  canAccessGroup,
  findSettingGroup,
  permissionOfGroup,
  readableDomains,
  type SettingPermissionUser,
} from '../settings-permission';

/**
 * 平台参数配置 router —— **按配置域分权**。
 *
 * 权限粒度：`setting:<domain>:read` / `setting:<domain>:update`，
 * domain ∈ base | channel | payment | ai | kf | rules | itemcode（见 shared settings-catalog）。
 *
 * 判定逻辑在 ../settings-permission.ts（纯函数，有单测）；
 * 本文件只负责把它接到 tRPC 上。
 */

const requireGroupPermission = (
  user: SettingPermissionUser,
  groupKey: string,
  action: 'read' | 'update',
): void => {
  const groupDef = findSettingGroup(groupKey);
  if (!groupDef) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: `未知的配置分组: ${groupKey}` });
  }
  if (canAccessGroup(user, groupKey, action)) return;
  throw new TRPCError({
    code: 'FORBIDDEN',
    message: `缺少权限 ${permissionOfGroup(groupKey, action)}（「${groupDef.label}」属于 ${groupDef.domain} 配置域）`,
  });
};

export const settingsRouter = router({
  /** 返回当前用户可读的配置分组（前端 Tab/卡片按此裁剪） */
  groups: protectedProcedure.query(({ ctx }) => {
    const domains = new Set(readableDomains(ctx.user as SettingPermissionUser));
    return SETTING_GROUPS.filter((g) => domains.has(g.domain)).map(
      ({ key, label, description, guideLabel, guideUrl, domain, kind }) => ({
        key,
        label,
        description,
        guideLabel,
        guideUrl,
        domain,
        kind,
        fieldKeys: SETTING_GROUPS.find((g) => g.key === key)!.fields.map((f) => f.key),
      }),
    );
  }),

  getGroup: protectedProcedure.input(GetSettingGroupInputSchema).query(async ({ ctx, input }) => {
    requireGroupPermission(ctx.user as SettingPermissionUser, input.group, 'read');
    return {
      group: input.group,
      fields: await getSettingsService().getGroupView(input.group),
    };
  }),

  saveGroup: protectedProcedure.input(SaveSettingGroupSchema).mutation(async ({ ctx, input }) => {
    requireGroupPermission(ctx.user as SettingPermissionUser, input.group, 'update');
    await getSettingsService().setMany(input.group, input.values, input.clearKeys ?? []);
    return {
      success: true,
      fields: await getSettingsService().getGroupView(input.group),
    };
  }),
});
