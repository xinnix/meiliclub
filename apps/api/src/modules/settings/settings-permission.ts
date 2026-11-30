import { SETTING_GROUPS, isSuperAdminUser, type SettingDomain } from '@meiliclub/shared';

/**
 * 平台参数的分域授权判定（纯函数，无 Nest 依赖，便于单测）。
 *
 * 权限粒度 `setting:<domain>:read|update`，domain 由 shared settings-catalog 的
 * `SettingGroupDef.domain` 声明（是元数据的一部分，不是运行时配置）。
 *
 * 为什么不用静态 permissionProcedure：groups / getGroup / saveGroup 的目标分组在
 * 入参里，权限必须按实际分组动态判定。
 */

export type SettingPermissionUser =
  | { permissions?: string[]; roles?: Array<{ slug?: string } | null> | null }
  | undefined;

const hasPermission = (user: SettingPermissionUser, permission: string): boolean => {
  if (!user) return false;
  if (isSuperAdminUser(user)) return true;
  return (user.permissions ?? []).includes(permission);
};

/** 用户可读的配置域集合（super_admin = 全部域） */
export const readableDomains = (user: SettingPermissionUser): SettingDomain[] =>
  Array.from(new Set(SETTING_GROUPS.map((g) => g.domain))).filter((domain) =>
    hasPermission(user, `setting:${domain}:read`),
  );

/** 某分组在指定动作上需要的权限字符串（供错误提示与前端对齐） */
export const permissionOfGroup = (groupKey: string, action: 'read' | 'update'): string | null => {
  const groupDef = SETTING_GROUPS.find((g) => g.key === groupKey);
  if (!groupDef) return null;
  return `setting:${groupDef.domain}:${action}`;
};

/** 是否可对某分组执行指定动作（不抛错版本） */
export const canAccessGroup = (
  user: SettingPermissionUser,
  groupKey: string,
  action: 'read' | 'update',
): boolean => {
  const permission = permissionOfGroup(groupKey, action);
  if (!permission) return false;
  return hasPermission(user, permission);
};

/** 返回分组定义（不存在时 null），供路由层拼错误信息 */
export const findSettingGroup = (groupKey: string) =>
  SETTING_GROUPS.find((g) => g.key === groupKey);
