-- ============================================================
-- seed-kf.sql — 微信客服链路 mock 数据（Contact / Session / Message）
--
-- 人设：皮肤精老刘（抖音 124 万粉护肤博主 IP）私域客服。
-- 4 位访客覆盖完整销售链路：转化成交 / 晒后修护逼单 / 送礼比价 / 新人咨询。
-- 话术遵循老刘方法论：先判断后推荐、最小必要、允许不成交、红旗就医。
-- 幂等：固定主键 + ON CONFLICT DO NOTHING，可重复执行。
-- 依赖：无（被 seed-mall.sql 的订单引用 contacts/sessions，需先执行本文件）。
-- 执行：docker exec -i postgres psql -U xinnix -d meiliclub -v ON_ERROR_STOP=1 \
--        < infra/database/prisma/seed-kf.sql
-- ============================================================

-- ─── 清理旧 mock（先删子表；copilot_tasks 同时引用 contacts/orders，先删）───
DELETE FROM copilot_tasks WHERE contact_id LIKE 'mock_%';
DELETE FROM conversation_messages WHERE kf_msg_id LIKE 'mock-kfmsg-%';
DELETE FROM conversation_sessions WHERE id LIKE 'mock_session_%';
DELETE FROM contacts WHERE id LIKE 'mock_%';

-- ─── 访客 Contact（4 位，含语义标签）────────────────────────
INSERT INTO contacts (id, open_id, nickname, phone, status, intent_level,
                      utm_source, utm_medium, utm_campaign, tags,
                      first_active_at, last_active_at, converted_at, paid_amount_fen,
                      created_at, updated_at) VALUES
  ('mock_contact_0001', 'woMockExternal001', '王女士', '13900000001', 'CONVERTED', 'CLOSING',
   'kf', 'wechat-kf', 'laoliu-zhuanca',
   '[{"name":"干性肤质","source":"MANUAL"},{"name":"抗初老","source":"MANUAL"},{"name":"老刘专场","source":"CHANNEL"},{"name":"白钻水光会员","source":"BEHAVIOR"}]'::jsonb,
   now() - interval '6 days', now() - interval '2 days', now() - interval '2 days', 156800,
   now() - interval '6 days', now() - interval '2 days'),
  ('mock_contact_0002', 'woMockExternal002', '刘先生', '13900000002', 'ACTIVE', 'HIGH',
   'kf', 'wechat-kf', 'laoliu-zhuanca',
   '[{"name":"敏感肌","source":"MANUAL"},{"name":"晒后修护","source":"BEHAVIOR"},{"name":"高意向","source":"MANUAL"}]'::jsonb,
   now() - interval '30 hours', now() - interval '1 hours', NULL, NULL,
   now() - interval '30 hours', now() - interval '1 hours'),
  ('mock_contact_0003', 'woMockExternal003', '孙女士', '13900000003', 'ACTIVE', 'MEDIUM',
   'kf', 'wechat-kf', 'laoliu-video',
   '[{"name":"熟龄肌","source":"MANUAL"},{"name":"提亮诉求","source":"MANUAL"},{"name":"价格敏感","source":"BEHAVIOR"}]'::jsonb,
   now() - interval '5 hours', now() - interval '30 minutes', NULL, NULL,
   now() - interval '5 hours', now() - interval '30 minutes'),
  ('mock_contact_0004', 'woMockExternal004', '周先生', '13900000004', 'ACTIVE', 'LOW',
   'kf', 'wechat-kf', 'laoliu-video',
   '[{"name":"男士护肤","source":"MANUAL"},{"name":"油性肤质","source":"MANUAL"},{"name":"新客","source":"CHANNEL"}]'::jsonb,
   now() - interval '2 hours', now() - interval '2 hours', NULL, NULL,
   now() - interval '2 hours', now() - interval '2 hours')
ON CONFLICT (id) DO NOTHING;

-- OneID 打通在 seed-mall.sql 尾部执行（用户先建好才能挂外键）

-- ─── 会话 Session（session_key 唯一，幂等键）────────────────
INSERT INTO conversation_sessions (id, contact_id, session_key, state, intent_level,
                                   turn_count, last_active_at, open_kf_id,
                                   created_at, updated_at) VALUES
  ('mock_session_0001', 'mock_contact_0001', 'wkMockKF001:woMockExternal001', 'CONVERTED', 'CLOSING',
   10, now() - interval '2 days', 'wkMockKF001',
   now() - interval '3 days', now() - interval '2 days'),
  ('mock_session_0002', 'mock_contact_0002', 'wkMockKF001:woMockExternal002', 'CLOSING', 'CLOSING',
   7, now() - interval '1 hours', 'wkMockKF001',
   now() - interval '30 hours', now() - interval '1 hours'),
  ('mock_session_0003', 'mock_contact_0003', 'wkMockKF001:woMockExternal003', 'PRODUCT_MATCH', 'MEDIUM',
   6, now() - interval '30 minutes', 'wkMockKF001',
   now() - interval '5 hours', now() - interval '30 minutes'),
  ('mock_session_0004', 'mock_contact_0004', 'wkMockKF001:woMockExternal004', 'NEEDS_DISCOVERY', 'LOW',
   4, now() - interval '2 hours', 'wkMockKF001',
   now() - interval '2 hours', now() - interval '2 hours')
ON CONFLICT (session_key) DO NOTHING;

-- ─── 会话消息（kf_msg_id 唯一，幂等键）──────────────────────
-- 场景 1：王女士完整转化链路（功效疑虑 → 安全边界科普 → 逼单卡片 → 成交 + 售后）
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence, send_payment_card,
                                   recommended_product_id, external_user_id, kf_msg_id,
                                   open_kf_id, origin, send_time, created_at) VALUES
  ('mock-kfmsg-0101', 'mock_session_0001', 'user', 'TEXT', '你好，刷到老刘直播间的白钻水光套盒，真有那么神吗？我 38 了，干皮，能在家自己做吗', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0101', 'wkMockKF001', 'CUSTOMER', now() - interval '3 days', now() - interval '3 days'),
  ('mock-kfmsg-0102', 'mock_session_0001', 'assistant', 'TEXT', '您好～这套是居家微晶导入方案，主打提升水润度和光泽感，定位是"居家护理增强项"，不是医美替代品。干皮、想改善暗沉粗糙的话是适合的；但皮肤敏感期、有破损、或者刚做完医美时不能用哦。', 'MEDIUM', 0.86, false, NULL, 'woMockExternal001', 'mock-kfmsg-0102', 'wkMockKF001', 'SYSTEM', now() - interval '3 days' + interval '20 seconds', now() - interval '3 days' + interval '20 seconds'),
  ('mock-kfmsg-0103', 'mock_session_0001', 'user', 'TEXT', '会不会烂脸啊，我看评论有人说用了刺痛', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0103', 'wkMockKF001', 'CUSTOMER', now() - interval '3 days' + interval '5 minutes', now() - interval '3 days' + interval '5 minutes'),
  ('mock-kfmsg-0104', 'mock_session_0001', 'assistant', 'TEXT', '这个问题问得很对～正确姿势是：第一次先在耳后或下颌小范围试用 24 小时；导入前确认皮肤没有破损；做完当天精简护肤，只留保湿霜和防晒。如果出现持续刺痛泛红，立即停用冷敷观察；出现水疱、肿胀要马上去医院。按这个流程走是安全的，老刘自己也在用。', 'HIGH', 0.9, false, NULL, 'woMockExternal001', 'mock-kfmsg-0104', 'wkMockKF001', 'SYSTEM', now() - interval '3 days' + interval '5 minutes' + interval '25 seconds', now() - interval '3 days' + interval '5 minutes' + interval '25 seconds'),
  ('mock-kfmsg-0105', 'mock_session_0001', 'user', 'TEXT', '多少钱？能用几次？', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0105', 'wkMockKF001', 'CUSTOMER', now() - interval '3 days' + interval '12 minutes', now() - interval '3 days' + interval '12 minutes'),
  ('mock-kfmsg-0106', 'mock_session_0001', 'assistant', 'TEXT', '套盒是 8 次装，专场价 ¥1280，折下来一次一百多，比去机构划算不少。今天通过客服下单还送 LUOLIH-FEN 冰锤，敏感期可以冰敷舒缓，只有客服渠道有～', 'MEDIUM', 0.88, false, NULL, 'woMockExternal001', 'mock-kfmsg-0106', 'wkMockKF001', 'SYSTEM', now() - interval '3 days' + interval '12 minutes' + interval '22 seconds', now() - interval '3 days' + interval '12 minutes' + interval '22 seconds'),
  ('mock-kfmsg-0107', 'mock_session_0001', 'user', 'TEXT', '行吧，比专柜便宜，给我建个单', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0107', 'wkMockKF001', 'CUSTOMER', now() - interval '2 days' + interval '1 minutes', now() - interval '2 days' + interval '1 minutes'),
  ('mock-kfmsg-0108', 'mock_session_0001', 'assistant', 'MINIPROGRAM', '已为您创建订单，点击下方卡片即可完成支付', 'CLOSING', 0.95, true, 'mock_prod_0004', 'woMockExternal001', 'mock-kfmsg-0108', 'wkMockKF001', 'SYSTEM', now() - interval '2 days' + interval '1 minutes' + interval '18 seconds', now() - interval '2 days' + interval '1 minutes' + interval '18 seconds'),
  ('mock-kfmsg-0109', 'mock_session_0001', 'assistant', 'SYSTEM_NOTE', '顾客已支付订单 WS20260925KF0001，会话转化', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0109', 'wkMockKF001', 'SYSTEM', now() - interval '2 days', now() - interval '2 days'),
  ('mock-kfmsg-0110', 'mock_session_0001', 'user', 'TEXT', '收到了！第一次什么时候做合适', NULL, NULL, false, NULL, 'woMockExternal001', 'mock-kfmsg-0110', 'wkMockKF001', 'CUSTOMER', now() - interval '2 days' + interval '30 minutes', now() - interval '2 days' + interval '30 minutes'),
  ('mock-kfmsg-0111', 'mock_session_0001', 'assistant', 'TEXT', '建议安排在晚上：先耳后试用没问题，再全脸操作，做完当天不要叠任何功效产品，第二天正常防晒。两次操作间隔一周以上。做完有任何刺痛泛红，随时来找我～', 'MEDIUM', 0.87, false, NULL, 'woMockExternal001', 'mock-kfmsg-0111', 'wkMockKF001', 'SYSTEM', now() - interval '2 days' + interval '31 minutes', now() - interval '2 days' + interval '31 minutes')
ON CONFLICT (kf_msg_id) DO NOTHING;

-- 场景 2：刘先生晒后修护（安全分流 → 备货 → 逼单卡片待支付 CLOSING）
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence, send_payment_card,
                                   recommended_product_id, external_user_id, kf_msg_id,
                                   open_kf_id, origin, send_time, created_at) VALUES
  ('mock-kfmsg-0201', 'mock_session_0002', 'user', 'TEXT', '周末去海边浪了一圈，脸又红又刺痛，还能用你们那个山椒素精华吗', NULL, NULL, false, NULL, 'woMockExternal002', 'mock-kfmsg-0201', 'wkMockKF001', 'CUSTOMER', now() - interval '30 hours', now() - interval '30 hours'),
  ('mock-kfmsg-0202', 'mock_session_0002', 'assistant', 'TEXT', '先别急着上功效产品哦～您现在是晒后不稳定期，这 48 小时只做三件事：温水洁面、足量保湿霜、硬防晒（帽子口罩物理遮挡）。刺痛泛红一般 2-3 天会缓解；如果出现水疱、肿胀、渗出，要及时去医院，别硬扛。', 'MEDIUM', 0.85, false, NULL, 'woMockExternal002', 'mock-kfmsg-0202', 'wkMockKF001', 'SYSTEM', now() - interval '30 hours' + interval '20 seconds', now() - interval '30 hours' + interval '20 seconds'),
  ('mock-kfmsg-0203', 'mock_session_0002', 'user', 'TEXT', '那大概什么时候能开始用精华', NULL, NULL, false, NULL, 'woMockExternal002', 'mock-kfmsg-0203', 'wkMockKF001', 'CUSTOMER', now() - interval '3 hours', now() - interval '3 hours'),
  ('mock-kfmsg-0204', 'mock_session_0002', 'assistant', 'TEXT', '等刺痛完全消失、没有成片泛红再开始。到那时山椒素精华是对的——它是华西医院专利转化的修护成分，专门针对光损伤；但提醒一句：它不是防晒剂，替代不了防晒，白天该涂还得涂。', 'HIGH', 0.9, false, NULL, 'woMockExternal002', 'mock-kfmsg-0204', 'wkMockKF001', 'SYSTEM', now() - interval '3 hours' + interval '22 seconds', now() - interval '3 hours' + interval '22 seconds'),
  ('mock-kfmsg-0205', 'mock_session_0002', 'user', 'TEXT', '行，那先把修护的备上，现在有活动吗', NULL, NULL, false, NULL, 'woMockExternal002', 'mock-kfmsg-0205', 'wkMockKF001', 'CUSTOMER', now() - interval '80 minutes', now() - interval '80 minutes'),
  ('mock-kfmsg-0206', 'mock_session_0002', 'assistant', 'TEXT', '正好赶上专场：山椒素全家福（舒安精华＋氨甲环酸精华＋修护乳），先舒缓后匀净，套组比单买省 126。等您皮肤稳定了刚好用得上。给您建个单？', 'HIGH', 0.92, false, NULL, 'woMockExternal002', 'mock-kfmsg-0206', 'wkMockKF001', 'SYSTEM', now() - interval '75 minutes' + interval '18 seconds', now() - interval '75 minutes' + interval '18 seconds'),
  ('mock-kfmsg-0207', 'mock_session_0002', 'assistant', 'MINIPROGRAM', '订单已创建，点击卡片 2 小时内完成支付即可，过期单会自动取消', 'CLOSING', 0.94, true, 'mock_prod_0003', 'woMockExternal002', 'mock-kfmsg-0207', 'wkMockKF001', 'SYSTEM', now() - interval '1 hours' + interval '15 seconds', now() - interval '1 hours' + interval '15 seconds')
ON CONFLICT (kf_msg_id) DO NOTHING;

-- 场景 3：孙女士送礼咨询（黄褐斑安全口径 → 比价异议 → PRODUCT_MATCH 观望中）
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence, send_payment_card,
                                   recommended_product_id, external_user_id, kf_msg_id,
                                   open_kf_id, origin, send_time, created_at) VALUES
  ('mock-kfmsg-0301', 'mock_session_0003', 'user', 'TEXT', '想给我和我妈一人买瓶精华，我妈 50 多，脸上有黄褐斑，氨甲环酸有用吗', NULL, NULL, false, NULL, 'woMockExternal003', 'mock-kfmsg-0301', 'wkMockKF001', 'CUSTOMER', now() - interval '5 hours', now() - interval '5 hours'),
  ('mock-kfmsg-0302', 'mock_session_0003', 'assistant', 'TEXT', '先说重要的：黄褐斑受激素和紫外线影响比较大，属于皮肤科管理的问题，护肤品只能辅助改善，不能根治，反复发作的话建议先带妈妈线下面诊。如果主要是肤色不均、暗沉，氨甲环酸精华可以帮助匀净提亮，白天一定要配防晒。', 'MEDIUM', 0.87, false, NULL, 'woMockExternal003', 'mock-kfmsg-0302', 'wkMockKF001', 'SYSTEM', now() - interval '5 hours' + interval '25 seconds', now() - interval '5 hours' + interval '25 seconds'),
  ('mock-kfmsg-0303', 'mock_session_0003', 'user', 'TEXT', '我们俩都偏干。别家氨甲环酸卖 258，你们 288 有点贵了', NULL, NULL, false, NULL, 'woMockExternal003', 'mock-kfmsg-0303', 'wkMockKF001', 'CUSTOMER', now() - interval '2 hours', now() - interval '2 hours'),
  ('mock-kfmsg-0304', 'mock_session_0003', 'assistant', 'TEXT', '理解～价格差异主要在浓度、配方体系和渠道：我们是官方授权正品链路（假一赔十），5% 氨甲环酸配方（以批次备案为准），专场期间还有赠品和双倍积分，长期用成本反而低。建议您先自己用一瓶建立信心，妈妈的那瓶等她面诊后再决定，不着急。', 'HIGH', 0.89, false, 'mock_prod_0002', 'woMockExternal003', 'mock-kfmsg-0304', 'wkMockKF001', 'SYSTEM', now() - interval '2 hours' + interval '24 seconds', now() - interval '2 hours' + interval '24 seconds'),
  ('mock-kfmsg-0305', 'mock_session_0003', 'user', 'TEXT', '也对，不着急。先来一瓶试试，怎么买', NULL, NULL, false, NULL, 'woMockExternal003', 'mock-kfmsg-0305', 'wkMockKF001', 'CUSTOMER', now() - interval '30 minutes', now() - interval '30 minutes'),
  ('mock-kfmsg-0306', 'mock_session_0003', 'assistant', 'TEXT', '我在小程序商城给您发个商品卡片，点进去直接下单，今晚专场开始前下单都送旅行洗漱包～用的时候有任何不舒服随时来找我。', 'MEDIUM', 0.88, false, 'mock_prod_0002', 'woMockExternal003', 'mock-kfmsg-0306', 'wkMockKF001', 'SYSTEM', now() - interval '30 minutes' + interval '20 seconds', now() - interval '30 minutes' + interval '20 seconds')
ON CONFLICT (kf_msg_id) DO NOTHING;

-- 场景 4：周先生新人咨询（油皮新人 → 最小必要方案，NEEDS_DISCOVERY）
INSERT INTO conversation_messages (id, session_id, role, type, content,
                                   ai_intent_level, ai_confidence, send_payment_card,
                                   recommended_product_id, external_user_id, kf_msg_id,
                                   open_kf_id, origin, send_time, created_at) VALUES
  ('mock-kfmsg-0401', 'mock_session_0004', 'user', 'TEXT', '我 26 男的 油皮 毛孔粗 需要买点啥', NULL, NULL, false, NULL, 'woMockExternal004', 'mock-kfmsg-0401', 'wkMockKF001', 'CUSTOMER', now() - interval '2 hours', now() - interval '2 hours'),
  ('mock-kfmsg-0402', 'mock_session_0004', 'assistant', 'TEXT', '26 岁油皮先别急着上猛药～建议基础三件套打牢：温和洁面＋清爽保湿＋防晒，毛孔问题防晒占一半功劳。等皮肤稳定 2-4 周，再考虑加一个针对性精华，一次只加一样。', 'LOW', 0.75, false, NULL, 'woMockExternal004', 'mock-kfmsg-0402', 'wkMockKF001', 'SYSTEM', now() - interval '2 hours' + interval '18 seconds', now() - interval '2 hours' + interval '18 seconds'),
  ('mock-kfmsg-0403', 'mock_session_0004', 'user', 'TEXT', '就洗面奶保湿防晒？不用买水吗', NULL, NULL, false, NULL, 'woMockExternal004', 'mock-kfmsg-0403', 'wkMockKF001', 'CUSTOMER', now() - interval '2 hours' + interval '10 minutes', now() - interval '2 hours' + interval '10 minutes'),
  ('mock-kfmsg-0404', 'mock_session_0004', 'assistant', 'TEXT', '健康皮肤不需要额外化妆水步骤～按皮肤任务选产品，不按"水乳霜"凑全套。您先把基础三样用对，两周后来跟我说说变化，我再帮您看要不要加东西。现在商城有新人 100 积分，下单还计积分。', 'MEDIUM', 0.8, false, NULL, 'woMockExternal004', 'mock-kfmsg-0404', 'wkMockKF001', 'SYSTEM', now() - interval '2 hours' + interval '10 minutes' + interval '20 seconds', now() - interval '2 hours' + interval '10 minutes' + interval '20 seconds')
ON CONFLICT (kf_msg_id) DO NOTHING;
