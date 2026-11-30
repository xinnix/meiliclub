-- ============================================================
-- seed-kf-capabilities.sql — KF 能力工具化演示数据
--   （平台参数新键 / 带 sourceUrl 的知识条目 / 人工回收演示会话）
--
-- 配套功能：进会话欢迎语、顾客自助查询工具、知识库参考链接、人工无响应自动回收
-- （2026-10-09 KF 客服能力工具化，见 ROADMAP 台账）。
--
-- 幂等：固定主键 + ON CONFLICT / WHERE NOT EXISTS（不覆盖运营已改值），可重复执行。
-- 依赖：seed-kf.sql（复用 wkMockKF001 客服账号与访客编号段）之后执行。
-- 执行：docker exec -i postgres psql -U xinnix -d meiliclub -v ON_ERROR_STOP=1 \
--        < infra/database/prisma/seed-kf-capabilities.sql
-- ============================================================

-- ─── 平台参数：KF 新键演示值（已有值不覆盖；重置演示请先 DELETE）───
INSERT INTO system_settings (id, key, value, "group", "isSecret", "createdAt", "updatedAt")
SELECT 'mock_setting_kf_enter_welcome', 'KF_ENTER_WELCOME_ENABLED', 'true', 'kf', false, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'KF_ENTER_WELCOME_ENABLED');

INSERT INTO system_settings (id, key, value, "group", "isSecret", "createdAt", "updatedAt")
SELECT 'mock_setting_kf_enter_welcome_mode', 'KF_ENTER_WELCOME_MODE', 'every', 'kf', false, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'KF_ENTER_WELCOME_MODE');

INSERT INTO system_settings (id, key, value, "group", "isSecret", "createdAt", "updatedAt")
SELECT 'mock_setting_kf_enter_welcome_text', 'KF_ENTER_WELCOME_TEXT',
       E'您好，我是老刘家的 AI 护肤助理 🌿\n可以帮您：\n📦 查订单和物流进度\n💎 查积分、消费和会员等级\n❓ 解答产品成分与护肤问题\n直接说需求就行～',
       'kf', false, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'KF_ENTER_WELCOME_TEXT');

INSERT INTO system_settings (id, key, value, "group", "isSecret", "createdAt", "updatedAt")
SELECT 'mock_setting_kf_tools_enabled', 'KF_TOOLS_ENABLED', 'true', 'kf', false, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'KF_TOOLS_ENABLED');

INSERT INTO system_settings (id, key, value, "group", "isSecret", "createdAt", "updatedAt")
SELECT 'mock_setting_kf_reclaim_minutes', 'KF_HUMAN_IDLE_RECLAIM_MINUTES', '10', 'kf', false, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'KF_HUMAN_IDLE_RECLAIM_MINUTES');

INSERT INTO system_settings (id, key, value, "group", "isSecret", "createdAt", "updatedAt")
SELECT 'mock_setting_kf_reclaim_reply', 'KF_RECLAIM_REPLY',
       E'您的专属顾问暂时不在线，我先继续为您服务～如需人工随时告诉我。',
       'kf', false, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'KF_RECLAIM_REPLY');

-- ─── 知识库：带 sourceUrl 的演示条目（AI 解答引用时以链接卡片下发）───
-- 链接为演示占位域（example.com 保留域），真机验证前可换成商家真实 H5/文章地址
DELETE FROM knowledge_nodes WHERE id IN ('mock_kn_101', 'mock_kn_102', 'mock_kn_103', 'mock_kn_104');

INSERT INTO knowledge_nodes (id, "nodeType", title, content, metadata, source_url, status, sort, created_at, updated_at) VALUES
  ('mock_kn_101', 'POLICY', '退换货政策',
   E'签收之日起 7 天内支持无理由退货（商品未拆封、赠品齐全）；护肤品属个人护理用品，拆封后非质量问题不支持退换。质量问题（破损/漏液/与订单不符）请在签收 48 小时内拍照联系客服，运费我们承担。',
   '{"scene":"售后"}'::jsonb, 'https://help.laoliu-skin.example.com/return-policy', 'ACTIVE', 5,
   now(), now()),
  ('mock_kn_102', 'POLICY', '发货与物流时效',
   E'现货订单 48 小时内发货；默认圆通，新疆西藏发顺丰邮费补差。常规到货时效：江浙沪皖 1-2 天、其余地区 2-4 天、偏远地区 3-5 天。发货后可在订单详情查看物流单号，也可直接在客服会话问我「我的订单到哪了」。',
   '{"scene":"售前售后"}'::jsonb, 'https://help.laoliu-skin.example.com/shipping', 'ACTIVE', 6,
   now(), now()),
  ('mock_kn_103', 'POLICY', '积分获取与使用规则',
   E'消费 1 元累计 1 积分（确认收货后入账）；积分可在小程序积分商城兑换礼品或抵扣，兑换产生的积分变动以积分明细为准。会员等级按累计消费自动升级，等级权益以会员中心展示为准。',
   '{"scene":"会员"}'::jsonb, 'https://help.laoliu-skin.example.com/points', 'ACTIVE', 7,
   now(), now()),
  ('mock_kn_104', 'ENTITY', '山椒素精华常见问题 FAQ',
   E'山椒素精华可以每天用吗？可以，早晚各一次，先爽肤水后精华。敏感肌能用吗？山椒素本身为舒缓修护成分，但首次使用建议耳后试用 24 小时。孕期可用吗？含活性成分，孕期哺乳期建议咨询医生后使用。可以和酸类叠加吗？不建议与高浓度酸类同时使用，可分早晚错开。',
   '{"brand":"碧绽美 BZAME"}'::jsonb, 'https://help.laoliu-skin.example.com/faq-syakuotsu', 'ACTIVE', 8,
   now(), now());

-- ─── 人工回收演示：第 5 位访客（转人工后顾问未响应，超时切回 AI）───
-- 演示路径：以该顾客身份发任意消息 → executeAutoReply 检查 service_state=3 →
--   转人工话术已过 15 分钟（> 10 分钟阈值）→ trans(1) 回 AI + 回收提示语 + 本次消息 AI 接管
-- 注意：本段依赖 seed-kf.sql 的删除段（contact id 同为 mock_% 前缀会被其清理重建）
DELETE FROM conversation_messages WHERE kf_msg_id LIKE 'mock-kfmsg-5%';
DELETE FROM conversation_sessions WHERE id = 'mock_session_0005';
DELETE FROM contacts WHERE id = 'mock_contact_0005';

INSERT INTO contacts (id, open_id, nickname, phone, status, intent_level,
                      utm_source, utm_medium, utm_campaign, tags,
                      first_active_at, last_active_at,
                      created_at, updated_at) VALUES
  ('mock_contact_0005', 'woMockExternal005', '吴女士', '13900000005', 'ESCALATED', 'HIGH',
   'kf', 'wechat-kf', 'laoliu-video',
   '[{"name":"敏感肌","source":"MANUAL"},{"name":"售后咨询","source":"BEHAVIOR"}]'::jsonb,
   now() - interval '20 minutes', now() - interval '15 minutes',
   now() - interval '20 minutes', now() - interval '15 minutes')
ON CONFLICT (id) DO NOTHING;

-- 会话：ESCALATED + 转接台账（顾问已指定但从未回复）
INSERT INTO conversation_sessions (id, contact_id, session_key, state, intent_level,
                                   turn_count, last_active_at, open_kf_id, servicer_user_id,
                                   created_at, updated_at) VALUES
  ('mock_session_0005', 'mock_contact_0005', 'wkMockKF001:woMockExternal005', 'ESCALATED', 'HIGH',
   2, now() - interval '15 minutes', 'wkMockKF001', 'mock_servicer_laozhang',
   now() - interval '20 minutes', now() - interval '15 minutes')
ON CONFLICT (session_key) DO UPDATE SET state = 'ESCALATED', servicer_user_id = 'mock_servicer_laozhang';

-- 消息序列：售后诉求 → 转人工话术（15 分钟前，锚点）；无人工回复消息
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence,
                                   external_user_id, kf_msg_id, open_kf_id, origin, send_time, created_at, route_intent) VALUES
  ('mock_msg_5001', 'mock_session_0005', 'user', 'TEXT', '你好，我用山椒素精华有点刺痛泛红，怎么办？',
   NULL, 0, 'woMockExternal005', 'mock-kfmsg-5001', 'wkMockKF001', 'CUSTOMER',
   now() - interval '16 minutes', now() - interval '16 minutes', NULL),
  ('mock_msg_5002', 'mock_session_0005', 'assistant', 'TEXT',
   '您的需求需要人工为您处理，已为您转接专属顾问，请稍候～',
   'HIGH', 0.9, 'woMockExternal005', 'mock-kfmsg-5002', 'wkMockKF001', 'SERVICER',
   now() - interval '15 minutes', now() - interval '15 minutes', 'AFTERSALE');
UPDATE conversation_messages SET escalation_reason = '意图识别: AFTERSALE'
WHERE id = 'mock_msg_5002';
