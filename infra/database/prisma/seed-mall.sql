-- ============================================================
-- seed-mall.sql — 商城业务 mock 数据
--   （Product / Gift / User / Address / MembershipLevel / CouponTemplate / Order / PointsLedger）
--
-- 人设：皮肤精老刘严选商城（护肤品类）。
--   产品组合对齐老刘带货台账：碧绽美山椒素/氨甲环酸、伊肤泉白钻水光、丽驻兰 PDRN、
--   韩国院线焕肤套盒、麦角硫因（选品中 DRAFT）+ 基础三件套（老刘方法论底座）。
--   礼品对齐积分礼品赞助表：冰锤/洗漱包/小冰箱/注氧仪/红光刮痧板。
-- 幂等：固定主键 + ON CONFLICT，可重复执行。
-- 依赖：contacts/sessions 由 seed-kf.sql 创建，需先执行。
-- 执行：docker exec -i postgres psql -U xinnix -d meiliclub -v ON_ERROR_STOP=1 \
--        < infra/database/prisma/seed-mall.sql
-- ============================================================

-- ─── 清理旧 mock（子表在前；products 被 coupon_templates 真实行引用，改用 upsert）───
DELETE FROM points_ledgers WHERE user_id LIKE 'mock_user_%';
DELETE FROM copilot_tasks WHERE contact_id LIKE 'mock_%';
DELETE FROM orders WHERE id LIKE 'mock_%';
DELETE FROM addresses WHERE id LIKE 'mock_%';
DELETE FROM users WHERE openid LIKE 'woMockWxUser%';
DELETE FROM gifts WHERE id LIKE 'mock_gift_%';
DELETE FROM membership_levels WHERE id LIKE 'mock_level_%';
DELETE FROM coupon_templates WHERE id LIKE 'mock_tpl_%';

-- ─── 商品 Product（10 ACTIVE + 1 DRAFT，覆盖商城首页与详情）───
INSERT INTO products (id, name, slug, description, short_description, cover_image,
                      category, price_fen, original_price_fen, billing_cycle, features,
                      status, sort, created_at, updated_at) VALUES
  ('mock_prod_0008', '氨基酸温和洁面蜜 100g', 'amino-gentle-cleanser',
   E'弱酸性氨基酸表活体系，绵密蜜状质地，洗后不紧绷。\n敏感肌可用，全家适用；早晚各一次，温水起泡。',
   '弱酸亲肤 敏感肌可用 不紧绷',
   'mock/products/p08.jpg', '基础护理', 7900, 8900, 'ONE_TIME',
   '["氨基酸表活","pH5.5 弱酸","敏感肌可用"]'::jsonb, 'ACTIVE', 1,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0009', '神经酰胺屏障修护霜 50g', 'ceramide-repair-cream',
   E'三重神经酰胺＋角鲨烷，足量保湿不粘腻。\n换季泛红、刷酸后、医美恢复期的基础打底首选。',
   '三重神经酰胺 足量保湿 基础打底',
   'mock/products/p09.jpg', '基础护理', 13900, 15900, 'ONE_TIME',
   '["三重神经酰胺","角鲨烷","医美恢复期可用"]'::jsonb, 'ACTIVE', 2,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0010', '轻透防晒乳 SPF50+ PA++++ 50g', 'sheer-sunscreen-spf50',
   E'全波段防护，养肤级温和配方，乳液质地不搓泥不假白。\n老刘反复强调：毛孔和斑点问题，防晒占一半功劳。',
   'SPF50+ PA++++ 不搓泥 养肤级',
   'mock/products/p10.jpg', '基础护理', 11900, 13900, 'ONE_TIME',
   '["SPF50+ PA++++","全波段防护","乳液质地"]'::jsonb, 'ACTIVE', 3,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0001', '碧绽美 山椒素舒安精华液 30ml', 'bzame-sanshool-ampoule',
   E'核心成分山椒素，源自四川大学华西医院专利转化成果（修复皮肤光损伤的外用制剂用途专利）。\n定位晒后与光损伤系统修护：舒缓泛红、改善干燥粗糙。\n注意：山椒素不是防晒剂，不能替代 SPF/PA 防晒。',
   '华西专利山椒素 晒后修护 30ml',
   'mock/products/p01.jpg', '晒后修护', 30800, 33800, 'ONE_TIME',
   '["华西专利成分","晒后舒缓修护","温和不刺激"]'::jsonb, 'ACTIVE', 10,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0002', '碧绽美 氨甲环酸精华液 清爽型 30ml', 'bzame-tranexamic-ampoule',
   E'5% 氨甲环酸（以批次备案为准），面向晒后色沉、肤色不均、暗黄的匀净提亮诉求。\n晚上洁面后使用，白天必须严格配合防晒。\n黄褐斑等色斑问题请先线下面诊，护肤品仅辅助改善。',
   '5% 氨甲环酸 匀净提亮 清爽型',
   'mock/products/p02.jpg', '美白提亮', 28800, 30800, 'ONE_TIME',
   '["5% 氨甲环酸","匀净提亮","清爽不粘腻"]'::jsonb, 'ACTIVE', 20,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0003', '碧绽美 山椒素全家福套组', 'bzame-family-set',
   E'山椒素舒安精华 30ml ＋ 氨甲环酸精华 30ml ＋ 山椒素修护乳 80g。\n先舒缓修护、后匀净提亮，晒后与换季全家可用。套组比单买省 126 元。',
   '精华×2 + 修护乳 比单买省 126',
   'mock/products/p03.jpg', '晒后修护', 59800, 72400, 'ONE_TIME',
   '["舒安精华 30ml","氨甲环酸精华 30ml","修护乳 80g"]'::jsonb, 'ACTIVE', 30,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0004', '伊肤泉·伊美之光 白钻水光套盒 2.0', 'yifumean-white-diamond-box',
   E'居家微晶/水光导入套盒，8 次装，居家皮肤管理增强项。\n首次使用建议耳后小范围试用 24 小时；敏感期、破损、术后不可用；两次操作间隔一周以上。\n专场价折合一次约一百多，下单赠 LUOLIH-FEN 冰锤。',
   '居家微晶导入 8 次装 赠冰锤',
   'mock/products/p04.jpg', '水光嫩肤', 128000, 168000, 'ONE_TIME',
   '["居家微晶导入","8 次装","莹润透亮"]'::jsonb, 'ACTIVE', 40,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0005', '丽驻兰 PDRN 居家紧致套组', 'rejuran-pdrn-home-set',
   E'REJURAN 丽驻兰（韩国 PharmaResearch），居家专业线：PDRN/c-PDRN 修护体系。\n定位专业护理后的日常维稳与紧致抗老辅助。破皮项目请到正规医疗机构。',
   'PDRN 修护 紧致抗老 居家专业线',
   'mock/products/p05.jpg', '居家专业线', 89900, 108000, 'ONE_TIME',
   '["PDRN/c-PDRN","紧致抗老","韩国院线品牌"]'::jsonb, 'ACTIVE', 50,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0006', '韩国院线居家焕肤套盒', 'korean-home-glow-box',
   E'"没有恢复期的小韩操作"同款思路：居家焕肤方案，主打毛孔细腻与紧致。\n含焕肤精华＋修护面膜；两次使用间隔大于一周，敏感期停用。',
   '无恢复期焕肤 毛孔紧致',
   'mock/products/p06.jpg', '居家专业线', 39900, 45900, 'ONE_TIME',
   '["焕肤精华","修护面膜","无恢复期"]'::jsonb, 'ACTIVE', 60,
   now() - interval '40 days', now() - interval '5 days'),
  ('mock_prod_0007', '麦角硫因抗氧化精华 30ml（选品中）', 'ergothioneine-antioxidant',
   'DRAFT 状态样例：老刘正在选品评估的第五代抗氧化成分，未上架、商城列表不可见。',
   '选品评估中 暂未上架',
   'mock/products/p07.jpg', '抗氧化', 42900, NULL, 'ONE_TIME',
   '["第五代抗氧化","选品评估中"]'::jsonb, 'DRAFT', 99,
   now() - interval '40 days', now() - interval '40 days')
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name, slug = EXCLUDED.slug, description = EXCLUDED.description,
  short_description = EXCLUDED.short_description, cover_image = EXCLUDED.cover_image,
  category = EXCLUDED.category, price_fen = EXCLUDED.price_fen,
  original_price_fen = EXCLUDED.original_price_fen, features = EXCLUDED.features,
  status = EXCLUDED.status, sort = EXCLUDED.sort, updated_at = EXCLUDED.updated_at,
  deleted_at = NULL;

-- ─── 测肤居家搭配标签（定制方案 §7.3：Product.beautyMeta.concerns，规则式推荐按主诉匹配）───
UPDATE products SET beauty_meta = '{"concerns":["缺水干燥","泛红敏感"]}'::jsonb WHERE slug = 'ceramide-repair-cream';
UPDATE products SET beauty_meta = '{"concerns":["缺水干燥"]}'::jsonb WHERE slug = 'amino-gentle-cleanser';
UPDATE products SET beauty_meta = '{"concerns":["泛红敏感","缺水干燥"]}'::jsonb WHERE slug = 'bzame-sanshool-ampoule';
UPDATE products SET beauty_meta = '{"concerns":["肤色暗沉"]}'::jsonb WHERE slug = 'bzame-tranexamic-ampoule';
UPDATE products SET beauty_meta = '{"concerns":["细纹"]}'::jsonb WHERE slug = 'rejuran-pdrn-home-set';

-- ─── 积分礼品 Gift（赞助表 5 件实拍图 + 草稿/下架样例各 1）────
INSERT INTO gifts (id, name, description, cover_image, category,
                   points_price, stock, status, sort, created_at, updated_at) VALUES
  ('mock_gift_0001', 'LUOLIH-FEN 冰锤', '护肤伴侣：敏感期冰敷舒缓、晨间消肿退红；金属冰珠材质，导入前降温更温和。专场下单赠品同款。',
   'mock/gifts/gift-1.jpg', '护肤工具', 199, 199, 'ACTIVE', 1,
   now() - interval '30 days', now() - interval '1 days'),
  ('mock_gift_0002', '旅行洗漱包', '护肤品收纳 / 旅行护肤包，大开口好取放，防水内衬。',
   'mock/gifts/gift-2.jpg', '出行好物', 149, 200, 'ACTIVE', 2,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_gift_0003', '迷你护肤小冰箱 4L', '护肤品冷藏仓：精华、面膜冰镇保存，活性更稳定，上脸更舒服。带镜面门与半导体静音制冷。',
   'mock/gifts/gift-3.jpg', '护肤工具', 999, 50, 'ACTIVE', 3,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_gift_0004', '红蓝光注氧美容仪', '红蓝光＋注氧导入，有助精华高效吸收；居家美容仪入门首选。',
   'mock/gifts/gift-4.jpg', '美容仪器', 1299, 50, 'ACTIVE', 4,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_gift_0005', '红光刮痧板', '面部按摩美容：红光温感＋微电流刺激，晨间消肿、提拉轮廓。',
   'mock/gifts/gift-5.jpg', '美容仪器', 999, 50, 'ACTIVE', 5,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_gift_0006', '老刘联名化妆镜', 'LED 自然光化妆镜，老刘联名周边；筹备中，暂不可兑换。',
   'mock/products/g06.jpg', '美妆工具', 699, 0, 'DRAFT', 90,
   now() - interval '10 days', now() - interval '10 days'),
  ('mock_gift_0007', '旅行分装瓶三件套', '按压分装、登机友好；已下架（保留历史兑换记录可见）。',
   'mock/products/g07.jpg', '出行好物', 199, 0, 'OFFLINE', 91,
   now() - interval '60 days', now() - interval '15 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 小程序用户 User（微信静默注册形态，users 表无 email 唯一约束，
--      先删后插保证幂等替换；FK 已在前置 DELETE 中清理）────────
INSERT INTO users (id, username, openid, nickname, avatar, phone, "passwordHash",
                   "isActive", "createdAt", "updatedAt") VALUES
  ('mock_user_0001', 'wx_woMockWxUser001', 'woMockWxUser001', '林晓雅', NULL, '13800000001', '',
   true, now() - interval '20 days', now() - interval '20 days'),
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
  ('mock_addr_0001', 'mock_user_0001', '林晓雅', '13800000001', '广东省', '深圳市', '南山区', '科技园南路 88 号 A 座 1201', true,  now() - interval '20 days', now() - interval '20 days', NULL),
  ('mock_addr_0002', 'mock_user_0001', '林晓雅（公司）', '13800000001', '广东省', '深圳市', '南山区', '深圳湾科技生态园 9 栋 502', false, now() - interval '19 days', now() - interval '19 days', NULL),
  ('mock_addr_0003', 'mock_user_0002', 'Momo', '13800000002', '浙江省', '杭州市', '西湖区', '文三路 199 号创业大厦 803', true,  now() - interval '18 days', now() - interval '18 days', NULL),
  ('mock_addr_0004', 'mock_user_0003', '阿真', '13800000003', '北京市', '北京市', '朝阳区', '望京 SOHO T3 2105', true,  now() - interval '10 days', now() - interval '10 days', NULL)
ON CONFLICT (id) DO NOTHING;

-- ─── 会员等级 MembershipLevel（按累计消费门槛自动匹配）────────
INSERT INTO membership_levels (id, name, min_paid_amount_fen, benefits, sort, is_active,
                               created_at, updated_at) VALUES
  ('mock_level_0001', '氧气新肌', 0,
   '["新人专享 100 积分欢迎礼","生日月双倍积分","专场优先通知"]'::jsonb, 1, true,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_level_0002', '焕活会员', 50000,
   '["消费 1.2 倍积分","订单满赠小样 2 件","会员专享价"]'::jsonb, 2, true,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_level_0003', '钻光会员', 200000,
   '["消费 1.5 倍积分","1v1 护肤顾问","新品优先试用"]'::jsonb, 3, true,
   now() - interval '30 days', now() - interval '30 days'),
  ('mock_level_0004', '挚己黑卡', 600000,
   '["消费 2 倍积分","全年顺丰包邮","线下沙龙优先席位"]'::jsonb, 4, true,
   now() - interval '30 days', now() - interval '30 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 专属兑换卡 CouponTemplate ───────────────────────────────
-- 历史真实模板行（e2e 已核销 2 张券）从咖啡改绑到山椒素精华
UPDATE coupon_templates
SET name = '老客专享 · 山椒素精华 0 元体验', product_id = 'mock_prod_0001', updated_at = now()
WHERE id = 'cmudwr3kz0001csqd8ttgiljf' AND product_id = 'mock_prod_0001';

INSERT INTO coupon_templates (id, name, product_id, total_count, valid_days, status, sort,
                              created_at, updated_at) VALUES
  ('mock_tpl_0002', '晒后修护礼遇 · 全家福 0 元体验', 'mock_prod_0003', 50, 7, 'ACTIVE', 2,
   now() - interval '10 days', now() - interval '10 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 订单 Order（13 单，覆盖状态 × 来源矩阵）─────────────────
-- MINIAPP PAID ×2 + COMPLETED ×1
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", paid_at, paid_transaction_id,
                    expire_at, created_at, updated_at) VALUES
  ('mock_order_0001', 'WS20260923MA0001', 'MINIAPP', 'mock_user_0001', 'mock_prod_0004', 1,
   128000, 128000, 'PAID',
   '{"receiver":"林晓雅","phone":"13800000001","province":"广东省","city":"深圳市","district":"南山区","detail":"科技园南路 88 号 A 座 1201"}'::jsonb,
   now() - interval '4 days', 'mock_tx_minapp_0001', now() - interval '3 days' + interval '2 hours',
   now() - interval '4 days' - interval '10 minutes', now() - interval '4 days'),
  ('mock_order_0002', 'WS20260924MA0002', 'MINIAPP', 'mock_user_0002', 'mock_prod_0001', 2,
   30800, 61600, 'PAID',
   '{"receiver":"Momo","phone":"13800000002","province":"浙江省","city":"杭州市","district":"西湖区","detail":"文三路 199 号创业大厦 803"}'::jsonb,
   now() - interval '3 days', 'mock_tx_minapp_0002', now() - interval '2 days' + interval '2 hours',
   now() - interval '3 days' - interval '15 minutes', now() - interval '3 days'),
  ('mock_order_0003', 'WS20260921MA0003', 'MINIAPP', 'mock_user_0001', 'mock_prod_0001', 1,
   30800, 30800, 'COMPLETED',
   '{"receiver":"林晓雅","phone":"13800000001","province":"广东省","city":"深圳市","district":"南山区","detail":"科技园南路 88 号 A 座 1201"}'::jsonb,
   now() - interval '6 days', 'mock_tx_minapp_0003', now() - interval '5 days' + interval '2 hours',
   now() - interval '6 days' - interval '8 minutes', now() - interval '2 days')
ON CONFLICT (id) DO NOTHING;

-- COMPLETED 单补发货信息（PAID→COMPLETED 走 shipOrder）
UPDATE orders SET ship_company = '顺丰速运', ship_no = 'SF0000000001', updated_at = now() - interval '2 days'
WHERE id = 'mock_order_0003' AND ship_no IS NULL;

-- MINIAPP PENDING ×2（待支付，未过期）
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", expire_at, created_at, updated_at) VALUES
  ('mock_order_0004', 'WS20260927MA0004', 'MINIAPP', 'mock_user_0003', 'mock_prod_0009', 1,
   13900, 13900, 'PENDING',
   '{"receiver":"阿真","phone":"13800000003","province":"北京市","city":"北京市","district":"朝阳区","detail":"望京 SOHO T3 2105"}'::jsonb,
   now() + interval '2 hours', now() - interval '20 minutes', now() - interval '20 minutes'),
  ('mock_order_0005', 'WS20260927MA0005', 'MINIAPP', 'mock_user_0003', 'mock_prod_0010', 2,
   11900, 23800, 'PENDING',
   '{"receiver":"阿真","phone":"13800000003","province":"北京市","city":"北京市","district":"朝阳区","detail":"望京 SOHO T3 2105"}'::jsonb,
   now() + interval '2 hours', now() - interval '5 minutes', now() - interval '5 minutes')
ON CONFLICT (id) DO NOTHING;

-- KF_SESSION PAID ×2（客服转化单：王女士白钻水光 + 氨甲环酸，contact 已标记 CONVERTED）
INSERT INTO orders (id, order_no, source, contact_id, session_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    paid_at, paid_transaction_id, expire_at, metadata,
                    created_at, updated_at) VALUES
  ('mock_order_0006', 'WS20260925KF0001', 'KF_SESSION', 'mock_contact_0001', 'mock_session_0001', 'mock_prod_0004', 1,
   128000, 128000, 'PAID',
   now() - interval '2 days', 'mock_tx_kf_0001', now() - interval '1 days' + interval '2 hours',
   '{"channel":"wechat-kf","mock":true}'::jsonb,
   now() - interval '2 days' - interval '3 minutes', now() - interval '2 days'),
  ('mock_order_0007', 'WS20260924KF0002', 'KF_SESSION', 'mock_contact_0001', 'mock_session_0001', 'mock_prod_0002', 1,
   28800, 28800, 'PAID',
   now() - interval '3 days', 'mock_tx_kf_0002', now() - interval '2 days' + interval '2 hours',
   '{"channel":"wechat-kf","mock":true}'::jsonb,
   now() - interval '3 days' - interval '4 minutes', now() - interval '3 days')
ON CONFLICT (id) DO NOTHING;

-- KF_SESSION PENDING ×2（无主单：刘先生晒后全家福 / 孙女士氨甲环酸卡片落地）
INSERT INTO orders (id, order_no, source, contact_id, session_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    expire_at, metadata, created_at, updated_at) VALUES
  ('mock_order_0008', 'WS20260927KF0003', 'KF_SESSION', 'mock_contact_0002', 'mock_session_0002', 'mock_prod_0003', 1,
   59800, 59800, 'PENDING',
   now() + interval '2 hours', '{"channel":"wechat-kf","mock":true}'::jsonb,
   now() - interval '1 hours', now() - interval '1 hours'),
  ('mock_order_0009', 'WS20260927KF0004', 'KF_SESSION', 'mock_contact_0003', 'mock_session_0003', 'mock_prod_0002', 1,
   28800, 28800, 'PENDING',
   now() + interval '2 hours', '{"channel":"wechat-kf","mock":true}'::jsonb,
   now() - interval '30 minutes', now() - interval '30 minutes')
ON CONFLICT (id) DO NOTHING;

-- ADMIN_MANUAL COMPLETED ×1（后台代录 + 已发货：Momo 丽驻兰套组）
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", paid_at, paid_transaction_id,
                    ship_company, ship_no, created_by_id,
                    expire_at, created_at, updated_at) VALUES
  ('mock_order_0010', 'WS20260920AD0001', 'ADMIN_MANUAL', 'mock_user_0002', 'mock_prod_0005', 1,
   89900, 89900, 'COMPLETED',
   '{"receiver":"Momo","phone":"13800000002","province":"浙江省","city":"杭州市","district":"西湖区","detail":"文三路 199 号创业大厦 803"}'::jsonb,
   now() - interval '7 days', 'mock_tx_admin_0001', '中通快递', 'ZT0000000002', NULL,
   now() - interval '6 days' + interval '2 hours',
   now() - interval '7 days' - interval '30 minutes', now() - interval '1 days')
ON CONFLICT (id) DO NOTHING;

-- MINIAPP REFUNDED ×1（焕肤套盒未拆封退货）
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", paid_at, paid_transaction_id,
                    refunded_at, refund_amount_fen, refund_reason,
                    expire_at, created_at, updated_at) VALUES
  ('mock_order_0011', 'WS20260919MA0011', 'MINIAPP', 'mock_user_0002', 'mock_prod_0006', 1,
   39900, 39900, 'REFUNDED',
   '{"receiver":"Momo","phone":"13800000002","province":"浙江省","city":"杭州市","district":"西湖区","detail":"文三路 199 号创业大厦 803"}'::jsonb,
   now() - interval '8 days', 'mock_tx_minapp_0011',
   now() - interval '6 days', 39900, '皮肤敏感期暂不使用，未拆封七天无理由',
   now() - interval '7 days' + interval '2 hours',
   now() - interval '8 days' - interval '6 minutes', now() - interval '6 days')
ON CONFLICT (id) DO NOTHING;

-- MINIAPP CANCELLED ×1（超时未支付）
INSERT INTO orders (id, order_no, source, user_id, product_id, quantity,
                    unit_price_fen, total_amount_fen, status,
                    "addressSnapshot", expire_at, created_at, updated_at) VALUES
  ('mock_order_0012', 'WS20260918MA0012', 'MINIAPP', 'mock_user_0004', 'mock_prod_0010', 1,
   11900, 11900, 'CANCELLED',
   '{"receiver":"K先生","phone":"13800000004","province":"上海市","city":"上海市","district":"徐汇区","detail":"漕溪北路 88 号 1802"}'::jsonb,
   now() - interval '9 days' + interval '2 hours',
   now() - interval '9 days' - interval '10 minutes', now() - interval '9 days')
ON CONFLICT (id) DO NOTHING;

-- POINTS_REDEEM ×1（晓雅积分兑换冰锤，建单即 PAID）
INSERT INTO orders (id, order_no, source, user_id, gift_id, quantity,
                    unit_price_fen, total_amount_fen, points_cost, status,
                    "addressSnapshot", paid_at, metadata,
                    created_at, updated_at) VALUES
  ('mock_order_0013', 'WS20260926PR0001', 'POINTS_REDEEM', 'mock_user_0001', 'mock_gift_0001', 1,
   0, 0, 199, 'PAID',
   '{"receiver":"林晓雅","phone":"13800000001","province":"广东省","city":"深圳市","district":"南山区","detail":"科技园南路 88 号 A 座 1201"}'::jsonb,
   now() - interval '1 days', '{"mock":true}'::jsonb,
   now() - interval '1 days' - interval '5 minutes', now() - interval '1 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 积分流水 PointsLedger（1 元 = 1 分；余额由流水驱动）──────
INSERT INTO points_ledgers (id, user_id, delta, balance_after, reason, "reasonCode",
                            ref_order_id, idempotency_key, created_at) VALUES
  ('mock_pl_0001', 'mock_user_0001', 100,  100,  '注册欢迎礼', 'REGISTER_WELCOME', NULL, 'REGISTER_WELCOME:mock_user_0001', now() - interval '20 days'),
  ('mock_pl_0002', 'mock_user_0001', 308,  408,  '订单奖励', 'ORDER_PAID', 'mock_order_0003', 'ORDER_PAID:mock_order_0003', now() - interval '6 days'),
  ('mock_pl_0003', 'mock_user_0001', 1280, 1688, '订单奖励', 'ORDER_PAID', 'mock_order_0001', 'ORDER_PAID:mock_order_0001', now() - interval '4 days'),
  ('mock_pl_0004', 'mock_user_0001', -199, 1489, '兑换礼品', 'ORDER_REDEEM', 'mock_order_0013', 'ORDER_REDEEM:mock_order_0013', now() - interval '1 days'),
  ('mock_pl_0005', 'mock_user_0002', 100,  100,  '注册欢迎礼', 'REGISTER_WELCOME', NULL, 'REGISTER_WELCOME:mock_user_0002', now() - interval '18 days'),
  ('mock_pl_0006', 'mock_user_0002', 899,  999,  '订单奖励', 'ORDER_PAID', 'mock_order_0010', 'ORDER_PAID:mock_order_0010', now() - interval '7 days'),
  ('mock_pl_0007', 'mock_user_0002', 616,  1615, '订单奖励', 'ORDER_PAID', 'mock_order_0002', 'ORDER_PAID:mock_order_0002', now() - interval '3 days'),
  ('mock_pl_0008', 'mock_user_0003', 100,  100,  '注册欢迎礼', 'REGISTER_WELCOME', NULL, 'REGISTER_WELCOME:mock_user_0003', now() - interval '10 days'),
  ('mock_pl_0009', 'mock_user_0004', 100,  100,  '注册欢迎礼', 'REGISTER_WELCOME', NULL, 'REGISTER_WELCOME:mock_user_0004', now() - interval '5 days')
ON CONFLICT (idempotency_key) DO NOTHING;

-- ─── 用户积分余额与累计消费回填（与流水对账一致）─────────────
UPDATE users SET points_balance = 1489,  total_paid_fen = 158800, "updatedAt" = now() WHERE id = 'mock_user_0001';
UPDATE users SET points_balance = 1615,  total_paid_fen = 151500, "updatedAt" = now() WHERE id = 'mock_user_0002';
UPDATE users SET points_balance = 100,   total_paid_fen = 0,       "updatedAt" = now() WHERE id = 'mock_user_0003';
UPDATE users SET points_balance = 100,   total_paid_fen = 0,       "updatedAt" = now() WHERE id = 'mock_user_0004';

-- ─── OneID 打通：王女士（企微侧 Contact）与小程序用户归并为同一人 ───
UPDATE contacts SET user_id = 'mock_user_0001', updated_at = now()
WHERE id = 'mock_contact_0001';
