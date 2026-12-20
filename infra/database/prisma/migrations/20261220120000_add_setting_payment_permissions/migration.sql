-- 2026-12-20：平台参数新增 payment 配置域（微信支付设置独立 Tab）
-- 将 WX_PAY_* / WX_PAY_SP_* 组自 channel 拆到 payment（setting:payment:read|update）。
--
-- 幂等迁移：
--   1) 确保 permissions 存在 (setting:payment, read|update)（显式 id，因 Prisma cuid 无 DB 默认）
--   2) 软删记录恢复为有效（deletedAt 置 NULL），保证新域权限可见
--   3) 把当前拥有 setting:channel:read / update 的角色按同 action 关联到 setting:payment:*
--      避免存量非超管角色升级后看不到「支付设置」Tab
--
-- ⚠️ staging / 生产发布必须执行：prisma migrate deploy（CI 自动或手工），否则非超管角色看不到支付设置 Tab。

INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_setting_payment_read', 'setting:payment', 'read', '查看支付设置（微信支付直连 / 服务商 / 进件 / 分账凭据）'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'setting:payment' AND "action" = 'read'
);

INSERT INTO "permissions" ("id", "resource", "action", "description")
SELECT 'p_setting_payment_update', 'setting:payment', 'update', '编辑支付设置（微信支付直连 / 服务商 / 进件 / 分账凭据）'
WHERE NOT EXISTS (
  SELECT 1 FROM "permissions" WHERE "resource" = 'setting:payment' AND "action" = 'update'
);

-- 已有记录若被软删，迁移时恢复有效（否则唯一键冲突且无法授权）
UPDATE "permissions"
SET "deletedAt" = NULL
WHERE "resource" = 'setting:payment'
  AND "action" IN ('read', 'update')
  AND "deletedAt" IS NOT NULL;

-- 按 action 从 setting:channel 派生授权到 setting:payment（仅未软删的角色/权限）
INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT
  'rp_setpay_' || rp."roleId" || '_' || np."id",
  rp."roleId",
  np."id",
  CURRENT_TIMESTAMP
FROM "role_permissions" rp
JOIN "permissions" cp
  ON cp."id" = rp."permissionId"
 AND cp."resource" = 'setting:channel'
 AND cp."action" IN ('read', 'update')
 AND cp."deletedAt" IS NULL
JOIN "permissions" np
  ON np."resource" = 'setting:payment'
 AND np."action" = cp."action"
 AND np."deletedAt" IS NULL
JOIN "roles" r
  ON r."id" = rp."roleId"
 AND r."deletedAt" IS NULL
WHERE NOT EXISTS (
  SELECT 1 FROM "role_permissions" x
  WHERE x."roleId" = rp."roleId" AND x."permissionId" = np."id"
)
ON CONFLICT DO NOTHING;
