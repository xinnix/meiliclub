/**
 * 分账演示增量验收断言（2026-12-25 演示 · v2）
 *
 * 静态断言：
 *   - SystemSetting PROFIT_SHARING_CAP_BPS = '3000'（30%）
 *   - 只读确认 PROFIT_SHARING_ENABLED 未开、WX_PAY_COLLECT_MODE=BRAND
 *   - 规则 ×1（固定 id）：DEFAULT 一条规则多级比例 dealer 2000 / store 1000 / beautician 0 / brand 0 启用；合计 ≤ cap
 *   - 演示商品「分账演示商品」¥100 ACTIVE、有库存、商城可见（marketingOnly=false）
 *   - 预造已完成订单 ×3（MINIAPP/COMPLETED/confirmedAt/items/归属快照齐全）
 * 流水断言（流水存在时）：
 *   - 由真实引擎生成：payeeType=BRAND、无 CAP_EXCEEDED
 *   - 按数据库实际规则率 floor 实算：
 *       ¥100：dealer 2000 / store 1000 / brand 7000
 *       ¥298：dealer 5960 / store 2980 / brand 20860
 *       ¥398：dealer 7960 / store 3980 / brand 27860
 *
 * 退出码：0 全部通过；1 断言失败；2 静态通过但尚未补记流水（提示先去后台点「补记」）
 * 用法：pnpm tsx scripts/demo-seed/verify-settlement.ts
 */
import {
  newPrisma,
  DEMO,
  readManifest,
  getEffectiveSetting,
  assertSettlementSwitchesSafe,
} from './common.js';

const prisma = newPrisma();
const S = DEMO.settlement;
const results: Array<{ item: string; pass: boolean; detail: string }> = [];

function assert(item: string, pass: boolean, detail: string): void {
  results.push({ item, pass, detail });
  console.log(`  ${pass ? '✓' : '✗'} ${item} — ${detail}`);
}

/** 引擎口径：接收方金额一律向下取整（floor），品牌得余款 */
function floorRatio(baseFen: number, rateBps: number): number {
  return Math.floor((baseFen * rateBps) / 10000);
}

/** 演示文档约定的期望值（与按规则率实算结果双向核对） */
const EXPECTED_AMOUNTS: Record<string, { dealer: number; store: number; brand: number }> = {
  '100': { dealer: 2000, store: 1000, brand: 7000 },
  '298': { dealer: 5960, store: 2980, brand: 20860 },
  '398': { dealer: 7960, store: 3980, brand: 27860 },
};

function printResults(title: string): void {
  const failed = results.filter((r) => !r.pass);
  console.log(`\n=== ${title}：${results.length - failed.length}/${results.length} 通过 ===`);
  if (failed.length > 0) {
    console.log('未通过项：');
    for (const f of failed) console.log(`  ✗ ${f.item} — ${f.detail}`);
  }
}

async function main() {
  // ── 1. 上限 + 只读开关 ─────────────────────────────────────────────────
  console.log('\n[§分账-1 平台参数与红线开关]');
  const capRow = await prisma.systemSetting.findUnique({ where: { key: S.capSettingKey } });
  assert(
    'PROFIT_SHARING_CAP_BPS = 3000（30%）',
    capRow?.value === String(S.capBps),
    capRow ? `SystemSetting.value=${capRow.value} group=${capRow.group}` : '缺 SystemSetting 行',
  );
  const enabledSetting = await getEffectiveSetting(prisma, S.enabledSettingKey);
  const collectSetting = await getEffectiveSetting(prisma, S.collectModeSettingKey);
  const switches = await assertSettlementSwitchesSafe(prisma);
  assert(
    'PROFIT_SHARING_ENABLED=false 且 WX_PAY_COLLECT_MODE=BRAND（只读校验）',
    switches.enabled !== 'true' && switches.collectMode === 'BRAND',
    `PROFIT_SHARING_ENABLED=${enabledSetting.value ?? '(未配置→false)'}(${enabledSetting.source}) / ` +
      `WX_PAY_COLLECT_MODE=${collectSetting.value ?? '(未配置→BRAND)'}(${collectSetting.source})`,
  );
  const capBps = Number(capRow?.value ?? NaN);

  // ── 2. 分账规则 ×1（DEFAULT 多级比例）───────────────────────────────────
  console.log('\n[§分账-2 分账规则]');
  const ruleRows = await Promise.all(
    S.rules.map((r) => prisma.profitSharingRule.findUnique({ where: { id: r.id } })),
  );
  for (let i = 0; i < S.rules.length; i++) {
    const def = S.rules[i];
    const row = ruleRows[i];
    assert(
      `规则 DEFAULT dealer ${def.dealerRateBps}/store ${def.storeRateBps}/beautician ${def.beauticianRateBps}/brand ${def.brandRateBps}bps 启用（${def.id}）`,
      !!row &&
        row.scope === 'DEFAULT' &&
        row.dealerRateBps === def.dealerRateBps &&
        row.storeRateBps === def.storeRateBps &&
        row.beauticianRateBps === def.beauticianRateBps &&
        row.brandRateBps === def.brandRateBps &&
        row.enabled === true &&
        row.category === null &&
        row.productId === null,
      row
        ? `${row.scope} dealer=${row.dealerRateBps} store=${row.storeRateBps} beautician=${row.beauticianRateBps} brand=${row.brandRateBps}bps enabled=${row.enabled}`
        : '缺行',
    );
  }
  const enabledDefaultRules = await prisma.profitSharingRule.findMany({
    where: { scope: 'DEFAULT', enabled: true },
    select: {
      id: true,
      dealerRateBps: true,
      storeRateBps: true,
      beauticianRateBps: true,
      brandRateBps: true,
    },
  });
  // 品牌收款口径非余款方合计（dealer + store + beautician）≤ cap
  const rateSum = enabledDefaultRules.reduce(
    (s, r) => s + r.dealerRateBps + r.storeRateBps + r.beauticianRateBps,
    0,
  );
  assert(
    'DEFAULT 启用规则合计 ≤ cap（无多余占位规则）',
    enabledDefaultRules.length === S.rules.length && rateSum <= capBps && Number.isFinite(capBps),
    `规则数=${enabledDefaultRules.length}，合计(dealer+store+beautician)=${rateSum}bps，cap=${capBps}bps；` +
      `ids=${enabledDefaultRules.map((r) => `${r.id}:${r.dealerRateBps}/${r.storeRateBps}/${r.beauticianRateBps}/${r.brandRateBps}`).join(',')}`,
  );
  const dealerRateBps = ruleRows[0]?.dealerRateBps ?? 0;
  const storeRateBps = ruleRows[0]?.storeRateBps ?? 0;
  const beauticianRateBps = ruleRows[0]?.beauticianRateBps ?? 0;

  // ── 3. 演示商品 ────────────────────────────────────────────────────────
  console.log('\n[§分账-3 演示商品]');
  const product = await prisma.product.findUnique({ where: { id: S.product.id } });
  assert(
    '演示商品「分账演示商品」ACTIVE ¥100 有库存且商城可见',
    !!product &&
      product.slug === S.product.slug &&
      product.name === S.product.name &&
      product.priceFen === S.product.priceFen &&
      product.status === 'ACTIVE' &&
      product.deletedAt === null &&
      product.marketingOnly === false &&
      (product.stock ?? 0) > 0,
    product
      ? `id=${product.id} name=${product.name} price=${product.priceFen}分 status=${product.status} stock=${product.stock} marketingOnly=${product.marketingOnly}`
      : '缺行',
  );

  // ── 4. 预造已完成订单 ×3 + 归属快照 ─────────────────────────────────────
  console.log('\n[§分账-4 预造已完成订单与归属快照]');
  const monoManifest = readManifest('mono');
  const manifestStoreExt = monoManifest.mono.storeIds[0];
  const manifestExpertExt = monoManifest.mono.expertIds[0];
  const orderRows = await Promise.all(
    S.orders.map((o) =>
      prisma.order.findUnique({
        where: { id: o.id },
        include: { items: true },
      }),
    ),
  );
  for (let i = 0; i < S.orders.length; i++) {
    const def = S.orders[i];
    const order = orderRows[i];
    let detail = '缺行';
    let pass = false;
    if (order) {
      const itemSum = order.items.reduce((s, it) => s + it.totalAmountFen, 0);
      const store = order.attributionStoreId
        ? await prisma.store.findUnique({ where: { id: order.attributionStoreId } })
        : null;
      const dealer = order.dealerExternalId
        ? await prisma.dealer.findUnique({ where: { externalId: order.dealerExternalId } })
        : null;
      const staff = order.beauticianExternalId
        ? await prisma.storeStaff.findUnique({
            where: { externalId: order.beauticianExternalId },
          })
        : null;
      const crossOk =
        (!manifestStoreExt || order.storeExternalId === manifestStoreExt) &&
        (!manifestExpertExt || order.beauticianExternalId === manifestExpertExt);
      pass =
        order.orderNo === def.orderNo &&
        order.source === 'MINIAPP' &&
        order.status === 'COMPLETED' &&
        order.confirmedAt !== null &&
        order.totalAmountFen === def.totalAmountFen &&
        order.productId === S.product.id &&
        order.items.length > 0 &&
        itemSum === order.totalAmountFen &&
        order.items.every(
          (it) =>
            it.unitPriceFen * it.quantity === it.totalAmountFen && it.productId === S.product.id,
        ) &&
        order.attributionStoreId !== null &&
        order.storeExternalId !== null &&
        order.dealerExternalId !== null &&
        order.beauticianExternalId !== null &&
        order.paySubMchid === null &&
        !!store &&
        store.status === 'ACTIVE' &&
        store.externalId === order.storeExternalId &&
        store.id === order.attributionStoreId &&
        !!dealer &&
        !!staff &&
        crossOk;
      detail =
        `id=${order.id} orderNo=${order.orderNo} ${order.status}/${order.source} total=${order.totalAmountFen}分 items=${order.items.length} ` +
        `归属[store=${order.attributionStoreId}(ext=${order.storeExternalId}) dealerExt=${order.dealerExternalId} beauticianExt=${order.beauticianExternalId} paySubMchid=${order.paySubMchid}] ` +
        `关联[Store=${store ? 'ok' : '缺'}/Dealer=${dealer ? 'ok' : '缺'}/StoreStaff=${staff ? 'ok' : '缺'}]` +
        (crossOk ? '' : ' 与 manifest-mono 对齐键不一致');
    }
    assert(`预造订单 ¥${def.key}（${def.id}）`, pass, detail);
  }

  // 静态断言失败 → 退出码 1（优先于「未补记」）
  const staticFailed = results.filter((r) => !r.pass);
  if (staticFailed.length > 0) {
    printResults('分账静态验收');
    await prisma.$disconnect();
    process.exit(1);
  }

  // ── 5. 流水断言（真实引擎补记生成）────────────────────────────────────
  console.log('\n[§分账-5 流水金额断言（真实引擎口径）]');
  const orderIds = S.orders.map((o) => o.id);
  const ledgers = await prisma.profitSharingLedger.findMany({
    where: { orderId: { in: orderIds } },
  });
  if (ledgers.length === 0) {
    console.log(`
静态断言全部通过，但尚未发现分账流水（真实引擎补记后才有）。
请先补记：
  1) admin → 商城 → 资金 → 记账流水页 → 点「补记」（tRPC settlement.backfillCompletedOrders）
  2) 或设置 DEMO_API_BASE + DEMO_ADMIN_PASSWORD 后重跑 seed-settlement.ts 自动补记
补记完成后再跑本脚本。`);
    printResults('分账静态验收（待补记）');
    await prisma.$disconnect();
    process.exit(2);
  }

  const ledgerByOrderId = new Map(ledgers.map((l) => [l.orderId, l]));
  for (const def of S.orders) {
    const ledger = ledgerByOrderId.get(def.id);
    const base = def.totalAmountFen;
    const expectedDealer = floorRatio(base, dealerRateBps);
    const expectedStore = floorRatio(base, storeRateBps);
    const expectedBeautician = floorRatio(base, beauticianRateBps);
    const expectedBrand = base - expectedDealer - expectedStore - expectedBeautician;
    const docExpected = EXPECTED_AMOUNTS[def.key];
    const capAmount = Math.floor((base * capBps) / 10000);
    const distinct = !!ledger && ledger.status !== 'VOID';
    const snapshotCap = (ledger?.ruleSnapshot as { capBps?: number } | null)?.capBps;
    const pass =
      !!ledger &&
      ledger.orderNo === def.orderNo &&
      ledger.source === 'MINIAPP' &&
      ledger.payeeType === 'BRAND' &&
      (ledger.status === 'PENDING' || ledger.status === 'SETTLED_OFFLINE') &&
      ledger.calcBaseFen === base &&
      ledger.dealerRateBps === dealerRateBps &&
      ledger.storeRateBps === storeRateBps &&
      ledger.beauticianRateBps === beauticianRateBps &&
      ledger.dealerAmountFen === expectedDealer &&
      ledger.storeAmountFen === expectedStore &&
      ledger.beauticianAmountFen === expectedBeautician &&
      ledger.brandAmountFen === expectedBrand &&
      expectedDealer === docExpected.dealer &&
      expectedStore === docExpected.store &&
      expectedBrand === docExpected.brand &&
      ledger.dealerAmountFen + ledger.storeAmountFen + ledger.beauticianAmountFen <= capAmount &&
      ledger.dealerAmountFen +
        ledger.storeAmountFen +
        ledger.beauticianAmountFen +
        ledger.brandAmountFen ===
        base &&
      ledger.dealerRateBps + ledger.storeRateBps + ledger.beauticianRateBps <= capBps &&
      (snapshotCap === undefined || snapshotCap === capBps) &&
      distinct;
    assert(
      `¥${def.key} 流水 = dealer ${docExpected.dealer} / store ${docExpected.store} / brand ${docExpected.brand} 分`,
      pass,
      ledger
        ? `base=${ledger.calcBaseFen} payeeType=${ledger.payeeType} status=${ledger.status} ` +
            `dealer=${ledger.dealerAmountFen}(${ledger.dealerRateBps}bps) store=${ledger.storeAmountFen}(${ledger.storeRateBps}bps) beautician=${ledger.beauticianAmountFen}(${ledger.beauticianRateBps}bps) brand=${ledger.brandAmountFen}；` +
            `按库内规则率实算=${expectedDealer}/${expectedStore}/${expectedBrand}，合计≤cap额=${capAmount}`
        : '缺流水',
    );
  }
  console.log(
    `  无 CAP_EXCEEDED：规则率合计 ${dealerRateBps + storeRateBps + beauticianRateBps}bps ≤ cap ${capBps}bps，且 ${ledgers.length} 条流水均由引擎落账`,
  );

  printResults('分账验收');
  await prisma.$disconnect();
  const failed = results.filter((r) => !r.pass);
  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('verify-settlement.ts 失败:', err);
  process.exit(1);
});
