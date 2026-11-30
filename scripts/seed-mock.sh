#!/usr/bin/env bash
# ============================================================
# seed-mock.sh — 一键填充 mock 数据（幂等，可反复执行）
#
# 用法：
#   ./scripts/seed-mock.sh                    # 使用 .env 中的 DATABASE_URL 库名
#   POSTGRES_CONTAINER=pg DB_NAME=meiliclub ./scripts/seed-mock.sh
#
# 执行顺序（外键依赖决定）：
#   1. seed-base.sql     管理员/角色/权限（admin 登录用）
#   2. seed-kf.sql       微信客服链路：访客/会话/消息（Copilot 联调用）
#   3. seed-mall.sql     商城业务：商品/礼品/用户/地址/订单/积分（商城与仪表盘用）
#   4. seed-copilot.sql  Copilot 层：知识库/复购任务/话术快照/顾问（侧边栏与 KF 用）
#   5. seed-article.sql  资讯内容：文章（小程序首页精选内容用）
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."

CONTAINER="${POSTGRES_CONTAINER:-postgres}"
DB_USER="${DB_USER:-xinnix}"

# 从根 .env 解析库名（postgresql://user:pass@host:port/dbname），可用 DB_NAME 覆盖
if [[ -z "${DB_NAME:-}" ]]; then
  DB_NAME="$(grep -m1 '^DATABASE_URL' .env 2>/dev/null | sed -E 's|.*/([^/?]+)(\?.*)?$|\1|')"
fi
DB_NAME="${DB_NAME:-meiliclub}"

SEED_DIR="infra/database/prisma"

echo "▶ 目标：容器=$CONTAINER 库=$DB_NAME 用户=$DB_USER"

# 前置检查：容器在跑、库存在
if ! docker ps --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  echo "✗ PostgreSQL 容器 [$CONTAINER] 未运行，先执行: docker start $CONTAINER" >&2
  exit 1
fi
if ! docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -c 'SELECT 1' >/dev/null 2>&1; then
  echo "✗ 连接失败：库 [$DB_NAME] 不存在或凭证错误" >&2
  exit 1
fi

for f in seed-base.sql seed-kf.sql seed-mall.sql seed-copilot.sql seed-article.sql; do
  echo "▶ 执行 $SEED_DIR/$f"
  docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 \
    --set=ON_ERROR_STOP=1 -q < "$SEED_DIR/$f"
done

# 同步 mock 图片到 API 静态目录（uploads/ 被 gitignore，源文件在 mock-assets/ 追踪）
if [[ -d "$SEED_DIR/mock-assets" ]]; then
  mkdir -p apps/api/uploads/mock
  cp -R "$SEED_DIR/mock-assets/"* apps/api/uploads/mock/
  echo "▶ mock 图片已同步到 apps/api/uploads/mock/"
fi

echo "✅ mock 数据填充完成，当前数据量："
docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -t -A -F '  ' -c "
SELECT 'admins                ', COUNT(*) FROM admins
UNION ALL SELECT 'products              ', COUNT(*) FROM products
UNION ALL SELECT 'gifts                 ', COUNT(*) FROM gifts
UNION ALL SELECT 'users                 ', COUNT(*) FROM users
UNION ALL SELECT 'addresses             ', COUNT(*) FROM addresses
UNION ALL SELECT 'membership_levels     ', COUNT(*) FROM membership_levels
UNION ALL SELECT 'orders                ', COUNT(*) FROM orders
UNION ALL SELECT 'points_ledgers        ', COUNT(*) FROM points_ledgers
UNION ALL SELECT 'contacts              ', COUNT(*) FROM contacts
UNION ALL SELECT 'conversation_sessions ', COUNT(*) FROM conversation_sessions
UNION ALL SELECT 'conversation_messages ', COUNT(*) FROM conversation_messages
UNION ALL SELECT 'knowledge_nodes       ', COUNT(*) FROM knowledge_nodes
UNION ALL SELECT 'copilot_tasks         ', COUNT(*) FROM copilot_tasks
UNION ALL SELECT 'coupon_templates      ', COUNT(*) FROM coupon_templates
UNION ALL SELECT 'articles              ', COUNT(*) FROM articles
ORDER BY 1;"
