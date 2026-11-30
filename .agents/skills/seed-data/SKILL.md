# Seed Data Skill

快速创建数据库假数据用于开发和测试。

## 概述

项目使用纯 SQL 脚本创建假数据（Prisma 7.x adapter 兼容性问题，绕开 `prisma db seed`）。
**统一入口是根目录脚本 `scripts/seed-mock.sh`**，按外键依赖顺序执行四份幂等 SQL。

当前 mock 数据人设：**皮肤精老刘**（抖音 124 万粉护肤博主 IP，2026-09-27 从咖啡茶饮整体切换）。
素材来源：`皮肤精老刘近期带货产品台账`（真实带货品牌/价格口径）、`积分兑换礼品赞助`（礼品实拍图）、
`皮肤精老刘背景理解`（话术方法论：先判断后推荐 / 最小必要 / 允许不成交 / 红旗就医）。

## 执行命令

```bash
./scripts/seed-mock.sh          # 推荐：一键填充全部 mock 数据
# 环境变量可覆盖：POSTGRES_CONTAINER / DB_NAME / DB_USER
```

或使用 `/seed-data` 触发本 skill，按「执行流程」操作。

## 执行流程

1. **检查环境**：验证 PostgreSQL 容器是否运行（默认容器名 `postgres`）
2. **按序执行四份脚本**（外键依赖决定顺序，不可调换）：
   - `seed-base.sql` → 管理员/角色/权限（admin 登录用）
   - `seed-kf.sql` → 微信客服链路：访客/会话/消息（Copilot/侧边栏联调用）
   - `seed-mall.sql` → 商城业务：商品/礼品/用户/地址/会员等级/券模板/订单/积分流水
   - `seed-copilot.sql` → Copilot 层：知识库/复购任务/话术快照/员工顾问
3. **同步 mock 图片**：`infra/database/prisma/mock-assets/` → `apps/api/uploads/mock/`
   （uploads/ 被 gitignore，源图随仓库追踪；经 API 静态服务 `http://localhost:3000/mock/...` 访问）
4. **验证结果**：脚本末尾自动打印各表数量

## mock 数据目录（2026-09-27 切换皮肤精老刘人设）

### seed-base.sql — 管理端

- 3 个管理员：superadmin / admin / viewer @example.com，密码 `password123`
- 3 角色 + 权限 + 关联；2 个邮箱注册测试用户（u1/u2）

### seed-kf.sql — 微信客服链路（PRD F1/F4 联调用）

- 4 位访客（`mock_contact_0001..0004`，含护肤语义标签 tags）：
  1. 王女士：白钻水光套盒咨询 → 安全边界科普 → 逼单卡片 → **CONVERTED**（累计消费 ¥1568，OneID 已打通 mock_user_0001）
  2. 刘先生：海边晒后刺痛 → 先分流再推荐全家福 → **CLOSING 卡片待支付**
  3. 孙女士：给妈妈选氨甲环酸（黄褐斑安全口径）→ 比价异议 → **PRODUCT_MATCH 观望**
  4. 周先生：26 岁油皮新人 → 最小必要方案 → **NEEDS_DISCOVERY**
- 4 个会话（session_key 幂等）+ 31 条消息（kf_msg_id 幂等），话术全部遵循老刘方法论（红旗就医、不承诺根治、允许不成交）

### seed-mall.sql — 商城业务

- 10 个商品（`mock_prod_0001..0010`）：9 ACTIVE（基础三件套 3 + 功效 6，对齐带货台账：山椒素 ¥308 / 氨甲环酸 ¥288 / 全家福 ¥598 / 白钻水光 ¥1280 / 丽驻兰 ¥899 / 小韩套盒 ¥399）+ 1 DRAFT（麦角硫因「选品中」，验证列表过滤）
- 7 个礼品（`mock_gift_0001..0007`）：赞助表 5 件实拍图（冰锤 199 分 / 洗漱包 149 分 / 小冰箱 999 分 / 注氧仪 1299 分 / 刮痧板 999 分）+ DRAFT / OFFLINE 各 1
- 4 个小程序用户（`mock_user_0001..0004`，含积分余额与 total_paid_fen 回填）
- 4 个收货地址、4 个会员等级（氧气新肌 0 / 焕活 ¥500 / 钻光 ¥2000 / 挚己黑卡 ¥6000 门槛）
- 2 个券模板：真实行改绑「山椒素 0 元体验」（保留 e2e 已核销券）+「全家福晒后修护礼遇」
- 13 个订单（`mock_order_0001..0013`）：状态 × 来源矩阵——
  MINIAPP（PAID×2、COMPLETED 含运单、PENDING×2、REFUNDED、CANCELLED）+
  KF_SESSION（PAID×2 与王女士会话对应、PENDING×2 无主单供 claim/卡片落地联调）+
  ADMIN_MANUAL（COMPLETED 含运单）+ POINTS_REDEEM（积分兑换冰锤）
- 9 条积分流水（`mock_pl_*`，1 元=1 分，含注册欢迎礼/订单奖励/兑换扣减，balance_after 链路自洽）

### seed-copilot.sql — Copilot / 侧边栏层

- 14 条知识库节点（`mock_kn_0001..0014`）：ENTITY 5（产品成分与边界）+ POLICY 5（基础三件套/不适处理/特殊人群/退换货/正品渠道）+ RECO 3（晒后组合/水光×修护/新手最小方案，metadata 含 mainSku/recoSkus）+ DRAFT 1（黄褐斑口径审核中）；同时清掉咖啡时代的 spike 数据
- 4 个复购任务（`mock_task_0001..0004`）：DONE×1、**逾期 PENDING×1（侧边栏置顶演示）**、未来 PENDING×2，payload 含 suggestText 话术缓存
- 5 条 SendEvent 快照替换为护肤话术（侧边栏采纳率看板不再出现咖啡残留）
- 员工顾问简介更新为护肤人设

## 幂等性说明（可反复执行）

- 固定主键（`mock_` 前缀）+ `ON CONFLICT DO NOTHING / DO UPDATE`；每个文件先删自己的 mock 子行再插
- 商品用 `ON CONFLICT (id) DO UPDATE`（真实券模板外键引用 mock_prod_0001，不能删表重建）
- users 表无 email 唯一约束（唯一键 username/openid/unionid）——mock 用户按 openid 先删后插
- 会话按 `session_key`、消息按 `kf_msg_id`、流水按 `idempotency_key`、任务按 `(source_order_id, task_type)` 冲突跳过
- mock 数据与真实 KF 回调数据并存互不干扰

## 测试账号

- 管理端：`superadmin@example.com` / `password123`
- 小程序：微信静默登录（真实 code2Session），mock 用户仅用于数据关联，不能直接登录

## 注意事项

1. **顺序**：seed-kf → seed-mall → seed-copilot（订单引用 contacts/sessions；任务引用 orders）
2. **生产环境**：⚠️ 切勿在生产执行（脚本无环境判断）
3. **图片**：封面图走 API 静态服务 `http://localhost:3000/mock/...`（本地无需外网）；小程序真机调试需在微信后台加 downloadFile 合法域名，或换自有图床。礼品实拍图来自赞助表 xlsx 内嵌图，产品图为统一设计的极简产品卡（SVG 渲染）
4. **新建业务 mock**：继续加进对应 SQL 文件并保持 `mock_` 前缀 + 幂等约定，不要另起脚本
5. **列名大小写**：schema 无 @map 的字段在 DB 是 camelCase（如 `points_ledgers.reasonCode`、`users."updatedAt"`、`knowledge_nodes."nodeType"`），写 SQL 前先查 `information_schema.columns`

## 故障排查

```bash
# 容器未运行
docker start postgres

# 库不存在（默认库名取自根 .env 的 DATABASE_URL，当前为 meiliclub）
docker exec -i postgres psql -U xinnix -c "CREATE DATABASE meiliclub;"

# 表不存在 → 先跑迁移（或启动 API 容器自动 migrate deploy）
pnpm --filter @meiliclub/database exec prisma migrate deploy
```
