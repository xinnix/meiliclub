-- ============================================================
-- seed-copilot.sql — Copilot / 侧边栏层 mock 数据
--   （KnowledgeNode 知识库 / CopilotTask 复购任务 / SendEvent 话术快照 / Employee 顾问）
--
-- 人设：皮肤精老刘（护肤博主 IP）。
--   知识库 = 话术源泉：Copilot 三策略与 KF 接待的生成质量取决于本表内容，
--   条目口径来自《皮肤精老刘背景理解》报告（先判断后推荐 / 最小必要 / 允许不成交 / 红旗就医）。
-- 幂等：固定主键 + ON CONFLICT / 按条件 UPDATE，可重复执行。
-- 依赖：seed-mall.sql（复购任务引用 orders）之后执行。
-- 执行：docker exec -i postgres psql -U xinnix -d meiliclub -v ON_ERROR_STOP=1 \
--        < infra/database/prisma/seed-copilot.sql
-- ============================================================

-- ─── 知识库 KnowledgeNode：清掉咖啡 spike 数据与旧 mock ─────
DELETE FROM knowledge_nodes
WHERE id IN ('spike-return-policy', 'spike-cold-brew-entity', 'spike-bundle-reco')
   OR id LIKE 'mock_kn_%';

INSERT INTO knowledge_nodes (id, "nodeType", title, content, metadata, status, sort, source_url, created_at, updated_at) VALUES
  ('mock_kn_001', 'ENTITY', '山椒素舒安精华液（碧绽美）',
   E'碧绽美山椒素系列，核心成分山椒素，源自四川大学华西医院专利转化成果（山椒素用于制备修复皮肤光损伤的外用制剂）。定位晒后与光损伤系统修护：舒缓泛红、改善干燥粗糙。品牌参考价 308 元/30ml，专场价以直播间为准。\n话术锚点：先舒缓后修护；有华西专利背景，但不得表述为"华西医院品牌"。注意：山椒素不是防晒剂，不能替代防晒。',
   '{"brand":"碧绽美 BZAME","productId":"mock_prod_0001"}'::jsonb, 'ACTIVE', 10, 'https://example.com/remo/kn/shanjiaosu',
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_002', 'ENTITY', '氨甲环酸精华液（碧绽美 清爽型）',
   E'5% 氨甲环酸（浓度以实际销售批次备案为准），面向晒后色沉、肤色不均、暗黄的匀净提亮诉求。用法：晚上洁面后使用，白天必须严格配合防晒；与山椒素精华可组合（先舒缓、后匀净）。\n边界：黄褐斑等色斑问题受激素与紫外线影响，护肤品仅辅助改善、不承诺根治，反复发作建议线下面诊。品牌参考价 288 元/30ml。',
   '{"brand":"碧绽美 BZAME","productId":"mock_prod_0002"}'::jsonb, 'ACTIVE', 20, 'https://example.com/remo/kn/tranexamic',
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_003', 'ENTITY', '白钻水光套盒 2.0（伊肤泉·伊美之光）',
   E'居家微晶/水光导入套盒，8 次装，定位居家皮肤管理增强项（水光感、莹润透亮），不是医美替代品。使用要点：首次耳后/下颌小范围试用 24 小时；皮肤有破损、敏感期、近期医美后不可用；导入后当天精简护肤（保湿霜＋防晒）；频率每周不超过 1-2 次，两次间隔大于一周。专场价 1280 元，折合一次约一百多。\n风险边界：出现持续刺痛、泛红立即停用；水疱、肿胀、渗出必须就医。',
   '{"brand":"伊肤泉/伊美之光","productId":"mock_prod_0004"}'::jsonb, 'ACTIVE', 30, 'https://example.com/remo/kn/white-diamond',
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_004', 'ENTITY', '丽驻兰 PDRN 居家专业线',
   E'REJURAN 丽驻兰，韩国 PharmaResearch 旗下品牌。专业医疗线常见 PN 成分，化妆品居家线为 PDRN/c-PDRN/水解DNA 体系，两者是不同产品体系，不要混谈。居家线定位：专业护理后的日常维稳与紧致抗老辅助。\n边界：涉及破皮的项目操作有无菌、禁忌与感染风险，客服不得引导顾客自行尝试破皮操作；问及破皮项目一律建议到正规医疗机构。',
   '{"brand":"REJURAN 丽驻兰","productId":"mock_prod_0005"}'::jsonb, 'ACTIVE', 40, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_005', 'ENTITY', '麦角硫因（第五代抗氧化，选品中）',
   E'麦角硫因是第五代抗氧化成分类目，老刘近期在做选品评估（科普内容阶段，暂未上架具体 SKU）。话术边界：抗氧化是长期基础工程，不能替代防晒；暂不承诺具体品牌与价格，上架后以专场链接为准。商品当前为 DRAFT 状态，商城不可见。',
   '{"note":"选品评估中，对应商品 mock_prod_0007 为 DRAFT"}'::jsonb, 'ACTIVE', 50, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_006', 'POLICY', '基础三件套与最小必要原则',
   E'老刘方法论底座：温和清洁、足量保湿、严格防晒。健康皮肤不需要额外"化妆水"步骤；进阶功效建立在皮肤稳定 2-4 周之上，且一次只新增一个专项动作。\n话术锚点：按皮肤任务选产品，不按"水-精华-乳-霜"凑全套；预算有限先买防晒和保湿；能少用就不多用。',
   NULL, 'ACTIVE', 60, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_007', 'POLICY', '刺痛泛红等不适处理规则',
   E'首次刺痛：立即停用该产品，清水洗去，观察 24-48 小时。持续泛红/脱屑：暂停全部功效产品，只留基础三件套，72 小时无缓解建议就医。\n红旗症状（必须引导就医，禁止继续推荐产品）：明显肿胀、水疱、渗出、持续疼痛、眼周/黏膜受累、疑似感染、大面积突发皮疹。近期医美（水光/皮秒/破皮项目）后 72 小时内一切以医嘱为准。',
   NULL, 'ACTIVE', 70, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_008', 'POLICY', '特殊人群与特殊阶段（孕哺/未成年人/医美术后）',
   E'孕期哺乳期：不推荐高浓度酸类、视黄醇等高活性功效产品，基础保湿防晒为主，具体遵产科/皮肤科医生意见。12 岁以下：不推荐功效型护肤品，温和清洁与防晒即可。皮秒/水光/破皮项目后：72 小时内遵医嘱，恢复期不自动推荐任何功效产品。\n未成年人与特殊人群咨询不得自动套用普通建议，必要时转人工。',
   NULL, 'ACTIVE', 80, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_009', 'POLICY', '退换货与发货规则',
   E'专场/商城商品自签收起 7 天可申请退换，需商品完好、包装齐全；化妆品拆封后不支持无理由退货（质量问题除外）。质量问题来回运费由商家承担。\n发货：现货 48 小时内发出，顺丰包邮；套盒类以专场发货时效为准。',
   NULL, 'ACTIVE', 90, 'https://example.com/remo/kn/return-policy',
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_010', 'POLICY', '正品与渠道保障',
   E'所有产品走品牌官方授权链路，直播间/专场链接是唯一正品入口，假一赔十。\n价格口径：品牌公开参考价 ≠ 老刘专场成交价，专场期间以直播间价格与赠品为准；不与无法核验渠道的低价硬比，强调正品链路、赠品与积分的长期价值。',
   NULL, 'ACTIVE', 100, NULL,
   now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_011', 'RECO', '晒后修护组合（山椒素＋氨甲环酸）',
   E'晒后稳定期（刺痛消失后）组合：山椒素舒安精华（舒缓修护光损伤）＋ 氨甲环酸精华（后续匀净提亮）＋ 严格防晒。顺序：先用山椒素 1-2 周稳定，再视情况加入氨甲环酸；白天防晒必须。\n适合：海边/户外暴晒后、肤色不均人群。全家福套组一次配齐，比单买省 126。',
   '{"mainSku":"mock_prod_0001","mainSkuName":"山椒素舒安精华液","recoSkus":[{"id":"mock_prod_0002","name":"氨甲环酸精华液"},{"id":"mock_prod_0003","name":"山椒素全家福套组"}]}'::jsonb,
   'ACTIVE', 110, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_012', 'RECO', '白钻水光 × 屏障修护搭配',
   E'白钻水光套盒导入后皮肤需要修护窗口：当天只留神经酰胺修护霜＋防晒；非导入日正常基础护理。搭配逻辑：水光负责"引"，修护霜负责"守"，敏感期用冰锤冷敷舒缓。\n适合：干皮、想提升光泽感的熟龄肌。',
   '{"mainSku":"mock_prod_0004","mainSkuName":"白钻水光套盒 2.0","recoSkus":[{"id":"mock_prod_0009","name":"神经酰胺屏障修护霜"},{"id":"mock_prod_0010","name":"轻透防晒乳"}]}'::jsonb,
   'ACTIVE', 120, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_013', 'RECO', '新手最小必要方案（基础三件套）',
   E'新手/年轻肌/油皮最小方案：氨基酸温和洁面 ＋ 神经酰胺屏障修护霜（油皮少量）＋ 轻透防晒乳。两周稳定后最多加一个专项：毛孔→焕肤套盒；暗沉→氨甲环酸。\n话术锚点：不买水、不凑全套、先防晒。',
   '{"mainSku":"mock_prod_0008","mainSkuName":"氨基酸温和洁面蜜","recoSkus":[{"id":"mock_prod_0009","name":"神经酰胺屏障修护霜"},{"id":"mock_prod_0010","name":"轻透防晒乳"}]}'::jsonb,
   'ACTIVE', 130, NULL, now() - interval '20 days', now() - interval '5 days'),
  ('mock_kn_014', 'DRAFT', '黄褐斑沟通口径（审核中）',
   '待审核内容：黄褐斑属皮肤科管理范畴，护肤品仅辅助改善；话术必须包含"建议线下面诊"，禁止"根治/清零/淡斑神器"等表述；优先引导防晒与基础护理。审核通过后生效替换。',
   NULL, 'DRAFT', 140, NULL,
   now() - interval '3 days', now() - interval '3 days')
ON CONFLICT (id) DO NOTHING;

-- ─── 复购跟进任务 CopilotTask（空瓶期唤醒，侧边栏待跟进置顶）──
INSERT INTO copilot_tasks (id, contact_id, task_type, status, source_type, source_id, payload,
                           trigger_at, done_at, created_at, updated_at) VALUES
  ('mock_task_0001', 'mock_contact_0001', 'REPURCHASE', 'PENDING', 'ORDER', 'mock_order_0006',
   '{"orderNo":"WS20260925KF0001","productName":"伊肤泉·伊美之光 白钻水光套盒 2.0","totalAmountFen":128000,"suggestText":"王姐，您的白钻水光套盒用到现在差不多三周啦～如果皮肤状态稳定，第二次可以安排在第一次之后 10-14 天；近期有重要场合想提升光泽度，提前 3 天做效果最好。用得顺利的话我帮您留意下一套专场价？"}'::jsonb,
   now() + interval '33 days', NULL,
   now() - interval '2 days', now() - interval '2 days'),
  ('mock_task_0002', 'mock_contact_0001', 'REPURCHASE', 'PENDING', 'ORDER', 'mock_order_0007',
   '{"orderNo":"WS20260924KF0002","productName":"碧绽美 氨甲环酸精华液 清爽型 30ml","totalAmountFen":28800,"suggestText":"王姐，氨甲环酸精华用满三周了，暗沉有没有淡一些？记得白天一定要配防晒哦。用得好就继续第二瓶；有刺痛泛红先停用，拍给我看看。"}'::jsonb,
   now() - interval '1 days', NULL,
   now() - interval '3 days', now() - interval '3 days'),
  ('mock_task_0003', 'mock_contact_0001', 'REPURCHASE', 'DONE', 'ORDER', 'mock_order_0003',
   '{"orderNo":"WS20260921MA0003","productName":"碧绽美 山椒素舒安精华液 30ml","totalAmountFen":30800,"suggestText":"晓雅，山椒素空瓶了吧？晒后修护反馈一直不错～第二瓶专场有返场价，要不要顺手囤一瓶？"}'::jsonb,
   now() - interval '2 days', now() - interval '2 days' + interval '2 hours',
   now() - interval '2 days', now() - interval '2 days' + interval '2 hours'),
  ('mock_task_0004', 'mock_contact_0001', 'REPURCHASE', 'PENDING', 'ORDER', 'mock_order_0001',
   '{"orderNo":"WS20260923MA0001","productName":"伊肤泉·伊美之光 白钻水光套盒 2.0","totalAmountFen":128000,"suggestText":"晓雅，小程序订的白钻水光套盒快一个月了，第一次做得还顺利吗？有刺痛泛红随时停用发我看；顺利的话第二次间隔一周以上就可以安排了。"}'::jsonb,
   now() + interval '31 days', NULL,
   now() - interval '4 days', now() - interval '4 days')
ON CONFLICT (source_type, source_id, task_type) DO NOTHING;

-- ─── SendEvent 话术快照：咖啡时代演示数据替换为护肤话术 ─────
UPDATE send_events SET content_snapshot =
  '山椒素精华不是防晒霜哦～它的定位是晒后修护：华西医院专利转化的成分，针对光损伤后的泛红和干燥。正确顺序是先降温舒缓，再上修护精华，白天防晒一步都不能省。'
WHERE id = 'cmu3iwb3200008mqdnjarwafm';
UPDATE send_events SET content_snapshot =
  '可以的～单买舒安精华 308，全家福（舒安精华＋氨甲环酸精华＋修护乳）598，修护和匀净一步到位，比单买省 126，赠品双份。您要是两瓶都在考虑，全家福更划算。'
WHERE id = 'cmu3m4wmw0000cdqd7psnafff';
UPDATE send_events SET content_snapshot =
  '黄褐斑这件事先说清楚：护肤品只能辅助改善，不能根治，反复的话建议线下面诊。日常最要紧的是防晒＋温和基础护理，想匀净提亮再考虑氨甲环酸精华，白天配防晒使用。'
WHERE id = 'cmu3mcldq0000z1qdkhj5c21i';
UPDATE send_events SET content_snapshot =
  '哈哈缘分～我是老刘家的护肤小助理。老刘一直说先判断再花钱：您最近皮肤要是有刺痛泛红，先停掉功效产品、只用基础三件套；稳定了咱们再聊怎么搭，不着急让您买。'
WHERE id = 'cmucg7bke001074qdzzcfj3ln';
UPDATE send_events SET content_snapshot =
  '收到～专场今晚 8 点开始，白钻水光套盒 8 次装专场价还送冰锤。不过老刘叮嘱先看状态：近期有敏感、破损或者刚做完医美，这次先别囤，皮肤稳定了随时找我，一样有安排。'
WHERE id = 'cmuch2phb001974qd3d4ke1fm';

-- ─── 员工 Employee：顾问简介对齐护肤人设 ────────────────────
UPDATE employees
SET title = '资深护肤顾问',
    bio = '皮肤精老刘团队认证顾问，擅长敏感肌修护与晒后方案，1v1 定制护肤节奏',
    updated_at = now()
WHERE wecom_userid = 'xiaoming_test';
