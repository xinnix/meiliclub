-- 管理端「数据重置（初始化）」权限点 system:reset
-- 幂等，可重复执行：仅授予 super_admin 角色（数据重置为超管专属能力，不授予 admin / viewer）。
-- 与 infra/shared/src/admin-nav.ts 的 GRANT_GROUPS（system 资源新增 reset 动作）对齐。

INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_system_reset', 'system', 'reset', '数据重置 · 清空测试数据（仅超管）'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'system' AND "action" = 'reset'
);

UPDATE "permissions"
SET "deletedAt" = NULL
WHERE "resource" = 'system'
  AND "action" = 'reset'
  AND "deletedAt" IS NOT NULL;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT
  'rp_system_reset_' || r."id" || '_' || p."id",
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p
  ON p."resource" = 'system'
 AND p."action" = 'reset'
 AND p."deletedAt" IS NULL
WHERE r."deletedAt" IS NULL
  AND r."slug" = 'super_admin'
ON CONFLICT DO NOTHING;
