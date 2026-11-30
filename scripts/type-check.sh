#!/bin/bash
# 全仓类型检查闸门。set -o pipefail 必须有：管道尾的 head 恒为 0，
# 没有它 tsc 的非零退出码会被吞掉，检查永远假绿（CI 曾因此放行一批类型错误）
set -e -o pipefail

echo "Type checking API..."
pnpm --filter @meiliclub/api exec tsc --noEmit 2>&1 | head -20

echo "Type checking Admin..."
# admin 的 tsconfig.json 是 solution-style（files: []），裸 tsc 空转查 0 文件，
# 必须显式指定 tsconfig.app.json
pnpm --filter @meiliclub/admin exec tsc -p tsconfig.app.json --noEmit 2>&1 | head -20

echo "Type check complete."
