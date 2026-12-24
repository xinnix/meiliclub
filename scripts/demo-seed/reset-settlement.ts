/**
 * 分账演示复位脚本（2026-12-25 演示 · v2）—— 彩排/演示前清理可重复的出演练残留
 *
 * 清理范围（只按固定 id / 固定订单号 / manifest-settlement.json 白名单）：
 *   - 预造已完成订单 ×3（demo-ps-order-100/298/398，单号 demoqs-100/298/398）及其 OrderItem
 *   - 上述订单的 ProfitSharingLedger 流水（真实引擎补记生成的行）
 * 保留（绝不删除）：PROFIT_SHARING_CAP_BPS 上限、分账规则 ×1（DEFAULT 多级比例）、演示商品「分账演示商品」。
 * 清理后重跑 seed-settlement.ts + 补记即可回到演示初态（订单/流水由真实引擎重新生成）。
 *
 * 默认 dry-run（只预览不删除）；显式 --apply 才执行删除。
 * 红线：只按固定 id / 白名单删除，禁宽条件、禁 truncate，不碰他人行。
 * 用法：pnpm tsx scripts/demo-seed/reset-settlement.ts [--dry-run] [--apply]
 */
import { newPrisma, DEMO, readManifest } from './common.js';

type Item = [string, string, 'RESET' | 'OK' | 'INFO' | 'DRY'];

const prisma = newPrisma();
const S = DEMO.settlement;
const APPLY = process.argv.includes('--apply') && !process.argv.includes('--dry-run');
const items: Item[] = [];

async function main() {
  const m = readManifest('settlement');
  const fixedOrderIds = S.orders.map((o) => o.id);
  // manifest 白名单仅接受本脚本固定前缀，防止脏 manifest 误删
  const manifestOrderIds = m.pg.orderIds.filter((id) => id.startsWith('demo-ps-order-'));
  const orderIds = [...new Set([...fixedOrderIds, ...manifestOrderIds])];
  const orderNos = [...new Set(S.orders.map((o) => o.orderNo))];

  // ── 1. 命中待清订单（固定 id / 固定订单号）─────────────────────────────
  const orders = await prisma.order.findMany({
    where: { OR: [{ id: { in: orderIds } }, { orderNo: { in: orderNos } }] },
    select: { id: true, orderNo: true, status: true, totalAmountFen: true },
    orderBy: { id: 'asc' },
  });
  const matchedOrderIds = orders.map((o) => o.id);
  if (orders.length === 0) {
    items.push(['预造已完成订单', '无命中行（干净）', 'OK']);
  } else {
    for (const o of orders) {
      console.log(
        `    ${APPLY ? '删' : '待删'} Order id=${o.id} orderNo=${o.orderNo} status=${o.status} total=${o.totalAmountFen}分`,
      );
    }
    items.push([
      '预造已完成订单',
      `${orders.length} 行（${APPLY ? '将删' : '待删'}，含 OrderItem）`,
      APPLY ? 'RESET' : 'DRY',
    ]);
  }

  // ── 2. 命中待清流水（按订单 id / 固定订单号白名单）─────────────────────
  const ledgers = await prisma.profitSharingLedger.findMany({
    where: {
      OR: [{ orderId: { in: matchedOrderIds } }, { orderNo: { in: orderNos } }],
    },
    select: {
      id: true,
      orderId: true,
      orderNo: true,
      dealerAmountFen: true,
      storeAmountFen: true,
      beauticianAmountFen: true,
      brandAmountFen: true,
      payeeType: true,
      status: true,
    },
    orderBy: { orderNo: 'asc' },
  });
  if (ledgers.length === 0) {
    items.push(['分账流水', '无命中行（干净）', 'OK']);
  } else {
    for (const l of ledgers) {
      console.log(
        `    ${APPLY ? '删' : '待删'} ProfitSharingLedger id=${l.id} orderNo=${l.orderNo} ` +
          `dealer=${l.dealerAmountFen} store=${l.storeAmountFen} beautician=${l.beauticianAmountFen} brand=${l.brandAmountFen} payeeType=${l.payeeType} status=${l.status}`,
      );
    }
    items.push(['分账流水', `${ledgers.length} 行`, APPLY ? 'RESET' : 'DRY']);
  }

  // ── 3. 执行删除（仅 --apply；先子表 OrderItem，再 Order；流水无 FK）─────
  if (APPLY) {
    if (ledgers.length > 0) {
      const res = await prisma.profitSharingLedger.deleteMany({
        where: {
          OR: [{ orderId: { in: matchedOrderIds } }, { orderNo: { in: orderNos } }],
        },
      });
      items.push(['删除分账流水', `${res.count} 行`, 'RESET']);
    }
    if (matchedOrderIds.length > 0) {
      const itemRes = await prisma.orderItem.deleteMany({
        where: { orderId: { in: matchedOrderIds } },
      });
      items.push(['删除 OrderItem', `${itemRes.count} 行`, 'RESET']);
      const orderRes = await prisma.order.deleteMany({
        where: { id: { in: matchedOrderIds } },
      });
      items.push(['删除预造订单', `${orderRes.count} 行`, 'RESET']);
    }
  }

  // ── 4. 保留项说明（只读确认存在性）──────────────────────────────────────
  const [capRow, ruleCount, productRow] = await Promise.all([
    prisma.systemSetting.findUnique({ where: { key: S.capSettingKey } }),
    prisma.profitSharingRule.count({ where: { id: { in: S.rules.map((r) => r.id) } } }),
    prisma.product.findUnique({ where: { id: S.product.id }, select: { id: true, status: true } }),
  ]);
  items.push(['保留：分账上限', `${S.capSettingKey}=${capRow?.value ?? '(缺)'}（不删）`, 'INFO']);
  items.push(['保留：分账规则', `${ruleCount}/${S.rules.length} 条固定 id 规则（不删）`, 'INFO']);
  items.push([
    '保留：演示商品',
    `${productRow ? `${productRow.id}/${productRow.status}` : '(缺)'}（不删）`,
    'INFO',
  ]);

  await prisma.$disconnect();

  console.log(`\n=== reset-settlement.ts 摘要（${APPLY ? 'APPLY 实删' : 'DRY-RUN 预览'}）===`);
  for (const [key, detail, status] of items) {
    console.log(`  [${status}] ${key}: ${detail}`);
  }
  if (!APPLY) {
    console.log(`
  以上为 dry-run 预览（未删除任何行）。
  确认无误后加 --apply 执行删除：
    pnpm tsx scripts/demo-seed/reset-settlement.ts --apply
  清理后重跑 seed-settlement.ts + 后台「补记」即可恢复演示初态。`);
  } else {
    console.log(`
  已清理出演练的预造订单与分账流水（规则/上限/演示商品保留）。
  下一步（恢复演示初态）：
    1. pnpm tsx scripts/demo-seed/seed-settlement.ts
    2. admin → 商城 → 资金 → 记账流水 → 点「补记」
    3. pnpm tsx scripts/demo-seed/verify-settlement.ts`);
  }
}

main().catch((err) => {
  console.error('reset-settlement.ts 失败:', err);
  process.exit(1);
});
