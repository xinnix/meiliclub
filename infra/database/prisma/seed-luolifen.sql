-- ============================================================
-- seed-luolifen.sql — 罗丽芬（Lily 主理人）世界观全量 mock 数据
--   （Contact / Session / Message / Product / Gift / User / Order / Points
--    / KnowledgeNode / CopilotTask / Article / 服务台档案与提醒）
--
-- 用途：marketing/customer-journey 客户旅程文档的四端截图数据底座。
--   与 seed-mock.sh（老刘世界观）互斥使用：本文件先清空全部 mock_* 数据再灌入，
--   跑回 ./scripts/seed-mock.sh 即可恢复老刘版。
-- 人设：罗丽芬院线护肤（葛林若 / 圣迪妮尔 / 黛昂丝产品线），主理人顾问 Lily。
--   主线客户：王艳（KF/企微「王艳」= 小程序「yanyan」，OneID 同一人）。
--   话术口径延续：先判断后推荐、最小必要、允许不成交、红旗就医。
-- 幂等：固定主键 + ON CONFLICT，可重复执行。
-- 依赖：seed-base.sql（管理员）之后独立执行，无其它依赖。
-- 执行：docker exec -i postgres psql -U xinnix -d meiliclub -v ON_ERROR_STOP=1 \
--        < infra/database/prisma/seed-luolifen.sql
-- ============================================================

-- ─── 清理旧 mock（子表在前；覆盖 kf/mall/copilot/article/服务台全部 mock_*）───
DELETE FROM user_service_reminders WHERE user_id LIKE 'mock_user_%';
DELETE FROM user_service_profiles WHERE user_id LIKE 'mock_user_%';
DELETE FROM points_ledgers WHERE user_id LIKE 'mock_user_%';
DELETE FROM copilot_tasks WHERE contact_id LIKE 'mock_%';
DELETE FROM orders WHERE id LIKE 'mock_%';
DELETE FROM addresses WHERE id LIKE 'mock_%';
DELETE FROM users WHERE openid LIKE 'woMockWxUser%';
DELETE FROM gifts WHERE id LIKE 'mock_gift_%';
DELETE FROM membership_levels WHERE id LIKE 'mock_level_%';
DELETE FROM coupons WHERE template_id LIKE 'mock_tpl_%';
DELETE FROM coupon_templates WHERE id LIKE 'mock_tpl_%';
DELETE FROM knowledge_nodes WHERE id LIKE 'mock_kn_%';
DELETE FROM articles WHERE id LIKE 'mock_article_%';
DELETE FROM conversation_messages WHERE kf_msg_id LIKE 'mock-kfmsg-%';
DELETE FROM conversation_sessions WHERE id LIKE 'mock_session_%';
DELETE FROM contacts WHERE id LIKE 'mock_%';

-- ─── 清理非 mock 开发残留（仅演示库使用：让库里纯罗丽芬口径）───
-- 保留 u1/u2 登录测试账号；真实微信回调注册的 wx_* 用户、spike、演示顾客一并清掉
DELETE FROM order_items WHERE order_id NOT LIKE 'mock_%';
DELETE FROM cart_items WHERE user_id NOT LIKE 'mock_user_%';
DELETE FROM orders WHERE id NOT LIKE 'mock_%';
DELETE FROM gifts WHERE id NOT LIKE 'mock_gift_%';
DELETE FROM points_ledgers WHERE user_id NOT LIKE 'mock_user_%';
DELETE FROM copilot_tasks WHERE contact_id NOT LIKE 'mock_%';
DELETE FROM user_service_reminders WHERE user_id NOT LIKE 'mock_user_%';
DELETE FROM user_service_profiles WHERE user_id NOT LIKE 'mock_user_%';
DELETE FROM addresses WHERE id NOT LIKE 'mock_addr_%';
DELETE FROM conversation_messages WHERE session_id NOT LIKE 'mock_session_%';
DELETE FROM conversation_sessions WHERE id NOT LIKE 'mock_session_%';
DELETE FROM coupons WHERE contact_id IS NOT NULL AND contact_id NOT LIKE 'mock_%';
DELETE FROM contacts WHERE id NOT LIKE 'mock_%';
DELETE FROM users
WHERE id NOT LIKE 'mock_user_%'
  AND (username LIKE 'wx\_%' ESCAPE '\' OR username IN ('demo_copilot', 'spike_oneid', 'mkt_test_user'));

-- ─── 访客 Contact（4 位，含语义标签）────────────────────────
INSERT INTO contacts (id, open_id, nickname, phone, status, intent_level,
                      utm_source, utm_medium, utm_campaign, tags,
                      first_active_at, last_active_at, converted_at, paid_amount_fen,
                      created_at, updated_at) VALUES
  ('mock_contact_0001', 'woMockExternal001', '王艳', '13900000001', 'CONVERTED', 'CLOSING',
   'kf', 'wechat-kf', 'lily-zhibo',
   '[{"name":"干性肤质","source":"MANUAL"},{"name":"敏感肌","source":"MANUAL"},{"name":"宝妈·哺乳期","source":"MANUAL"},{"name":"Lily 直播间","source":"CHANNEL"},{"name":"芙蓉霜复购","source":"BEHAVIOR"}]'::jsonb,
   now() - interval '30 days', now() - interval '1 days', now() - interval '2 days', 129600,
   now() - interval '30 days', now() - interval '1 days'),
  ('mock_contact_0002', 'woMockExternal002', '陈先生', '13900000002', 'CONVERTED', 'CLOSING',
   'kf', 'wechat-kf', 'lily-video',
   '[{"name":"熬夜暗沉","source":"MANUAL"},{"name":"混合偏油","source":"MANUAL"},{"name":"高意向","source":"BEHAVIOR"}]'::jsonb,
   now() - interval '30 hours', now() - interval '1 days', now() - interval '1 days', 32800,
   now() - interval '30 hours', now() - interval '1 days'),
  ('mock_contact_0003', 'woMockExternal003', '孙女士', '13900000003', 'ACTIVE', 'MEDIUM',
   'kf', 'wechat-kf', 'lily-video',
   '[{"name":"熟龄送礼","source":"MANUAL"},{"name":"价格敏感","source":"BEHAVIOR"}]'::jsonb,
   now() - interval '5 hours', now() - interval '30 minutes', NULL, NULL,
   now() - interval '5 hours', now() - interval '30 minutes'),
  ('mock_contact_0004', 'woMockExternal004', '周先生', '13900000004', 'ACTIVE', 'LOW',
   'kf', 'wechat-kf', 'lily-video',
   '[{"name":"男士护肤","source":"MANUAL"},{"name":"油性肤质","source":"MANUAL"},{"name":"新客","source":"CHANNEL"}]'::jsonb,
   now() - interval '2 hours', now() - interval '2 hours', NULL, NULL,
   now() - interval '2 hours', now() - interval '2 hours')
ON CONFLICT (id) DO NOTHING;

-- ─── 会话 Session（session_key 唯一，幂等键）────────────────
INSERT INTO conversation_sessions (id, contact_id, session_key, state, intent_level,
                                   turn_count, last_active_at, open_kf_id,
                                   kf_service_state, servicer_user_id,
                                   created_at, updated_at) VALUES
  ('mock_session_0001', 'mock_contact_0001', 'wkMockKF001:woMockExternal001', 'CONVERTED', 'CLOSING',
   10, now() - interval '2 days', 'wkMockKF001', 4, 'lily',
   now() - interval '3 days', now() - interval '2 days'),
  ('mock_session_0002', 'mock_contact_0002', 'wkMockKF001:woMockExternal002', 'CONVERTED', 'CLOSING',
   7, now() - interval '1 days', 'wkMockKF001', 4, NULL,
   now() - interval '30 hours', now() - interval '1 days'),
  ('mock_session_0003', 'mock_contact_0003', 'wkMockKF001:woMockExternal003', 'PRODUCT_MATCH', 'MEDIUM',
   6, now() - interval '30 minutes', 'wkMockKF001', 1, NULL,
   now() - interval '5 hours', now() - interval '30 minutes'),
  ('mock_session_0004', 'mock_contact_0004', 'wkMockKF001:woMockExternal004', 'NEEDS_DISCOVERY', 'LOW',
   4, now() - interval '2 hours', 'wkMockKF001', 1, NULL,
   now() - interval '2 hours', now() - interval '2 hours')
ON CONFLICT (session_key) DO NOTHING;

-- ─── 会话消息 ────────────────────────────────────────────────
-- 场景 1：王艳主线（哺乳期安全顾虑 → 温和方案 → 价格犹豫 → AI 转人工 → Lily 成交）
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence, send_payment_card,
                                   recommended_product_id, external_user_id, kf_msg_id,
                                   open_kf_id, origin, send_time, created_at) VALUES
  ('mock-kfmsg-0101', 'mock_session_0001', 'user', 'TEXT', '你好，之前在抖音买过你们出水芙蓉霜，用着挺好的。我现在哺乳期，想再给日常配一套，芙修因芙蓉霜哺乳期能用吗？', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0101', 'wkMockKF001', 'CUSTOMER', now() - interval '3 days', now() - interval '3 days'),
  ('mock-kfmsg-0102', 'mock_session_0001', 'assistant', 'TEXT', '您好～先说重要的：哺乳期护肤建议以温和保湿打底，具体产品能不能用，以您的产科医生意见为准，我们不替医生下结论。芙修因芙蓉霜定位是日常保湿护理，配方温和；您之前用出水芙蓉霜适应得不错的话，这次我按「温和打底」帮您配，避开酸类和高活性猛药成分。', 'MEDIUM', 0.86, false, NULL, 'woMockExternal001', 'mock-kfmsg-0102', 'wkMockKF001', 'SYSTEM', now() - interval '3 days' + interval '25 seconds', now() - interval '3 days' + interval '25 seconds'),
  ('mock-kfmsg-0103', 'mock_session_0001', 'user', 'TEXT', '嗯，医生说基础保湿没问题。那你们有什么合适的？', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0103', 'wkMockKF001', 'CUSTOMER', now() - interval '3 days' + interval '6 minutes', now() - interval '3 days' + interval '6 minutes'),
  ('mock-kfmsg-0104', 'mock_session_0001', 'assistant', 'TEXT', '看您是老朋友了～您的订单和积分我都查到了：30 天前订的出水芙蓉霜，账户里还有 598 分。日常全套的话，圣迪妮尔润透保湿套组正合适——五代芙修因芙蓉霜＋芙润安瓶精华＋优能洁面乳，温和保湿为主，套组 ¥798 比单买省 96，下单再攒 798 分。', 'HIGH', 0.9, false, 'mock_prod_0003', 'woMockExternal001', 'mock-kfmsg-0104', 'wkMockKF001', 'SYSTEM', now() - interval '3 days' + interval '6 minutes' + interval '22 seconds', now() - interval '3 days' + interval '6 minutes' + interval '22 seconds'),
  ('mock-kfmsg-0105', 'mock_session_0001', 'user', 'TEXT', '有点超预算了，别家看着便宜的也有', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0105', 'wkMockKF001', 'CUSTOMER', now() - interval '3 days' + interval '11 minutes', now() - interval '3 days' + interval '11 minutes'),
  ('mock-kfmsg-0106', 'mock_session_0001', 'assistant', 'TEXT', '理解～价格差异主要在配方体系和渠道：圣迪妮尔是罗丽芬院线专业线，和台北医学大学有临床合作验证（以批次备案为准），官方授权正品链路、假一赔十。预算紧的话也可以先单入芙修因芙蓉霜 ¥398，不着急凑全套——先小面积试用没问题再全脸用。', 'MEDIUM', 0.88, false, 'mock_prod_0003', 'woMockExternal001', 'mock-kfmsg-0106', 'wkMockKF001', 'SYSTEM', now() - interval '3 days' + interval '11 minutes' + interval '24 seconds', now() - interval '3 days' + interval '11 minutes' + interval '24 seconds'),
  ('mock-kfmsg-0107', 'mock_session_0001', 'user', 'TEXT', '我再想想吧，明天再说', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0107', 'wkMockKF001', 'CUSTOMER', now() - interval '3 days' + interval '13 minutes', now() - interval '3 days' + interval '13 minutes'),
  ('mock-kfmsg-0108', 'mock_session_0001', 'assistant', 'TEXT', '好的，不着急～夜深了早点休息。您的肤质和顾虑我都记下来了，明天您的专属顾问 Lily 会带着成分检测报告找您，哺乳期能用的部分她帮您逐一把关。', 'MEDIUM', 0.84, false, NULL, 'woMockExternal001', 'mock-kfmsg-0108', 'wkMockKF001', 'SYSTEM', now() - interval '3 days' + interval '13 minutes' + interval '20 seconds', now() - interval '3 days' + interval '13 minutes' + interval '20 seconds'),
  ('mock-kfmsg-0109', 'mock_session_0001', 'assistant', 'SYSTEM_NOTE', 'AI 判定转人工：哺乳期安全顾虑＋价格犹豫，连续两轮未推进；已生成交接摘要推送给顾问 Lily（建议动作：发送成分检测报告＋分步方案，先建信任不逼单）', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0109', 'wkMockKF001', 'SYSTEM', now() - interval '3 days' + interval '14 minutes', now() - interval '3 days' + interval '14 minutes'),
  ('mock-kfmsg-0110', 'mock_session_0001', 'assistant', 'SYSTEM_NOTE', '顾问 Lily 已接待并成交：订单 WS20261109KF0001 润透保湿套组 ¥798，会话转化', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0110', 'wkMockKF001', 'SYSTEM', now() - interval '2 days', now() - interval '2 days')
ON CONFLICT (kf_msg_id) DO NOTHING;

-- 场景 2：陈先生熬夜暗沉（先判断后推荐 → AI 全自动成交建单）
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence, send_payment_card,
                                   recommended_product_id, external_user_id, kf_msg_id,
                                   open_kf_id, origin, send_time, created_at) VALUES
  ('mock-kfmsg-0201', 'mock_session_0002', 'user', 'TEXT', '最近加班脸又黄又糙，Lily 视频里说的安瓶精华，我这种能用吗', NULL, NULL, false, NULL, 'woMockExternal002', 'mock-kfmsg-0201', 'wkMockKF001', 'CUSTOMER', now() - interval '30 hours', now() - interval '30 hours'),
  ('mock-kfmsg-0202', 'mock_session_0002', 'assistant', 'TEXT', '先别急着下单～我需要先确认：您偏干还是偏油？最近有没有泛红刺痛？熬夜暗沉多数是屏障疲惫＋缺水，不一定需要猛药。', 'LOW', 0.78, false, NULL, 'woMockExternal002', 'mock-kfmsg-0202', 'wkMockKF001', 'SYSTEM', now() - interval '30 hours' + interval '18 seconds', now() - interval '30 hours' + interval '18 seconds'),
  ('mock-kfmsg-0203', 'mock_session_0002', 'user', 'TEXT', '偏油，T 区出油两颊干，没有刺痛就是暗沉', NULL, NULL, false, NULL, 'woMockExternal002', 'mock-kfmsg-0203', 'wkMockKF001', 'CUSTOMER', now() - interval '30 hours' + interval '4 minutes', now() - interval '30 hours' + interval '4 minutes'),
  ('mock-kfmsg-0204', 'mock_session_0002', 'assistant', 'TEXT', '明白了，混合偏油的健康肤质～芙润安瓶精华对路：保湿修护打底、改善熬夜后的粗糙暗沉，质地清爽不粘腻。晚上洁面后用，白天记得防晒——防晒占提亮一半功劳。单支 ¥328，先试一支就够，不建议一次囤多。', 'HIGH', 0.9, false, 'mock_prod_0001', 'woMockExternal002', 'mock-kfmsg-0204', 'wkMockKF001', 'SYSTEM', now() - interval '30 hours' + interval '4 minutes' + interval '22 seconds', now() - interval '30 hours' + interval '4 minutes' + interval '22 seconds'),
  ('mock-kfmsg-0205', 'mock_session_0002', 'user', 'TEXT', '行，给我建个单', NULL, NULL, false, NULL, 'woMockExternal002', 'mock-kfmsg-0205', 'wkMockKF001', 'CUSTOMER', now() - interval '1 days', now() - interval '1 days'),
  ('mock-kfmsg-0206', 'mock_session_0002', 'assistant', 'MINIPROGRAM', '订单已创建，点击卡片完成支付即可；今晚下单赠黛昂丝焕颜面膜体验装 1 片', 'CLOSING', 0.94, true, 'mock_prod_0001', 'woMockExternal002', 'mock-kfmsg-0206', 'wkMockKF001', 'SYSTEM', now() - interval '1 days' + interval '16 seconds', now() - interval '1 days' + interval '16 seconds'),
  ('mock-kfmsg-0207', 'mock_session_0002', 'assistant', 'SYSTEM_NOTE', '顾客已支付订单 WS20261110KF0002，AI 全自动接待成交', NULL, NULL, false, NULL, 'woMockExternal002', 'mock-kfmsg-0207', 'wkMockKF001', 'SYSTEM', now() - interval '1 days' + interval '40 minutes', now() - interval '1 days' + interval '40 minutes')
ON CONFLICT (kf_msg_id) DO NOTHING;

-- 场景 3：孙女士给妈妈送礼（抗老套组 → 比价异议 → 建单观望）
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence, send_payment_card,
                                   recommended_product_id, external_user_id, kf_msg_id,
                                   open_kf_id, origin, send_time, created_at) VALUES
  ('mock-kfmsg-0301', 'mock_session_0003', 'user', 'TEXT', '想给我妈入套抗老的，五十多岁，你们哪个合适', NULL, NULL, false, NULL, 'woMockExternal003', 'mock-kfmsg-0301', 'wkMockKF001', 'CUSTOMER', now() - interval '5 hours', now() - interval '5 hours'),
  ('mock-kfmsg-0302', 'mock_session_0003', 'assistant', 'TEXT', '阿姨这个年纪的核心诉求是保湿＋紧致～院线焕采尊享套组正合适：芙蓉霜打底＋安瓶精华提拉＋眼周护理，套组比单买省 181。先确认一下：阿姨有没有在用处方类功效产品或近期做过医美？有的话部分步骤要先停。', 'MEDIUM', 0.85, false, 'mock_prod_0005', 'woMockExternal003', 'mock-kfmsg-0302', 'wkMockKF001', 'SYSTEM', now() - interval '5 hours' + interval '24 seconds', now() - interval '5 hours' + interval '24 seconds'),
  ('mock-kfmsg-0303', 'mock_session_0003', 'user', 'TEXT', '没有。就是有点贵，别家礼盒看着差不多便宜两百', NULL, NULL, false, NULL, 'woMockExternal003', 'mock-kfmsg-0303', 'wkMockKF001', 'CUSTOMER', now() - interval '2 hours', now() - interval '2 hours'),
  ('mock-kfmsg-0304', 'mock_session_0003', 'assistant', 'TEXT', '理解～差异主要在：罗丽芬院线配方（与台北医学大学临床合作，以备案为准）、官方授权正品链路假一赔十、礼盒装含手写卡与节庆包装。给妈妈的东西，配方和安全比差价重要。您也可以先自己用小支装建立信心，不着急。', 'HIGH', 0.87, false, 'mock_prod_0005', 'woMockExternal003', 'mock-kfmsg-0304', 'wkMockKF001', 'SYSTEM', now() - interval '2 hours' + interval '26 seconds', now() - interval '2 hours' + interval '26 seconds'),
  ('mock-kfmsg-0305', 'mock_session_0003', 'user', 'TEXT', '先给我建个单吧，我看看', NULL, NULL, false, NULL, 'woMockExternal003', 'mock-kfmsg-0305', 'wkMockKF001', 'CUSTOMER', now() - interval '40 minutes', now() - interval '40 minutes'),
  ('mock-kfmsg-0306', 'mock_session_0003', 'assistant', 'MINIPROGRAM', '订单已创建，2 小时内有效；晚点决定也没关系，赠品这周都有', 'MEDIUM', 0.86, true, 'mock_prod_0005', 'woMockExternal003', 'mock-kfmsg-0306', 'wkMockKF001', 'SYSTEM', now() - interval '30 minutes' + interval '18 seconds', now() - interval '30 minutes' + interval '18 seconds')
ON CONFLICT (kf_msg_id) DO NOTHING;

-- 场景 4：周先生油皮新人（最小必要方案，反推销）
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence, send_payment_card,
                                   recommended_product_id, external_user_id, kf_msg_id,
                                   open_kf_id, origin, send_time, created_at) VALUES
  ('mock-kfmsg-0401', 'mock_session_0004', 'user', 'TEXT', '我 26 男的 油皮 毛孔粗 需要买点啥', NULL, NULL, false, NULL, 'woMockExternal004', 'mock-kfmsg-0401', 'wkMockKF001', 'CUSTOMER', now() - interval '2 hours', now() - interval '2 hours'),
  ('mock-kfmsg-0402', 'mock_session_0004', 'assistant', 'TEXT', '26 岁油皮先别急着上猛药～基础三件打牢：温和洁面＋清爽保湿＋防晒，毛孔问题防晒占一半功劳。等皮肤稳定 2-4 周，再考虑加一个针对性精华，一次只加一样。', 'LOW', 0.75, false, NULL, 'woMockExternal004', 'mock-kfmsg-0402', 'wkMockKF001', 'SYSTEM', now() - interval '2 hours' + interval '18 seconds', now() - interval '2 hours' + interval '18 seconds'),
  ('mock-kfmsg-0403', 'mock_session_0004', 'user', 'TEXT', '就洗面奶保湿防晒？不用买水吗', NULL, NULL, false, NULL, 'woMockExternal004', 'mock-kfmsg-0403', 'wkMockKF001', 'CUSTOMER', now() - interval '2 hours' + interval '10 minutes', now() - interval '2 hours' + interval '10 minutes'),
  ('mock-kfmsg-0404', 'mock_session_0004', 'assistant', 'TEXT', '健康皮肤不需要额外化妆水步骤～按皮肤任务选产品，不按「水乳霜」凑全套。您先把基础三样用对，两周后来跟我说说变化，我再帮您看要不要加东西。小程序注册就送 100 积分，下单还计积分。', 'MEDIUM', 0.8, false, 'mock_prod_0008', 'woMockExternal004', 'mock-kfmsg-0404', 'wkMockKF001', 'SYSTEM', now() - interval '2 hours' + interval '10 minutes' + interval '20 seconds', now() - interval '2 hours' + interval '10 minutes' + interval '20 seconds')
ON CONFLICT (kf_msg_id) DO NOTHING;

-- ─── 商品 Product（9 ACTIVE + 1 DRAFT；图片 lf-p*，由 journey 物料管线生成）───
INSERT INTO products (id, name, slug, description, short_description, cover_image,
                      category, price_fen, original_price_fen, billing_cycle, features,
                      status, sort, created_at, updated_at) VALUES
  ('mock_prod_0008', '葛林若 优能洁面乳 110g', 'glingluo-cleanser',
   E'弱酸性氨基酸表活体系，绵密泡沫温和清洁，洗后不紧绷。\n敏感肌可用，全家适用；早晚各一次，温水打泡上脸。',
   '弱酸亲肤 敏感肌可用 不紧绷',
   'http://localhost:3010/mock/products/lf-p08.jpg', '基础护理', 16800, 19800, 'ONE_TIME',
   '["氨基酸表活","pH5.5 弱酸","敏感肌可用"]'::jsonb, 'ACTIVE', 1,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0009', '黛昂丝 舒润保湿霜 50g', 'daiangsi-moist-cream',
   E'神经酰胺＋角鲨烷修护体系，足量保湿不粘腻。\n换季泛红、干燥起皮的基础打底首选。',
   '神经酰胺修护 足量保湿 不粘腻',
   'http://localhost:3010/mock/products/lf-p09.jpg', '基础护理', 19800, 22800, 'ONE_TIME',
   '["神经酰胺","角鲨烷","换季打底"]'::jsonb, 'ACTIVE', 2,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0010', '葛林若 清透防晒乳 SPF50+ 50g', 'glingluo-sunscreen-spf50',
   E'全波段防护，乳液质地不搓泥不假白。\nLily 反复叮嘱：毛孔和斑点问题，防晒占一半功劳。',
   'SPF50+ PA++++ 不搓泥 清透',
   'http://localhost:3010/mock/products/lf-p10.jpg', '基础护理', 15800, 18800, 'ONE_TIME',
   '["SPF50+ PA++++","全波段防护","乳液质地"]'::jsonb, 'ACTIVE', 3,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0001', '圣迪妮尔 芙润安瓶精华 30ml', 'shengdiniel-hydra-ampoule',
   E'院线级安瓶体系，保湿修护打底，改善熬夜后的粗糙暗沉。\n晚上洁面后使用，白天配合防晒；混合偏油肤质适用，质地清爽不粘腻。',
   '院线安瓶 保湿修护 改善暗沉',
   'http://localhost:3010/mock/products/lf-p01.jpg', '保湿修护', 32800, 35800, 'ONE_TIME',
   '["院线安瓶","保湿修护","清爽质地"]'::jsonb, 'ACTIVE', 10,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0002', '葛林若 焕采透亮精华 30ml', 'glingluo-radiance-serum',
   E'提亮焕采线，面向肤色不均、暗黄的匀净诉求。\n晚上使用，白天必须严格配合防晒；色斑问题请先线下面诊，护肤品仅辅助改善。',
   '匀净提亮 焕采透亮 晚间使用',
   'http://localhost:3010/mock/products/lf-p02.jpg', '提亮焕采', 29800, 32800, 'ONE_TIME',
   '["匀净提亮","晚间护理","清爽型"]'::jsonb, 'ACTIVE', 20,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0003', '圣迪妮尔 润透保湿套组', 'shengdiniel-moist-set',
   E'五代芙修因芙蓉霜 50g ＋ 芙润安瓶精华 30ml ＋ 优能洁面乳 110g。\n温和保湿打底的全套日常方案，哺乳期友好（仍建议先咨询医生）；套组 ¥798 比单买省 96。',
   '芙蓉霜+安瓶+洁面 比单买省 96',
   'http://localhost:3010/mock/products/lf-p03.jpg', '保湿修护', 79800, 89400, 'ONE_TIME',
   '["芙修因芙蓉霜","芙润安瓶精华","优能洁面乳"]'::jsonb, 'ACTIVE', 30,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0004', '葛林若 出水芙蓉霜 50g', 'glingluo-lotus-cream',
   E'罗丽芬明星单品：出水芙蓉系列，补水保湿、改善干燥细纹，适合干性及熟龄肌日常使用。\n与台北医学大学临床合作验证配方（以批次备案为准）；早晚薄涂，首次使用建议小面积试用。',
   '明星单品 补水保湿 干纹改善',
   'http://localhost:3010/mock/products/lf-p04.jpg', '明星单品', 49800, 56800, 'ONE_TIME',
   '["出水芙蓉","临床合作验证","明星单品"]'::jsonb, 'ACTIVE', 40,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0005', '圣迪妮尔 院线焕采尊享套组', 'shengdiniel-premium-set',
   E'芙蓉霜打底＋芙润安瓶提拉＋眼周护理，面向熟龄肌的保湿紧致全套。\n礼盒装含手写卡与节庆包装；套组比单买省 181。',
   '院线尊享礼盒 省享 181',
   'http://localhost:3010/mock/products/lf-p05.jpg', '院线尊享', 89900, 108000, 'ONE_TIME',
   '["芙蓉霜","安瓶精华","礼盒装"]'::jsonb, 'ACTIVE', 50,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0006', '黛昂丝 焕颜安瓶面膜 5 片装', 'daiangsi-ampoule-mask',
   E'安瓶精华浸渍面膜，晒后与熬夜后的密集修护。\n两周一次即可，敷后无需洗脸，直接进行后续保湿。',
   '安瓶面膜 密集修护 两周一次',
   'http://localhost:3010/mock/products/lf-p06.jpg', '安瓶面膜', 22800, 26800, 'ONE_TIME',
   '["安瓶浸渍","密集修护","5 片装"]'::jsonb, 'ACTIVE', 60,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0007', '葛林若 紧致赋弹眼霜 20g（选品中）', 'glingluo-eye-cream',
   'DRAFT 状态样例：Lily 正在选品评估的紧致眼周护理，未上架、商城列表不可见。',
   '选品评估中 暂未上架',
   'http://localhost:3010/mock/products/lf-p07.jpg', '眼周护理', 29800, NULL, 'ONE_TIME',
   '["紧致赋弹","选品评估中"]'::jsonb, 'DRAFT', 99,
   now() - interval '40 days', now() - interval '40 days')
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name, slug = EXCLUDED.slug, description = EXCLUDED.description,
  short_description = EXCLUDED.short_description, cover_image = EXCLUDED.cover_image,
  category = EXCLUDED.category, price_fen = EXCLUDED.price_fen,
  original_price_fen = EXCLUDED.original_price_fen, features = EXCLUDED.features,
  status = EXCLUDED.status, sort = EXCLUDED.sort, updated_at = EXCLUDED.updated_at,
  deleted_at = NULL;

-- ─── 积分礼品 Gift ───────────────────────────────────────────
INSERT INTO gifts (id, name, description, cover_image, category,
                   points_price, stock, status, sort, created_at, updated_at) VALUES
  ('mock_gift_0001', '罗丽芬美妆冰锤', '护肤伴侣：敏感期冰敷舒缓、晨间消肿退红；金属冰珠材质，上脸更温和。专场下单赠品同款。',
   'http://localhost:3010/mock/gifts/gift-1.jpg', '护肤工具', 199, 199, 'ACTIVE', 1,
   now() - interval '30 days', now() - interval '1 days'),
  ('mock_gift_0002', '旅行洗漱包', '护肤品收纳 / 旅行护肤包，大开口好取放，防水内衬。',
   'http://localhost:3010/mock/gifts/gift-2.jpg', '出行好物', 149, 200, 'ACTIVE', 2,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_gift_0003', '迷你护肤小冰箱 4L', '护肤品冷藏仓：精华、面膜冰镇保存，活性更稳定，上脸更舒服。带镜面门与半导体静音制冷。',
   'http://localhost:3010/mock/gifts/gift-3.jpg', '护肤工具', 999, 50, 'ACTIVE', 3,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_gift_0004', '红蓝光注氧美容仪', '红蓝光＋注氧导入，有助精华高效吸收；居家美容仪入门首选。',
   'http://localhost:3010/mock/gifts/gift-4.jpg', '美容仪器', 1299, 50, 'ACTIVE', 4,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_gift_0005', '红光刮痧板', '面部按摩美容：红光温感＋微电流刺激，晨间消肿、提拉轮廓。',
   'http://localhost:3010/mock/gifts/gift-5.jpg', '美容仪器', 999, 50, 'ACTIVE', 5,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_gift_0006', '罗丽芬联名化妆镜', 'LED 自然光化妆镜，罗丽芬联名周边；筹备中，暂不可兑换。',
   'http://localhost:3010/mock/products/g06.jpg', '美妆工具', 699, 0, 'DRAFT', 90,
   now() - interval '10 days', now() - interval '10 days'),
  ('mock_gift_0007', '旅行分装瓶三件套', '按压分装、登机友好；已下架（保留历史兑换记录可见）。',
   'http://localhost:3010/mock/products/g07.jpg', '出行好物', 199, 0, 'OFFLINE', 91,
   now() - interval '60 days', now() - interval '15 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 小程序用户 User（微信静默注册形态）──────────────────────
INSERT INTO users (id, username, openid, nickname, avatar, phone, "passwordHash",
                   "isActive", "createdAt", "updatedAt") VALUES
  ('mock_user_0001', 'wx_woMockWxUser001', 'woMockWxUser001', 'yanyan', NULL, '13800000001', '',
   true, now() - interval '30 days', now() - interval '30 days'),
  ('mock_user_0002', 'wx_woMockWxUser002', 'woMockWxUser002', 'Momo', NULL, '13800000002', '',
   true, now() - interval '18 days', now() - interval '18 days'),
  ('mock_user_0003', 'wx_woMockWxUser003', 'woMockWxUser003', '阿真', NULL, '13800000003', '',
   true, now() - interval '10 days', now() - interval '10 days'),
  ('mock_user_0004', 'wx_woMockWxUser004', 'woMockWxUser004', 'K先生', NULL, '13800000004', '',
   true, now() - interval '5 days', now() - interval '5 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 收货地址 Address ────────────────────────────────────────
INSERT INTO addresses (id, user_id, receiver, phone, province, city, district, detail,
                       is_default, created_at, updated_at, "deletedAt") VALUES
  ('mock_addr_0001', 'mock_user_0001', '王艳', '13800000001', '广东省', '深圳市', '南山区', '科技园南路 88 号 A 座 1201', true,  now() - interval '30 days', now() - interval '30 days', NULL),
  ('mock_addr_0002', 'mock_user_0001', '王艳（公司）', '13800000001', '广东省', '深圳市', '南山区', '深圳湾科技生态园 9 栋 502', false, now() - interval '29 days', now() - interval '29 days', NULL),
  ('mock_addr_0003', 'mock_user_0002', 'Momo', '13800000002', '浙江省', '杭州市', '西湖区', '文三路 199 号创业大厦 803', true,  now() - interval '18 days', now() - interval '18 days', NULL),
  ('mock_addr_0004', 'mock_user_0003', '阿真', '13800000003', '北京市', '北京市', '朝阳区', '望京 SOHO T3 2105', true,  now() - interval '10 days', now() - interval '10 days', NULL)
ON CONFLICT (id) DO NOTHING;

-- ─── 会员等级 MembershipLevel（罗丽芬四档）───────────────────
INSERT INTO membership_levels (id, name, min_paid_amount_fen, benefits, sort, is_active,
                               created_at, updated_at) VALUES
  ('mock_level_0001', '芙蓉新肌', 0,
   '["新人专享 100 积分欢迎礼","生日月双倍积分","专场优先通知"]'::jsonb, 1, true,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_level_0002', '润活会员', 50000,
   '["消费 1.2 倍积分","订单满赠小样 2 件","会员专享价"]'::jsonb, 2, true,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_level_0003', '钻致会员', 200000,
   '["消费 1.5 倍积分","1v1 院线美肤顾问","新品优先试用"]'::jsonb, 3, true,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_level_0004', '挚爱黑卡', 600000,
   '["消费 2 倍积分","全年顺丰包邮","线下沙龙优先席位"]'::jsonb, 4, true,
   now() - interval '30 days', now() - interval '30 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 专属兑换卡 CouponTemplate ───────────────────────────────
-- 历史真实模板行改绑到芙润安瓶精华
UPDATE coupon_templates
SET name = '老客专享 · 芙润安瓶精华 0 元体验', product_id = 'mock_prod_0001', updated_at = now()
WHERE id = 'cmudwr3kz0001csqd8ttgiljf' AND product_id IN ('mock_prod_0001', 'clxyz5xfz0001vsqd44rfbxwy');

INSERT INTO coupon_templates (id, name, product_id, total_count, valid_days, status, sort,
                              created_at, updated_at) VALUES
  ('mock_tpl_0002', '焕新礼遇 · 润透保湿套组体验', 'mock_prod_0003', 50, 7, 'ACTIVE', 2,
   now() - interval '10 days', now() - interval '10 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 订单 Order（13 单，覆盖状态 × 来源矩阵）─────────────────
-- MINIAPP：Momo 两单 PAID
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", paid_at, paid_transaction_id,
                    expire_at, created_at, updated_at) VALUES
  ('mock_order_0001', 'WS20261107MA0001', 'MINIAPP', 'mock_user_0002', 'mock_prod_0004', 1,
   49800, 49800, 'PAID',
   '{"receiver":"Momo","phone":"13800000002","province":"浙江省","city":"杭州市","district":"西湖区","detail":"文三路 199 号创业大厦 803"}'::jsonb,
   now() - interval '4 days', 'mock_tx_minapp_0001', now() - interval '3 days' + interval '2 hours',
   now() - interval '4 days' - interval '10 minutes', now() - interval '4 days'),
  ('mock_order_0002', 'WS20261108MA0002', 'MINIAPP', 'mock_user_0002', 'mock_prod_0001', 2,
   32800, 65600, 'PAID',
   '{"receiver":"Momo","phone":"13800000002","province":"浙江省","city":"杭州市","district":"西湖区","detail":"文三路 199 号创业大厦 803"}'::jsonb,
   now() - interval '3 days', 'mock_tx_minapp_0002', now() - interval '2 days' + interval '2 hours',
   now() - interval '3 days' - interval '15 minutes', now() - interval '3 days'),
-- 王艳主线：30 天前抖音回流首单（出水芙蓉霜，已发货完成）
  ('mock_order_0003', 'WS20261012MA0003', 'MINIAPP', 'mock_user_0001', 'mock_prod_0004', 1,
   49800, 49800, 'COMPLETED',
   '{"receiver":"王艳","phone":"13800000001","province":"广东省","city":"深圳市","district":"南山区","detail":"科技园南路 88 号 A 座 1201"}'::jsonb,
   now() - interval '30 days', 'mock_tx_minapp_0003', now() - interval '29 days' + interval '2 hours',
   now() - interval '30 days' - interval '8 minutes', now() - interval '28 days')
ON CONFLICT (id) DO NOTHING;

UPDATE orders SET ship_company = '顺丰速运', ship_no = 'SF13600011001', updated_at = now() - interval '28 days'
WHERE id = 'mock_order_0003' AND ship_no IS NULL;

-- MINIAPP PENDING ×2（阿真，未过期）
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", expire_at, created_at, updated_at) VALUES
  ('mock_order_0004', 'WS20261111MA0004', 'MINIAPP', 'mock_user_0003', 'mock_prod_0009', 1,
   19800, 19800, 'PENDING',
   '{"receiver":"阿真","phone":"13800000003","province":"北京市","city":"北京市","district":"朝阳区","detail":"望京 SOHO T3 2105"}'::jsonb,
   now() + interval '2 hours', now() - interval '20 minutes', now() - interval '20 minutes'),
  ('mock_order_0005', 'WS20261111MA0005', 'MINIAPP', 'mock_user_0003', 'mock_prod_0010', 2,
   15800, 31600, 'PENDING',
   '{"receiver":"阿真","phone":"13800000003","province":"北京市","city":"北京市","district":"朝阳区","detail":"望京 SOHO T3 2105"}'::jsonb,
   now() + interval '2 hours', now() - interval '5 minutes', now() - interval '5 minutes')
ON CONFLICT (id) DO NOTHING;

-- KF_SESSION：王艳主线成交单（Lily 侧边栏跟进成交）+ 陈先生 AI 全自动成交单
INSERT INTO orders (id, order_no, source, contact_id, session_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    paid_at, paid_transaction_id, expire_at, metadata,
                    created_at, updated_at) VALUES
  ('mock_order_0006', 'WS20261109KF0001', 'KF_SESSION', 'mock_contact_0001', 'mock_session_0001', 'mock_prod_0003', 1,
   79800, 79800, 'PAID',
   now() - interval '2 days', 'mock_tx_kf_0001', now() - interval '1 days' + interval '2 hours',
   '{"channel":"wechat-kf","mock":true}'::jsonb,
   now() - interval '2 days' - interval '3 minutes', now() - interval '2 days'),
  ('mock_order_0007', 'WS20261110KF0002', 'KF_SESSION', 'mock_contact_0002', 'mock_session_0002', 'mock_prod_0001', 1,
   32800, 32800, 'PAID',
   now() - interval '1 days', 'mock_tx_kf_0002', now() - interval '12 hours',
   '{"channel":"wechat-kf","mock":true}'::jsonb,
   now() - interval '1 days' - interval '40 minutes', now() - interval '1 days')
ON CONFLICT (id) DO NOTHING;

-- KF_SESSION PENDING ×2（孙女士送礼观望单 / 周先生新人基础单）
INSERT INTO orders (id, order_no, source, contact_id, session_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    expire_at, metadata, created_at, updated_at) VALUES
  ('mock_order_0008', 'WS20261111KF0003', 'KF_SESSION', 'mock_contact_0003', 'mock_session_0003', 'mock_prod_0005', 1,
   89900, 89900, 'PENDING',
   now() + interval '1 hours', '{"channel":"wechat-kf","mock":true}'::jsonb,
   now() - interval '30 minutes', now() - interval '30 minutes'),
  ('mock_order_0009', 'WS20261111KF0004', 'KF_SESSION', 'mock_contact_0004', 'mock_session_0004', 'mock_prod_0008', 1,
   16800, 16800, 'PENDING',
   now() + interval '2 hours', '{"channel":"wechat-kf","mock":true}'::jsonb,
   now() - interval '1 hours', now() - interval '1 hours')
ON CONFLICT (id) DO NOTHING;

-- ADMIN_MANUAL COMPLETED ×1（后台代录 + 已发货：Momo 尊享套组）
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", paid_at, paid_transaction_id,
                    ship_company, ship_no, created_by_id,
                    expire_at, created_at, updated_at) VALUES
  ('mock_order_0010', 'WS20261104AD0001', 'ADMIN_MANUAL', 'mock_user_0002', 'mock_prod_0005', 1,
   89900, 89900, 'COMPLETED',
   '{"receiver":"Momo","phone":"13800000002","province":"浙江省","city":"杭州市","district":"西湖区","detail":"文三路 199 号创业大厦 803"}'::jsonb,
   now() - interval '7 days', 'mock_tx_admin_0001', '中通快递', 'ZT0000000002', NULL,
   now() - interval '6 days' + interval '2 hours',
   now() - interval '7 days' - interval '30 minutes', now() - interval '1 days')
ON CONFLICT (id) DO NOTHING;

-- MINIAPP REFUNDED ×1（Momo 面膜未拆封退货）
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", paid_at, paid_transaction_id,
                    refunded_at, refund_amount_fen, refund_reason,
                    expire_at, created_at, updated_at) VALUES
  ('mock_order_0011', 'WS20261103MA0011', 'MINIAPP', 'mock_user_0002', 'mock_prod_0006', 1,
   22800, 22800, 'REFUNDED',
   '{"receiver":"Momo","phone":"13800000002","province":"浙江省","city":"杭州市","district":"西湖区","detail":"文三路 199 号创业大厦 803"}'::jsonb,
   now() - interval '8 days', 'mock_tx_minapp_0011',
   now() - interval '6 days', 22800, '近期皮肤敏感，暂不使用，未拆封七天无理由',
   now() - interval '7 days' + interval '2 hours',
   now() - interval '8 days' - interval '6 minutes', now() - interval '6 days')
ON CONFLICT (id) DO NOTHING;

-- MINIAPP CANCELLED ×1（K先生超时未支付）
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", expire_at, created_at, updated_at) VALUES
  ('mock_order_0012', 'WS20261102MA0012', 'MINIAPP', 'mock_user_0004', 'mock_prod_0010', 1,
   15800, 15800, 'CANCELLED',
   '{"receiver":"K先生","phone":"13800000004","province":"上海市","city":"上海市","district":"徐汇区","detail":"漕溪北路 88 号 1802"}'::jsonb,
   now() - interval '9 days' + interval '2 hours',
   now() - interval '9 days' - interval '10 minutes', now() - interval '9 days')
ON CONFLICT (id) DO NOTHING;

-- POINTS_REDEEM ×1（yanyan 积分兑换洗漱包，王艳主线：1 天前）
INSERT INTO orders (id, order_no, source, user_id, gift_id, quantity,
                    unit_price_fen, total_amount_fen, points_cost, status,
                    "addressSnapshot", paid_at, metadata,
                    created_at, updated_at) VALUES
  ('mock_order_0013', 'WS20261110PR0001', 'POINTS_REDEEM', 'mock_user_0001', 'mock_gift_0002', 1,
   0, 0, 149, 'PAID',
   '{"receiver":"王艳","phone":"13800000001","province":"广东省","city":"深圳市","district":"南山区","detail":"科技园南路 88 号 A 座 1201"}'::jsonb,
   now() - interval '1 days', '{"mock":true}'::jsonb,
   now() - interval '1 days' - interval '5 minutes', now() - interval '1 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 积分流水 PointsLedger（1 元 = 1 分；余额由流水驱动）──────
INSERT INTO points_ledgers (id, user_id, delta, balance_after, reason, "reasonCode",
                            ref_order_id, idempotency_key, created_at) VALUES
  ('mock_pl_0001', 'mock_user_0001', 100,  100,  '注册欢迎礼', 'REGISTER_WELCOME', NULL, 'REGISTER_WELCOME:mock_user_0001', now() - interval '30 days'),
  ('mock_pl_0002', 'mock_user_0001', 498,  598,  '订单奖励', 'ORDER_PAID', 'mock_order_0003', 'ORDER_PAID:mock_order_0003', now() - interval '30 days'),
  ('mock_pl_0003', 'mock_user_0001', 798,  1396, '订单奖励', 'ORDER_PAID', 'mock_order_0006', 'ORDER_PAID:mock_order_0006', now() - interval '2 days'),
  ('mock_pl_0004', 'mock_user_0001', -149, 1247, '兑换礼品', 'ORDER_REDEEM', 'mock_order_0013', 'ORDER_REDEEM:mock_order_0013', now() - interval '1 days'),
  ('mock_pl_0005', 'mock_user_0002', 100,  100,  '注册欢迎礼', 'REGISTER_WELCOME', NULL, 'REGISTER_WELCOME:mock_user_0002', now() - interval '18 days'),
  ('mock_pl_0006', 'mock_user_0002', 899,  999,  '订单奖励', 'ORDER_PAID', 'mock_order_0010', 'ORDER_PAID:mock_order_0010', now() - interval '7 days'),
  ('mock_pl_0007', 'mock_user_0002', 498,  1497, '订单奖励', 'ORDER_PAID', 'mock_order_0001', 'ORDER_PAID:mock_order_0001', now() - interval '4 days'),
  ('mock_pl_0008', 'mock_user_0002', 656,  2153, '订单奖励', 'ORDER_PAID', 'mock_order_0002', 'ORDER_PAID:mock_order_0002', now() - interval '3 days'),
  ('mock_pl_0009', 'mock_user_0003', 100,  100,  '注册欢迎礼', 'REGISTER_WELCOME', NULL, 'REGISTER_WELCOME:mock_user_0003', now() - interval '10 days'),
  ('mock_pl_0010', 'mock_user_0004', 100,  100,  '注册欢迎礼', 'REGISTER_WELCOME', NULL, 'REGISTER_WELCOME:mock_user_0004', now() - interval '5 days')
ON CONFLICT (idempotency_key) DO NOTHING;

-- ─── 用户积分余额与累计消费回填（与流水对账一致）─────────────
UPDATE users SET points_balance = 1247, total_paid_fen = 129600, "updatedAt" = now() WHERE id = 'mock_user_0001';
UPDATE users SET points_balance = 2153, total_paid_fen = 205300, "updatedAt" = now() WHERE id = 'mock_user_0002';
UPDATE users SET points_balance = 100,  total_paid_fen = 0,      "updatedAt" = now() WHERE id = 'mock_user_0003';
UPDATE users SET points_balance = 100,  total_paid_fen = 0,      "updatedAt" = now() WHERE id = 'mock_user_0004';

-- ─── OneID 打通：王艳（KF/企微 Contact）与小程序用户 yanyan 归并为同一人 ───
UPDATE contacts SET user_id = 'mock_user_0001', updated_at = now()
WHERE id = 'mock_contact_0001';

-- ─── 知识库 KnowledgeNode（罗丽芬话术源泉）───────────────────
INSERT INTO knowledge_nodes (id, "nodeType", title, content, metadata, status, sort, source_url, created_at, updated_at) VALUES
  ('mock_kn_001', 'ENTITY', '出水芙蓉霜（葛林若）',
   E'葛林若明星单品：出水芙蓉系列，补水保湿、改善干燥细纹，干性及熟龄肌日常打底。与台北医学大学临床合作验证配方（以批次备案为准）。参考价 498 元/50g。\n话术锚点：明星单品、临床合作背景，但不得表述为「医疗功效」或「医美替代」；首次使用建议小面积试用。',
   '{"brand":"葛林若 GLINGLUO","productId":"mock_prod_0004"}'::jsonb, 'ACTIVE', 10, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_002', 'ENTITY', '五代芙修因芙蓉霜（圣迪妮尔）',
   E'圣迪妮尔院线专业线核心面霜：保湿＋淡纹紧致，适合干敏肌与暗沉肌。哺乳期友好定位（温和保湿打底），但涉及个体安全仍建议先咨询医生。参考价 398 元/50g。\n边界：不得承诺「抗衰治疗」；孕哺人群按特殊人群口径处理。',
   '{"brand":"圣迪妮尔","productId":"mock_prod_0003"}'::jsonb, 'ACTIVE', 20, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_003', 'ENTITY', '芙润安瓶精华（圣迪妮尔）',
   E'院线级安瓶体系：保湿修护打底、改善熬夜后的粗糙暗沉，质地清爽不粘腻，混合偏油适用。用法：晚上洁面后使用，白天严格防晒。\n话术锚点：先补水修护再谈提亮；不建议一次囤多，先试一支。',
   '{"brand":"圣迪妮尔","productId":"mock_prod_0001"}'::jsonb, 'ACTIVE', 30, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_004', 'ENTITY', '润透保湿套组（圣迪妮尔）',
   E'五代芙修因芙蓉霜 50g＋芙润安瓶精华 30ml＋优能洁面乳 110g：温和保湿打底全套，套组 ¥798 比单买省 96。\n适合：干皮日常全套、哺乳期温和方案（先咨询医生）、新手入门。话术锚点：预算紧可拆开先单入芙蓉霜，允许不成交。',
   '{"brand":"圣迪妮尔","productId":"mock_prod_0003"}'::jsonb, 'ACTIVE', 40, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_005', 'ENTITY', '优能洁面乳（葛林若）110g',
   E'弱酸性氨基酸表活，绵密泡沫温和清洁，洗后不紧绷；敏感肌可用，基础三件的第一步。参考价 168 元。\n话术锚点：健康皮肤不需要额外「化妆水」步骤，按皮肤任务选产品。',
   '{"brand":"葛林若 GLINGLUO","productId":"mock_prod_0008"}'::jsonb, 'ACTIVE', 50, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_006', 'POLICY', '最小必要原则（Lily 方法论底座）',
   E'温和清洁、足量保湿、严格防晒——三件打牢再谈功效。健康皮肤不需要额外「化妆水」步骤；进阶功效建立在皮肤稳定 2-4 周之上，一次只新增一个专项。\n话术锚点：按皮肤任务选产品，不按「水-精华-乳-霜」凑全套；预算有限先买防晒和保湿；允许不成交。',
   NULL, 'ACTIVE', 60, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_007', 'POLICY', '刺痛泛红等不适处理规则',
   E'首次刺痛：立即停用该产品，清水洗去，观察 24-48 小时。持续泛红/脱屑：暂停全部功效产品，只留基础三件，72 小时无缓解建议就医。\n红旗症状（必须引导就医，禁止继续推荐产品）：明显肿胀、水疱、渗出、持续疼痛、眼周/黏膜受累、疑似感染、大面积突发皮疹。',
   NULL, 'ACTIVE', 70, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_008', 'POLICY', '特殊人群与特殊阶段（孕哺/未成年人/医美术后）',
   E'孕期哺乳期：以温和保湿防晒为主，不推荐高浓度酸类、视黄醇等高活性功效产品；具体产品使用遵产科/皮肤科医生意见，AI 与顾问均不得替医生下结论。12 岁以下：不推荐功效型护肤品。医美破皮项目后 72 小时内一切以医嘱为准。\n涉及孕哺安全疑虑且客户持续追问 → 建议转人工，由顾问一对一跟进。',
   NULL, 'ACTIVE', 80, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_009', 'POLICY', '退换货与发货规则',
   E'商城商品自签收起 7 天可申请退换，需商品完好、包装齐全；化妆品拆封后不支持无理由退货（质量问题除外）。质量问题来回运费由商家承担。\n发货：现货 48 小时内发出，顺丰包邮；套组类以专场发货时效为准。',
   NULL, 'ACTIVE', 90, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_010', 'POLICY', '正品与渠道保障',
   E'所有产品走罗丽芬官方授权链路，官方小程序与顾问渠道是唯一正品入口，假一赔十。\n价格口径：与台北医学大学临床合作验证的是配方体系（以备案为准），不得表述为「医院品牌」；不与无法核验渠道的低价硬比，强调正品链路、临床验证与积分的长期价值。',
   NULL, 'ACTIVE', 100, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_011', 'RECO', '哺乳期温和方案（润透保湿套组）',
   E'哺乳期护肤以温和保湿打底：优能洁面乳（温和清洁）＋五代芙修因芙蓉霜（保湿修护）＋严格防晒（物理遮挡优先）。芙润安瓶精华视皮肤稳定情况隔天使用。\n前提口径：始终先建议咨询产科医生；出现刺痛泛红立即停用。适合：宝妈、敏感肌、干皮日常。',
   '{"mainSku":"mock_prod_0003","mainSkuName":"润透保湿套组","recoSkus":[{"id":"mock_prod_0004","name":"出水芙蓉霜"},{"id":"mock_prod_0010","name":"清透防晒乳"}]}'::jsonb,
   'ACTIVE', 110, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_012', 'RECO', '熬夜暗沉组合（安瓶精华＋防晒）',
   E'熬夜暗沉多数是屏障疲惫＋缺水：芙润安瓶精华（补水修护打底）＋白天严格防晒（提亮一半功劳）。先用 2 周看粗糙改善，再谈提亮进阶。\n适合：加班党、混合偏油。话术锚点：先补水修护，再谈提亮。',
   '{"mainSku":"mock_prod_0001","mainSkuName":"芙润安瓶精华","recoSkus":[{"id":"mock_prod_0010","name":"清透防晒乳"},{"id":"mock_prod_0006","name":"焕颜安瓶面膜"}]}'::jsonb,
   'ACTIVE', 120, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_013', 'RECO', '新手最小必要方案（基础三件）',
   E'新手/年轻肌/油皮最小方案：优能洁面乳＋舒润保湿霜（油皮少量）＋清透防晒乳。两周稳定后最多加一个专项：暗沉→芙润安瓶精华；紧致→芙蓉霜。\n话术锚点：不买水、不凑全套、先防晒。',
   '{"mainSku":"mock_prod_0008","mainSkuName":"优能洁面乳","recoSkus":[{"id":"mock_prod_0009","name":"舒润保湿霜"},{"id":"mock_prod_0010","name":"清透防晒乳"}]}'::jsonb,
   'ACTIVE', 130, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_014', 'DRAFT', '紧致赋弹眼霜沟通口径（审核中）',
   '待审核内容：眼周护理属辅助改善范畴，不得承诺「去眼袋/消除细纹」；进阶眼周问题建议面诊。审核通过后生效。',
   NULL, 'DRAFT', 140, NULL,
   now() - interval '3 days', now() - interval '3 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 复购/跟进任务 CopilotTask（王艳主线为主；新 schema：source_type/source_id/title）──
INSERT INTO copilot_tasks (id, contact_id, task_type, status, source_type, source_id, title,
                           payload, trigger_at, done_at, created_at, updated_at) VALUES
  ('mock_task_0000', 'mock_contact_0001', 'ESCALATION', 'DONE', 'KF_ESCALATION', 'mock_session_0001', 'AI 转人工：哺乳期安全顾虑＋价格犹豫',
   '{"summary":{"customerDemand":"哺乳期能不能用芙修因芙蓉霜，预算有顾虑","aiAnswered":"已给安全边界与温和方案，未替医生下结论","emotion":"平静，偏犹豫","keyMemory":["敏感肌，换新品先小样试用","预算 300-500 档"],"suggestedAction":"发送成分检测报告＋分步方案，先建信任不逼单"},"result":"顾问 Lily 接待并成交 WS20261109KF0001（润透保湿套组 ¥798）"}'::jsonb,
   now() - interval '3 days', now() - interval '2 days',
   now() - interval '3 days', now() - interval '2 days'),
  ('mock_task_0001', 'mock_contact_0001', 'FOLLOW_UP', 'PENDING', 'ADMIN_MANUAL', NULL, '润透保湿套组用法回访',
   '{"orderNo":"WS20261109KF0001","productName":"圣迪妮尔 润透保湿套组","totalAmountFen":79800,"taskLabel":"用法回访","suggestText":"王姐，套组到手了吧～第一周先隔天用安瓶精华，芙蓉霜早晚薄涂就行。上手有任何不舒服随时拍给我，别硬扛。"}'::jsonb,
   now() - interval '1 days', NULL,
   now() - interval '2 days', now() - interval '1 days'),
  ('mock_task_0002', 'mock_contact_0001', 'REPURCHASE', 'PENDING', 'ORDER', 'mock_order_0003', NULL,
   '{"orderNo":"WS20261012MA0003","productName":"葛林若 出水芙蓉霜 50g","totalAmountFen":49800,"taskLabel":"复购跟进","suggestText":"王姐，出水芙蓉霜用到现在差不多见底了吧？您的肤质反馈一直很好，这次会员日有返场价，要不要顺手备一瓶？"}'::jsonb,
   now() + interval '13 days', NULL,
   now() - interval '3 days', now() - interval '3 days'),
  ('mock_task_0003', 'mock_contact_0001', 'REPURCHASE', 'PENDING', 'ORDER', 'mock_order_0006', NULL,
   '{"orderNo":"WS20261109KF0001","productName":"圣迪妮尔 润透保湿套组","totalAmountFen":79800,"taskLabel":"复购跟进","suggestText":"王姐，润透保湿套组用满三周后，芙蓉霜早晚薄涂、安瓶精华晚上叠一层就够。用得顺利的话我帮您留意下一套专场价？"}'::jsonb,
   now() + interval '43 days', NULL,
   now() - interval '2 days', now() - interval '2 days'),
  ('mock_task_0004', 'mock_contact_0003', 'REPURCHASE', 'PENDING', 'ORDER', 'mock_order_0010', NULL,
   '{"orderNo":"WS20261104AD0001","productName":"圣迪妮尔 院线焕采尊享套组","totalAmountFen":89900,"taskLabel":"复购跟进","suggestText":"静姐，给阿姨的尊享套组用满一个月了吧？紧致感受有没有变化？会员日礼盒有返场，提前跟您留一套～"}'::jsonb,
   now() + interval '23 days', NULL,
   now() - interval '7 days', now() - interval '7 days')
ON CONFLICT (source_type, source_id, task_type) DO NOTHING;

-- ─── SendEvent 话术快照：真实行替换为罗丽芬话术 ──────────────
UPDATE send_events SET content_snapshot =
  '芙润安瓶精华不是猛药哦～它的定位是保湿修护打底：先把熬夜后的缺水和粗糙解决掉，提亮是水润度上来之后的事。白天防晒一步都不能省，防晒占提亮一半功劳。'
WHERE id = 'cmu3iwb3200008mqdnjarwafm';
UPDATE send_events SET content_snapshot =
  '可以的～单入芙修因芙蓉霜 398，润透保湿套组（芙蓉霜＋安瓶精华＋洁面乳）798，比单买省 96。您要是两样都在考虑，套组更划算；预算紧先单入芙蓉霜也完全够用，不着急凑全套。'
WHERE id = 'cmu3m4wmw0000cdqd7psnafff';
UPDATE send_events SET content_snapshot =
  '哺乳期这件事先说清楚：温和保湿为主，具体能不能用，以您的产科医生意见为准，我们不替医生下结论。日常打底建议芙修因芙蓉霜，配方温和；高活性功效类先停，等哺乳期结束再聊进阶。'
WHERE id = 'cmu3mcldq0000z1qdkhj5c21i';
UPDATE send_events SET content_snapshot =
  '您好呀～我是 Lily 的美肤小助理。Lily 一直说先判断再花钱：您最近皮肤要是有刺痛泛红，先停掉功效产品、只用基础三件；稳定了咱们再聊怎么搭，不着急让您买。'
WHERE id = 'cmucg7bke001074qdzzcfj3ln';
UPDATE send_events SET content_snapshot =
  '收到～会员日今晚 8 点开始，润透保湿套组专场价还赠罗丽芬美妆冰锤。不过 Lily 叮嘱先看状态：近期有敏感、破损或者刚做完医美，这次先别囤，皮肤稳定了随时找我，一样有安排。'
WHERE id = 'cmuch2phb001974qd3d4ke1fm';

-- ─── 员工 Employee：主理人顾问 Lily ──────────────────────────
UPDATE employees
SET title = '主理人 · 资深美肤顾问',
    bio = '罗丽芬主理人 Lily，院线美肤顾问出身，擅长敏感肌修护与哺乳期温和方案，1v1 定制护肤节奏',
    updated_at = now()
WHERE wecom_userid = 'xiaoming_test';

-- ─── 服务台：yanyan（王艳）服务档案与偏好 ────────────────────
INSERT INTO user_service_profiles (id, user_id, preferences, onboarded_at,
                                   ai_personalization, contact_window,
                                   created_at, updated_at) VALUES
  ('mock_usp_0001', 'mock_user_0001',
   '{"favorites":["保湿修护","安瓶精华"],"taboo":["香精","酒精"],"budgetYuan":500,"cycleDays":45}'::jsonb,
   now() - interval '29 days', true, 'EVENING',
   now() - interval '30 days', now() - interval '29 days')
ON CONFLICT (user_id) DO UPDATE SET
  preferences = EXCLUDED.preferences, onboarded_at = EXCLUDED.onboarded_at,
  ai_personalization = EXCLUDED.ai_personalization, contact_window = EXCLUDED.contact_window,
  updated_at = EXCLUDED.updated_at;

-- 服务动态提醒（今日为你卡 + 动态流数据源；最新 2 条未读）
INSERT INTO user_service_reminders (id, user_id, type, title, body, link_path,
                                    source_type, source_id, occurred_at, visible_from,
                                    expires_at, read_at, metadata, created_at, updated_at) VALUES
  ('mock_rem_0001', 'mock_user_0001', 'ADVISOR_ACTION',
   '专属顾问已就位', 'Lily 已成为您的专属美肤顾问；罗丽芬会员可随时留言咨询用法与搭配',
   NULL, 'ORDER', 'mock_order_0003',
   now() - interval '30 days', now() - interval '30 days', NULL, now() - interval '29 days',
   NULL, now() - interval '30 days', now() - interval '30 days'),
  ('mock_rem_0002', 'mock_user_0001', 'LOGISTICS_DELIVERED',
   '出水芙蓉霜已签收', '顺丰已签收。首次使用建议先在下颌小范围试用，确认舒适再全脸；早晚薄涂即可',
   'pages/order/detail?orderNo=WS20261012MA0003', 'ORDER', 'mock_order_0003',
   now() - interval '28 days', now() - interval '28 days', NULL, now() - interval '27 days',
   '{"orderNo":"WS20261012MA0003","productName":"葛林若 出水芙蓉霜 50g","shipCompany":"顺丰速运","shipNo":"SF13600011001"}'::jsonb,
   now() - interval '28 days', now() - interval '28 days'),
  ('mock_rem_0003', 'mock_user_0001', 'LOGISTICS_SHIPPED',
   '润透保湿套组已发货', '顺丰速运 SF138800221199 已揽收，预计明天送达；记得先看 Lily 的用法叮嘱',
   'pages/order/detail?orderNo=WS20261109KF0001', 'ORDER', 'mock_order_0006',
   now() - interval '1 days', now() - interval '1 days', NULL, NULL,
   '{"orderNo":"WS20261109KF0001","productName":"圣迪妮尔 润透保湿套组","shipCompany":"顺丰速运","shipNo":"SF138800221199"}'::jsonb,
   now() - interval '1 days', now() - interval '1 days'),
  ('mock_rem_0004', 'mock_user_0001', 'ADVISOR_ACTION',
   'Lily 给您留了用法叮嘱', '第一周：芙蓉霜早晚薄涂，安瓶精华隔天晚上一次；用着舒服第二周再每天用。有任何刺痛泛红先停，拍给我看',
   'pages/service-feed/index', 'COPILOT_TASK', 'mock_task_0001',
   now() - interval '1 days', now() - interval '1 days', NULL, NULL,
   NULL, now() - interval '1 days', now() - interval '1 days')
ON CONFLICT (type, source_id) DO NOTHING;

-- ─── 资讯 Article（罗丽芬内容口径）──────────────────────────
INSERT INTO articles (id, title, summary, cover_image, content, category,
                      is_pinned, status, sort, published_at, view_count,
                      created_at, updated_at) VALUES
  ('mock_article_0001', '换季敏感期自救指南：先判断，再行动',
   '换季泛红、刺痒别急着囤修复产品。Lily 的方法论只有一句：先判断肤况，再决定行动，不确定就不动手。',
   'http://localhost:3010/mock/products/lf-p08.jpg',
   E'<h2>先判断：你的敏感是哪种？</h2><p>换季出现的泛红、紧绷、刺痒，多数是<strong>屏障暂时受损</strong>，不是「过敏体质」。判断标准很简单：</p><ul><li>温水洗脸后不涂任何东西，30 分钟内紧绷缓解 → 屏障受损，可自行修护</li><li>持续刺痛、渗液、大面积红肿 → <strong>请先就医</strong>，护肤品解决不了</li></ul><h2>再行动：做减法，不是做加法</h2><p>敏感期的核心是停掉一切刺激性步骤：</p><ul><li>停功效型精华（美白、刷酸类全部暂停）</li><li>只留三件：温和洁面、保湿霜、防晒（硬防晒优先）</li><li>新买的产品先在耳后试用 24 小时</li></ul><p>Lily 常说：<strong>允许皮肤自己恢复，比什么都快</strong>。通常 1-2 周屏障会自行修复；没好转，来找顾问聊，不确定的情况我们不推产品。</p><h2>什么时候需要警惕</h2><p>出现以下红旗信号，别在私域问，直接挂皮肤科：持续 72 小时以上的大面积红肿、水疱渗液、发热伴皮疹。<strong>安全永远排在变美前面。</strong></p>',
   '护肤方法', true, 'PUBLISHED', 0,
   now() - interval '1 day', 328,
   now() - interval '2 days', now() - interval '1 day'),
  ('mock_article_0002', '哺乳期护肤指南：哪些能继续，哪些先停',
   '哺乳期不是护肤禁区，但要有优先级：温和保湿继续，高活性功效先停，具体以产科医生意见为准。',
   'http://localhost:3010/mock/products/lf-p03.jpg',
   E'<h2>结论先行</h2><p>哺乳期护肤的核心是<strong>温和保湿＋严格防晒</strong>。基础保湿类（洁面、保湿霜、防晒）通常可以继续；高浓度酸类、视黄醇等高活性功效类建议先停。</p><h2>产品怎么选</h2><ul><li>配方温和的保湿打底：如芙修因芙蓉霜定位的日常保湿护理</li><li>避开：高浓度焕亮、刷酸类产品</li><li>任何时候拿不准 → 先问顾问，顾问也会建议您咨询产科医生</li></ul><h2>我们的一条原则</h2><p>涉及哺乳期使用安全，<strong>我们不替医生下结论</strong>。顾问能做的是把成分表、检测报告给到您，帮您和医生沟通，而不是替您判断。</p><blockquote>先判断，再行动；安全永远排在变美前面。</blockquote>',
   '安全边界', false, 'PUBLISHED', 10,
   now() - interval '3 days', 214,
   now() - interval '4 days', now() - interval '3 days'),
  ('mock_article_0003', '熬夜脸暗沉的正确打开方式：先补水，再谈提亮',
   '加班党的暗沉多数是屏障疲惫＋缺水，不是「需要猛药」。顺序反了，钱花了两头空。',
   'http://localhost:3010/mock/products/lf-p01.jpg',
   E'<h2>暗沉的本质</h2><p>熬夜后的「脸黄脸糙」，多数是<strong>缺水＋屏障疲惫</strong>让皮肤透光度下降，不是色素问题。这时候上猛药美白，刺激只会加倍。</p><h2>正确顺序</h2><ul><li><strong>第一步：补水修护。</strong>安瓶精华类打底，先把水润度拉回来</li><li><strong>第二步：防晒堵源头。</strong>防晒占提亮一半功劳，阴天也要</li><li><strong>第三步：稳定后再进阶。</strong>两周后粗糙改善，再谈提亮精华</li></ul><p>Lily 的原话：<strong>先让皮肤喝饱水，透亮是自己会长出来的。</strong></p>',
   '护肤方法', false, 'PUBLISHED', 20,
   now() - interval '6 days', 187,
   now() - interval '7 days', now() - interval '6 days'),
  ('mock_article_0004', '院线套组在家用：边界与节奏',
   '罗丽芬院线配方下了桌，不等于「随便用」。这篇讲清楚哪些情况必须停、节奏怎么排。',
   'http://localhost:3010/mock/products/lf-p05.jpg',
   E'<h2>先划边界</h2><p>院线配方是<strong>专业护理的居家延伸</strong>，深度和效果无法替代正规医美。破皮类项目请到正规医疗机构，这是底线。</p><h2>这些情况请先停</h2><ul><li>皮肤处于敏感期、泛红期——先修复屏障</li><li>有破损、晒伤未恢复的部位</li><li>医美术后恢复期（遵医嘱）</li><li>使用中出现持续刺痛——立即停用，别硬扛</li></ul><h2>安全使用的节奏</h2><ul><li>首次使用：耳后或下颌小范围试用 24 小时</li><li>安瓶精华隔天一次起步，皮肤适应后每天</li><li>出现不舒适先停，拍给顾问看</li></ul><p>Lily 的处理原则：<strong>拿不准的情况宁可不用</strong>。</p>',
   '安全边界', false, 'PUBLISHED', 30,
   now() - interval '10 days', 156,
   now() - interval '11 days', now() - interval '10 days'),
  ('mock_article_0005', 'Lily 的最小必要清单：基础三件就够了',
   '「家里已经一堆瓶瓶罐罐，还要买什么」——多数人的答案是：先别买。这篇是 Lily 给每位新会员都发的最小必要方案。',
   NULL,
   E'<h2>为什么是三件，不是三十件</h2><p>Lily 接待新会员的第一个动作不是推产品，是<strong>让 TA 把现有的瓶瓶罐罐停掉一半</strong>。皮肤需要的核心就三件事：清洁、保湿、防晒。</p><ul><li><strong>温和洁面</strong>：氨基酸表活体系，洗后不紧绷</li><li><strong>保湿霜</strong>：含神经酰胺或角鲨烷，把屏障养住</li><li><strong>防晒</strong>：SPF50+ 乳液质地，天天用（包括阴天）</li></ul><h2>三件用好了再谈进阶</h2><p>基础稳定 4 周以上，皮肤没有泛红刺痒，才根据具体诉求加功效品：熬夜暗沉找安瓶精华，紧致看芙蓉霜。<strong>顺序反了，基础没打牢就上功效，最后往往是敏感＋没效果，两头空。</strong></p><p>不确定自己属于什么肤况？给顾问发两张素颜照片（自然光、正面＋侧面），先判断再推荐——允许不成交，不允许乱来。</p>',
   '护肤方法', false, 'PUBLISHED', 40,
   now() - interval '15 days', 243,
   now() - interval '16 days', now() - interval '15 days'),
  ('mock_article_0006', '紧致赋弹眼霜选品笔记（草稿）',
   'DRAFT 状态样例：Lily 正在评估的眼周紧致护理，未发布，小程序端不可见。',
   NULL,
   E'<h2>选品评估中</h2><p>眼周紧致护理，正在对比供应商与配方稳定性。待确认：原料溯源、温和度实测、与现有产品线的搭配逻辑。确认前不上架、不种草。</p>',
   '选品笔记', false, 'DRAFT', 50,
   NULL, 0,
   now() - interval '2 days', now() - interval '2 days')
ON CONFLICT (id) DO NOTHING;

-- ─── yanyan 配登录密码（复用测试账号 bcrypt hash，password123；须在 users INSERT 后执行）──
UPDATE users SET "passwordHash" = (SELECT "passwordHash" FROM users WHERE username = 'user')
WHERE id = 'mock_user_0001' AND "passwordHash" = '';

-- ═══ 追加段：公域引进门（活码/订单导入）+ AI 内容创作分发（2026-11-13）═══

-- 清理本段涉及表的非 mock 历史残留（演示库纯罗丽芬口径）
DELETE FROM content_tasks WHERE id NOT LIKE 'mock_ct_%';
DELETE FROM external_orders WHERE id NOT LIKE 'mock_ext_%';
DELETE FROM live_codes WHERE id NOT LIKE 'mock_lc_%';

-- ─── 顾问 Lily 员工行（此前 UPDATE 目标行不存在，一直 0 行生效；upsert 兜底）───
INSERT INTO employees (id, name, title, bio, skills, wecom_userid, sort, "isActive",
                       accepting_new, created_at, updated_at) VALUES
  ('mock_emp_lily', 'Lily', '主理人 · 资深美肤顾问',
   '罗丽芬主理人 Lily，院线美肤顾问出身，擅长敏感肌修护与哺乳期温和方案，1v1 定制护肤节奏',
   '敏感肌修护,哺乳期方案,复购跟进', 'xiaoming_test', 1, true, true,
   now() - interval '300 days', now())
ON CONFLICT (wecom_userid) DO UPDATE SET
  name = EXCLUDED.name, title = EXCLUDED.title, bio = EXCLUDED.bio,
  skills = EXCLUDED.skills, updated_at = EXCLUDED.updated_at;

-- 王艳的复购任务挂到 Lily 名下（admin 任务列表显示归属）
UPDATE copilot_tasks SET assignee_id = 'mock_emp_lily', updated_at = now()
WHERE contact_id = 'mock_contact_0001';

-- ─── 欢迎福利策略（F8 × F13）：包裹卡新客礼 ──────────────────
-- 被活码绑定的策略不走引擎事件匹配（防双发），由欢迎语流程同步执行
INSERT INTO marketing_strategies (id, name, description, trigger_event_type, subject_type,
                                  decision_mode, action, coupon_template_id, status,
                                  created_at, updated_at) VALUES
  ('mock_strat_welcome_0001', '包裹卡新客礼 · 润透保湿套组体验', '包裹卡活码欢迎福利：新客扫码添加好友自动发券，随欢迎语附小程序卡片',
   'lifecycle.friend_added', 'CONTACT', 'RULE', 'SUGGEST_COUPON', 'mock_tpl_0002', 'ENABLED',
   now() - interval '60 days', now() - interval '60 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 活码（F8）：包裹卡渠道码 + 客服通用码 ───────────────────
-- 包裹卡码绑定欢迎福利策略：新客扫码添加 → 自动发券 + 欢迎语带卡片
INSERT INTO live_codes (id, name, state, contact_way_config_id, qr_url, scene, "memberUserids", "autoTags",
                        welcome_strategy_id, status, created_at, updated_at) VALUES
  ('mock_lc_0001', '包裹卡 · 抖音回流码', 'lf-package', 'mock_cwc_0001',
   'http://localhost:3010/mock/qr/lf-qr-package.png', 2,
   '["xiaoming_test"]'::jsonb, '[{"name":"抖音包裹卡"}]'::jsonb, 'mock_strat_welcome_0001', 'ACTIVE',
   now() - interval '60 days', now() - interval '60 days'),
  ('mock_lc_0002', '客服通用码', 'kf', 'mock_cwc_0002', NULL, 2,
   '["xiaoming_test"]'::jsonb, '[]'::jsonb, NULL, 'ACTIVE',
   now() - interval '90 days', now() - interval '90 days')
ON CONFLICT (state) DO NOTHING;

-- 王艳归因到包裹卡活码：utm_source 对齐活码 state + 补 LIVECODE 来源标签
UPDATE contacts SET utm_source = 'lf-package', updated_at = now()
WHERE id = 'mock_contact_0001';
UPDATE contacts
SET tags = (tags::jsonb || '[{"name":"抖音包裹卡","source":"LIVECODE","refId":"lf-package"}]'::jsonb),
    updated_at = now()
WHERE id = 'mock_contact_0001' AND NOT tags::text LIKE '%lf-package%';

-- ─── 公域订单（抖音导入，Excel 批次）────────────────────────
DELETE FROM external_orders WHERE id LIKE 'mock_ext_%';
-- 行1：王艳 30 天前的芙蓉霜首单（已核销 +498，旅程起点）
-- 行2：上周直播间复购面膜（PENDING，截图时现场核销 +228）
INSERT INTO external_orders (id, platform, external_order_no, parent_external_order_no, status,
                             buyer_nickname, sku_name, quantity, paid_amount_fen, ordered_at,
                             redeemed_by_user_id, redeemed_at, points_awarded, redeem_method,
                             import_batch_no, created_at, updated_at) VALUES
  ('mock_ext_0001', 'DOUYIN', '73123456780011', '7312345678001', 'REDEEMED',
   '王艳（抖音）', '葛林若 出水芙蓉霜 50g', 1, 49800, now() - interval '31 days',
   'mock_user_0001', now() - interval '30 days', 498, 'ORDER_NO', 'IMP-20261012',
   now() - interval '31 days', now() - interval '30 days'),
  ('mock_ext_0002', 'DOUYIN', '73124456780111', '7312445678012', 'PENDING',
   '王艳（抖音）', '黛昂丝 焕颜安瓶面膜 5 片装', 1, 22800, now() - interval '5 days',
   NULL, NULL, 0, NULL, 'IMP-20261108',
   now() - interval '5 days', now() - interval '5 days')
ON CONFLICT (platform, external_order_no) DO NOTHING;

-- ─── 内容任务（F10）：AI 基于客群画像创作 ────────────────────
-- 任务1 READY：哺乳期护肤指南文案（对应小程序文章 mock_article_0002 的选题源头）
INSERT INTO content_tasks (id, title, channel, "contentType", status, brief,
                           output, compliance, assignee_id,
                           created_at, updated_at) VALUES
  ('mock_ct_0001', '哺乳期护肤指南 · 小红书文案', 'XIAOHONGSHU', 'COPY', 'READY',
   '面向哺乳期敏感肌宝妈人群：温和保湿为主、哪些先停、以产科医生意见为准。结合知识库《特殊人群与特殊阶段》与《哺乳期温和方案》，口吻专业不吓人，不做医疗承诺。',
   '{"variants":["哺乳期护肤不踩坑：这三样继续用，那两类先停","宝宝六个月了，我的护肤清单只留了这几样","哺乳期也能好好护肤：一张清单讲清能用的和要停的"],"hashtags":["哺乳期护肤","敏感肌","宝妈日常","温和护肤","孕期产后"],"aiGenerated":true,"disclaimer":"内容由人工智能（AI）生成，仅供参考"}'::jsonb,
   '{"ok":true,"words":[],"checkedAt":"2026-11-12T10:00:00.000Z"}'::jsonb,
   'mock_emp_lily',
   now() - interval '2 days', now() - interval '1 days')
ON CONFLICT (id) DO NOTHING;

-- 任务2 EXPORTED：敏感肌换季维稳卡片组（已派发 → 侧边栏物料页）
INSERT INTO content_tasks (id, title, channel, "contentType", status, brief,
                           output, compliance, assignee_id,
                           created_at, updated_at) VALUES
  ('mock_ct_0002', '敏感肌换季维稳攻略 · 卡片组', 'XIAOHONGSHU', 'CAROUSEL', 'EXPORTED',
   '换季敏感肌自救三步法：精简护肤、屏障修护、防晒不停。面向敏感肌人群，封面用泛红对比钩子。',
   '{"pages":[{"prototype":"cover","fields":{"title":"换季脸又开始闹脾气？","sub":"敏感肌自救三步法","tag":"8 年敏感肌亲测"}},{"prototype":"list","fields":{"title":"维稳三步","items":["停掉功效型，只留温和清洁","神经酰胺保湿霜睡前厚涂","物理防晒优先，帽子打伞"]},"note":"第 2 步 90% 的人做错"},{"prototype":"vs","fields":{"label":"做减法 ≠ 什么都不用","left":"❌ 面膜美白精华一起上","right":"✅ 清洁+保湿+防晒三件"}},{"prototype":"lab","fields":{"title":"两周后脸会自己告诉你","sub":"评论区蹲你们的换季难题","cta":"收好这份清单"}}],"titleOptions":["换季敏感肌自救指南｜第 2 步 90% 的人做错了","秋风一起脸就刺痛？这份维稳清单快收好","敏感肌换季烂脸？三步维稳亲测有效"],"body":"姐妹们，一到换季脸就开始闹脾气：泛红、刺痛、爆皮全来了。作为 8 年敏感肌，我的维稳三步法分享给你们：精简护肤、屏障修护、防晒不停。坚持两周，脸真的会回来。","hashtags":["敏感肌","换季护肤","屏障修护","护肤攻略","干皮救星"],"publishNotes":"发布时间建议工作日 12:00 或 21:00；封面用第 1 张（泛红对比图点击率最高）。","aiGenerated":true,"disclaimer":"内容由人工智能（AI）生成，仅供参考"}'::jsonb,
   '{"ok":true,"words":[],"checkedAt":"2026-11-11T09:00:00.000Z"}'::jsonb,
   'mock_emp_lily',
   now() - interval '6 days', now() - interval '2 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 口径兜底：积分汇率 1 元=1 分（与手册/流水口径一致；REDEEM 与订单同 KEY）───
UPDATE system_settings SET value = '1' WHERE key = 'POINTS_EARN_RATE_PER_YUAN';
-- 王艳（yanyan）的专属顾问绑定 Lily（顾问卡叙事一致）
UPDATE advisor_assignments SET employee_id = 'mock_emp_lily', updated_at = now()
WHERE subject_id = 'mock_user_0001';
