-- ============================================
-- 1. 创建权限数据
-- ============================================
INSERT INTO permissions (id, resource, action, description)
VALUES
  -- Admin CRUD
  ('p1', 'admin', 'create', '创建管理员'),
  ('p2', 'admin', 'read', '查看管理员'),
  ('p3', 'admin', 'update', '更新管理员'),
  ('p4', 'admin', 'delete', '删除管理员'),
  -- User CRUD
  ('p5', 'user', 'create', '创建用户'),
  ('p6', 'user', 'read', '查看用户'),
  ('p7', 'user', 'update', '更新用户'),
  ('p8', 'user', 'delete', '删除用户'),
  -- Role CRUD
  ('p9', 'role', 'create', '创建角色'),
  ('p10', 'role', 'read', '查看角色'),
  ('p11', 'role', 'update', '更新角色'),
  ('p12', 'role', 'delete', '删除角色'),
  -- WeCom CRUD
  ('p17', 'wecom', 'create', '创建企微配置'),
  ('p18', 'wecom', 'read', '查看企微配置'),
  ('p19', 'wecom', 'update', '更新企微配置'),
  ('p20', 'wecom', 'delete', '删除企微配置'),
  -- Menu visibility
  ('p21', 'menu', 'agents', 'Agent 管理菜单'),
  ('p22', 'menu', 'admins', '管理员管理菜单'),
  ('p23', 'menu', 'roles', '角色管理菜单'),
  ('p24', 'menu', 'wecom', '企业微信菜单'),
  -- 统一事件流（vision §4.3，只读查询）
  ('p25', 'event', 'read', '查看统一事件流')
ON CONFLICT (resource, action) DO NOTHING;

-- ============================================
-- 2. 创建角色数据
-- ============================================
INSERT INTO roles (id, name, slug, description, level, "isSystem", "createdAt", "updatedAt")
VALUES
  ('r1', '超级管理员', 'super_admin', '系统超级管理员，拥有所有权限', 0, true, NOW(), NOW()),
  ('r2', '管理员', 'admin', '系统管理员', 100, true, NOW(), NOW()),
  ('r3', '访客', 'viewer', '只读权限管理员', 200, true, NOW(), NOW())
ON CONFLICT (slug) DO NOTHING;

-- ============================================
-- 3. 分配权限给角色
-- ============================================
-- 超级管理员拥有所有权限
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r1', 'r1', permissions.id, NOW() FROM permissions
ON CONFLICT DO NOTHING;

-- 管理员拥有非删除权限
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r2', 'r2', permissions.id, NOW() FROM permissions
WHERE action != 'delete'
ON CONFLICT DO NOTHING;

-- 访客拥有读权限 + 菜单权限
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r3', 'r3', permissions.id, NOW() FROM permissions
WHERE action = 'read' OR resource = 'menu'
ON CONFLICT DO NOTHING;

-- ============================================
-- 4. 创建管理员用户
-- ============================================
-- 密码: password123 (bcrypt hash)
INSERT INTO admins (id, username, email, "passwordHash", "firstName", "lastName", "isActive", "createdAt", "updatedAt")
VALUES
  ('a1', 'superadmin', 'superadmin@example.com', '$2a$10$lkkKl9vU1py90sJ/IX25U.idJvyroYi2XkdAbBaxnX4oIY3BTAipa', 'Super', 'Admin', true, NOW(), NOW()),
  ('a2', 'admin', 'admin@example.com', '$2a$10$lkkKl9vU1py90sJ/IX25U.idJvyroYi2XkdAbBaxnX4oIY3BTAipa', 'Admin', 'User', true, NOW(), NOW()),
  ('a3', 'viewer', 'viewer@example.com', '$2a$10$lkkKl9vU1py90sJ/IX25U.idJvyroYi2XkdAbBaxnX4oIY3BTAipa', 'Viewer', 'Admin', true, NOW(), NOW())
ON CONFLICT (email) DO NOTHING;

-- 分配角色给管理员
INSERT INTO admin_roles (id, "adminId", "roleId", "assignedAt")
VALUES
  ('ar1', 'a1', 'r1', NOW()),
  ('ar2', 'a2', 'r2', NOW()),
  ('ar3', 'a3', 'r3', NOW())
ON CONFLICT DO NOTHING;

-- ============================================
-- 5. 创建小程序用户
-- 注意：users 表没有 email 唯一约束（唯一键为 username/openid/unionid），
-- 幂等改用固定 id + ON CONFLICT (id)。
-- ============================================
INSERT INTO users (id, username, email, "passwordHash", nickname, phone, "isActive", "createdAt", "updatedAt")
VALUES
  ('u1', 'user', 'user@example.com', '$2a$10$lkkKl9vU1py90sJ/IX25U.idJvyroYi2XkdAbBaxnX4oIY3BTAipa', '测试用户', '13800138000', true, NOW(), NOW()),
  ('u2', 'user2', 'user2@example.com', '$2a$10$lkkKl9vU1py90sJ/IX25U.idJvyroYi2XkdAbBaxnX4oIY3BTAipa', '测试用户2', NULL, true, NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

-- ============================================
-- 6. 服务场景（ServiceScenario，2026-11-11 P1）
-- 功能数据非 mock：key 白名单与 shared SERVICE_SCENARIO_DEFAULTS 同源。
-- ON CONFLICT (key) DO NOTHING：商家改过的启停/天数/模板不回滚；
-- 默认模板升级走显式迁移 SQL，不靠重跑 seed 覆盖。
-- ============================================
INSERT INTO permissions (id, resource, action, description)
VALUES
  ('p_scn1', 'serviceScenario', 'read', '查看服务场景配置'),
  ('p_scn2', 'serviceScenario', 'update', '更新服务场景配置')
ON CONFLICT (resource, action) DO NOTHING;

-- 超管/管理员/访客角色绑定（r1/r2/r3 已存在，幂等追加）
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r1', 'r1', permissions.id, NOW() FROM permissions
WHERE resource = 'serviceScenario'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r2', 'r2', permissions.id, NOW() FROM permissions
WHERE resource = 'serviceScenario' AND action != 'delete'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r3', 'r3', permissions.id, NOW() FROM permissions
WHERE resource = 'serviceScenario' AND action = 'read'
ON CONFLICT DO NOTHING;

INSERT INTO service_scenarios (id, key, name, trigger_kind, event_type, offset_days, window_days,
                               enabled, title_template, body_template, internal_note, created_at, updated_at)
VALUES
  ('scn_shipped', 'LOGISTICS_SHIPPED', '发货提醒', 'EVENT', 'order.shipped（管理员发货）', NULL, 30, true,
   '{{productName}}已发出',
   '{{shipCompany}}{{#shipNo}}运单号 {{shipNo}}{{/shipNo}}，留意取件。到货后我会告诉你怎么用效果最好',
   '管理员标记发货时立即推送。productName=商品名（缺失回落「你的包裹」），shipCompany=快递公司，shipNo=运单号（无单号时条件块自动省略）。', NOW(), NOW()),
  ('scn_delivered', 'LOGISTICS_DELIVERED', '收货使用指引', 'EVENT', 'order.completed（确认收货/微信侧完成）', NULL, 30, true,
   '{{productName}}到啦，这样用效果最好',
   '{{tip}}。更多细节点开看，用着有任何问题随时问我',
   '确认收货时立即推送。tip=从商品描述提取的使用要点行（商家手写内容，无命中回落通用指引）。点击直达商品详情页。', NOW(), NOW()),
  ('scn_repurchase', 'REPURCHASE_WINDOW', '复购窗口提醒', 'EVENT', 'order.completed + 周期偏移', 7, 30, true,
   '{{productName}}是不是快用完了？',
   '按你的使用节奏差不多该备下一件了，点开我帮你加购，有疑问随时问我',
   '确认收货后按使用周期推算，提前 offsetDays 天浮现（周期=用户自填 cycleDays，未填走平台参数，默认 35 天）。点击直达商品详情页一步加购。送券能力接入前文案不提券。', NOW(), NOW()),
  ('scn_advisor', 'ADVISOR_ACTION', '顾问跟进动态', 'EVENT', 'copilotTask.sent（销售任务标记已发送）', NULL, NULL, true,
   '顾问为你更新了服务',
   '{{serviceDesc}}',
   '销售在侧边栏把跟进任务标记「已发送」时推送，长期留档。serviceDesc=真实发送的话术（截 60 字）；无话术时按任务类型给对外模板。内部任务标题不透出。', NOW(), NOW()),
  ('scn_task_repurchase', 'TASK_REPURCHASE', '复购跟进任务排期', 'EVENT', 'order.shipped + 排期偏移', 35, NULL, true,
   '（对内任务，无对外文案）',
   '（对内任务，无对外文案）',
   '发货后在销售侧边栏生成复购跟进任务，排期=发货日+offsetDays 天（offsetDays=0 或停用则不再排期）。此场景不产生客户提醒，产出是 B 端销售待办。', NOW(), NOW())
ON CONFLICT (key) DO NOTHING;

-- ============================================
-- 7. 商户进件权限（2026-12-04 微信支付服务商模式）
-- 门店/经销商特约商户进件台账：read=查看，manage=查单同步/分账接收方配置
-- ============================================
INSERT INTO permissions (id, resource, action, description)
VALUES
  ('p_mch1', 'merchant', 'read', '查看商户进件'),
  ('p_mch2', 'merchant', 'manage', '进件管理')
ON CONFLICT (resource, action) DO NOTHING;

INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r1', 'r1', permissions.id, NOW() FROM permissions
WHERE resource = 'merchant'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r2', 'r2', permissions.id, NOW() FROM permissions
WHERE resource = 'merchant'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r3', 'r3', permissions.id, NOW() FROM permissions
WHERE resource = 'merchant' AND action = 'read'
ON CONFLICT DO NOTHING;

-- ============================================
-- 8. 渠道（绑定 / 美容师配对 / 到店单与应结凭证）权限（2026-12-07 C4）
-- read=查看三页；update=代客换绑 / 手工指认 / 员工手机号维护 / 自动配对
-- ============================================
INSERT INTO permissions (id, resource, action, description)
VALUES
  ('p_ch1', 'channel', 'read', '查看渠道绑定 / 美容师配对 / 到店单与应结凭证'),
  ('p_ch2', 'channel', 'update', '代客换绑 / 手工指认 / 员工手机号维护')
ON CONFLICT (resource, action) DO NOTHING;

INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r1', 'r1', permissions.id, NOW() FROM permissions
WHERE resource = 'channel'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r2', 'r2', permissions.id, NOW() FROM permissions
WHERE resource = 'channel' AND action != 'delete'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r3', 'r3', permissions.id, NOW() FROM permissions
WHERE resource = 'channel' AND action = 'read'
ON CONFLICT DO NOTHING;

-- ============================================
-- 9. 三方分账管理权限（2026-12-16 第 2 步批 2A）
-- read=查看规则/流水/对账单；manage=规则维护/线下结算登记/补记（2B 接入 admin 菜单前暂列非导航权限）
-- ============================================
INSERT INTO permissions (id, resource, action, description)
VALUES
  ('p_stl1', 'settlement', 'read', '查看分账规则 / 流水 / 对账单'),
  ('p_stl2', 'settlement', 'manage', '分账规则维护 / 线下结算登记 / 补记')
ON CONFLICT (resource, action) DO NOTHING;

INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r1', 'r1', permissions.id, NOW() FROM permissions
WHERE resource = 'settlement'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r2', 'r2', permissions.id, NOW() FROM permissions
WHERE resource = 'settlement'
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (id, "roleId", "permissionId", "createdAt")
SELECT 'rp_' || permissions.id || '_r3', 'r3', permissions.id, NOW() FROM permissions
WHERE resource = 'settlement' AND action = 'read'
ON CONFLICT DO NOTHING;
