-- 管理端「主数据托管模式」权限点 setting:masterdata:read / update（item 234 P0）
-- 幂等，可重复执行：仅授予 super_admin 角色（主数据托管模式切换为超管专属能力，不授予普通运营角色）。
-- 与 infra/shared/src/admin-nav.ts 的 GRANT_GROUPS（system 资源新增 setting:masterdata）对齐。

INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_setting_masterdata_read', 'setting:masterdata', 'read', '查看主数据托管模式（LOCAL 可手改 / MONO 只读同步）'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'setting:masterdata' AND "action" = 'read'
);

INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_setting_masterdata_update', 'setting:masterdata', 'update', '编辑主数据托管模式（切换 LOCAL / MONO 与分域覆盖）'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'setting:masterdata' AND "action" = 'update'
);

UPDATE "permissions"
SET "deletedAt" = NULL
WHERE "resource" = 'setting:masterdata'
  AND "action" IN ('read', 'update')
  AND "deletedAt" IS NOT NULL;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT
  'rp_setting_masterdata_' || r."id" || '_' || p."id",
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "roles" r
JOIN "permissions" p
  ON p."resource" = 'setting:masterdata'
 AND p."action" IN ('read', 'update')
 AND p."deletedAt" IS NULL
WHERE r."deletedAt" IS NULL
  AND r."slug" = 'super_admin'
ON CONFLICT DO NOTHING;
