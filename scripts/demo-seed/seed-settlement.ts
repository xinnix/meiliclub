/**
 * 分账演示增量造数（2026-12-25 演示 · v2）
 *
 * 造（对应 12-19 方案 §四 4.2）：
 *   1. SystemSetting PROFIT_SHARING_CAP_BPS = '3000'（30%）
 *   2. 分账规则 ×1（scope=DEFAULT、启用，一条规则多级比例）：dealer 2000 / store 1000 / beautician 0 / brand 0 bps
 *   3. 演示商品「分账演示商品」¥100（10000 分，ACTIVE、有库存、商城列表可见）
 *   4. 预造已完成订单 ×3（¥100 / ¥298 / ¥398，MINIAPP，COMPLETED，归属快照齐全）
 *
 * 红线：
 *   - 只写本脚本固定 id / 固定前缀的行；绝不 update/delete 他人数据；
 *   - 只读校验 WX_PAY_COLLECT_MODE=BRAND、PROFIT_SHARING_ENABLED=false，**绝不写这两个开关**；
 *   - **不直接手写 ProfitSharingLedger**：流水由真实引擎生成（tRPC 补记或 admin 记账流水页「补记」）。
 *
 * 幂等：固定 id / slug / orderNo 存在即跳过；第二遍新增必须为 0。
 * 前置：先跑 v1（mono/seed.ts + seed-meiliclub.ts，manifest-mono.json 提供门店/美容师对齐键）。
 * 用法：pnpm tsx scripts/demo-seed/seed-settlement.ts
 * 自动补记（可选）：
 *   DEMO_API_BASE='https://<api-origin>/api'
 *   DEMO_ADMIN_USERNAME='superadmin@example.com'   # 缺省 superadmin@example.com
 *   DEMO_ADMIN_PASSWORD='<管理员口令>'
 *   # 可选 DEMO_TRPC_URL 覆盖（缺省由 DEMO_API_BASE 去掉 /api 后拼 /trpc）
 */
import {
  newPrisma,
  DEMO,
  readManifest,
  writeManifest,
  recordRun,
  printSummary,
  assertSettlementSwitchesSafe,
} from './common.js';

type Item = [string, string, 'CREATED' | 'EXISTS' | 'INFO'];

async function main() {
  const prisma = newPrisma();
  const items: Item[] = [];
  const S = DEMO.settlement;

  // ── 0. 只读校验演示红线开关（不写）─────────────────────────────────────
  const switches = await assertSettlementSwitchesSafe(prisma);
  items.push([
    '演示开关（只读校验）',
    `PROFIT_SHARING_ENABLED=${switches.enabled} / WX_PAY_COLLECT_MODE=${switches.collectMode}（不写这两项）`,
    'INFO',
  ]);

  // ── 1. v1 对齐键与演示门店（前置依赖，不新建他人行）────────────────────
  const monoManifest = readManifest('mono');
  const storeExternalId = monoManifest.mono.storeIds[0];
  const expertExternalId = monoManifest.mono.expertIds[0];
  if (!storeExternalId || !expertExternalId) {
    throw new Error('manifest-mono.json 缺对齐键：先跑 pnpm tsx scripts/demo-seed/mono/seed.ts');
  }
  const store = await prisma.store.findUnique({
    where: { externalId: storeExternalId },
    include: { dealer: true },
  });
  if (!store) {
    throw new Error(
      `PG Store.externalId=${storeExternalId} 不存在：先跑 pnpm tsx scripts/demo-seed/seed-meiliclub.ts`,
    );
  }
  const dealerExternalId = store.dealer?.externalId ?? DEMO.mono.parentId;
  const wang = await prisma.user.findUnique({
    where: { id: DEMO.wang.id },
    select: { id: true },
  });

  // ── 2. SystemSetting PROFIT_SHARING_CAP_BPS = 3000 ──────────────────────
  const capKey = S.capSettingKey;
  const capValue = String(S.capBps);
  const existingCap = await prisma.systemSetting.findUnique({ where: { key: capKey } });
  if (!existingCap) {
    await prisma.systemSetting.create({
      data: {
        key: capKey,
        value: capValue,
        group: S.capSettingGroup,
        isSecret: false,
      },
    });
    items.push(['PG SystemSetting（分账上限）', `${capKey}=${capValue}（30%）`, 'CREATED']);
  } else if (existingCap.value !== capValue || existingCap.group !== S.capSettingGroup) {
    // 演示自有平台参数：存在则校准为 30% 口径（幂等第二遍无写入）
    await prisma.systemSetting.update({
      where: { key: capKey },
      data: { value: capValue, group: S.capSettingGroup },
    });
    items.push([
      'PG SystemSetting（分账上限）',
      `${capKey} 校准 ${existingCap.value ?? '(空)'} → ${capValue}（30%）`,
      'EXISTS',
    ]);
  } else {
    items.push(['PG SystemSetting（分账上限）', `${capKey}=${capValue}（30%）`, 'EXISTS']);
  }

  // ── 3. 分账规则 ×1（固定 id；DEFAULT 维度唯一，绝不占用他人规则）─────────
  for (const rule of S.rules) {
    const desired = {
      scope: 'DEFAULT' as const,
      category: null,
      productId: null,
      dealerRateBps: rule.dealerRateBps,
      storeRateBps: rule.storeRateBps,
      beauticianRateBps: rule.beauticianRateBps,
      brandRateBps: rule.brandRateBps,
      enabled: true,
    };
    const label =
      `dealer ${rule.dealerRateBps}bps/store ${rule.storeRateBps}bps/` +
      `beautician ${rule.beauticianRateBps}bps/brand ${rule.brandRateBps}bps`;
    const existing = await prisma.profitSharingRule.findUnique({ where: { id: rule.id } });
    if (existing) {
      const drift =
        existing.scope !== desired.scope ||
        existing.category !== null ||
        existing.productId !== null ||
        existing.dealerRateBps !== desired.dealerRateBps ||
        existing.storeRateBps !== desired.storeRateBps ||
        existing.beauticianRateBps !== desired.beauticianRateBps ||
        existing.brandRateBps !== desired.brandRateBps ||
        existing.enabled !== true;
      if (drift) {
        await prisma.profitSharingRule.update({ where: { id: rule.id }, data: desired });
        items.push([
          'PG ProfitSharingRule（DEFAULT）',
          `${rule.id} 已校准为 DEFAULT/${label}/启用`,
          'EXISTS',
        ]);
      } else {
        items.push([
          'PG ProfitSharingRule（DEFAULT）',
          `${rule.id} DEFAULT/${label}/启用`,
          'EXISTS',
        ]);
      }
      continue;
    }
    // 固定 id 不存在：先查同维度既有规则（partial unique index: scope=DEFAULT 全表唯一）
    const conflict = await prisma.profitSharingRule.findFirst({
      where: { scope: 'DEFAULT' },
      select: {
        id: true,
        dealerRateBps: true,
        storeRateBps: true,
        beauticianRateBps: true,
        brandRateBps: true,
        enabled: true,
      },
    });
    if (conflict) {
      throw new Error(
        `已存在非演示规则占用 DEFAULT 维度（id=${conflict.id}, dealer=${conflict.dealerRateBps}, store=${conflict.storeRateBps}, beautician=${conflict.beauticianRateBps}, brand=${conflict.brandRateBps}, enabled=${conflict.enabled}）：` +
          '请先在后台分账规则页停用/删除或人工确认后再跑本脚本（绝不改他人行）',
      );
    }
    await prisma.profitSharingRule.create({ data: { id: rule.id, ...desired } });
    items.push(['PG ProfitSharingRule（DEFAULT）', `${rule.id} DEFAULT/${label}/启用`, 'CREATED']);
  }

  // ── 4. 演示商品「分账演示商品」¥100 ────────────────────────────────────
  const pDef = S.product;
  const existingProduct = await prisma.product.findUnique({ where: { id: pDef.id } });
  if (!existingProduct) {
    const bySlug = await prisma.product.findUnique({ where: { slug: pDef.slug } });
    if (bySlug && bySlug.id !== pDef.id) {
      throw new Error(
        `演示商品 slug=${pDef.slug} 已被其它行占用（id=${bySlug.id}）：请人工确认后再跑本脚本`,
      );
    }
    await prisma.product.create({
      data: {
        id: pDef.id,
        name: pDef.name,
        slug: pDef.slug,
        description: '¥100 分账演示商品：现场真付单与 20/10/70 分账口径展示用（演示数据）',
        shortDescription: '分账演示 · ¥100',
        category: pDef.category,
        priceFen: pDef.priceFen,
        originalPriceFen: pDef.priceFen,
        status: 'ACTIVE',
        stock: pDef.stock,
        marketingOnly: false,
      },
    });
    items.push(['PG Product（分账演示商品）', `${pDef.id} slug=${pDef.slug} ¥100`, 'CREATED']);
  } else {
    const drift =
      existingProduct.name !== pDef.name ||
      existingProduct.priceFen !== pDef.priceFen ||
      existingProduct.status !== 'ACTIVE' ||
      existingProduct.marketingOnly !== false ||
      existingProduct.deletedAt !== null ||
      existingProduct.stock === null ||
      existingProduct.stock <= 0;
    if (drift) {
      await prisma.product.update({
        where: { id: pDef.id },
        data: {
          name: pDef.name,
          priceFen: pDef.priceFen,
          status: 'ACTIVE',
          marketingOnly: false,
          deletedAt: null,
          stock:
            existingProduct.stock && existingProduct.stock > 0 ? existingProduct.stock : pDef.stock,
        },
      });
      items.push([
        'PG Product（分账演示商品）',
        `${pDef.id} slug=${pDef.slug} 已校准为 ACTIVE/¥100/有库存`,
        'EXISTS',
      ]);
    } else {
      items.push(['PG Product（分账演示商品）', `${pDef.id} slug=${pDef.slug} ¥100`, 'EXISTS']);
    }
  }

  // ── 5. 预造已完成订单 ×3（MINIAPP，归属演示门店 + 经销商 + 美容师）──────
  const now = new Date();
  for (const o of S.orders) {
    const existing = await prisma.order.findFirst({
      where: { OR: [{ id: o.id }, { orderNo: o.orderNo }] },
      select: { id: true, orderNo: true },
    });
    if (existing) {
      if (existing.id !== o.id || existing.orderNo !== o.orderNo) {
        throw new Error(
          `固定订单 id/orderNo 冲突：db id=${existing.id} orderNo=${existing.orderNo}（期望 ${o.id}/${o.orderNo}）`,
        );
      }
      items.push([`PG Order（分账 ¥${o.key}）`, `${o.id} orderNo=${o.orderNo}`, 'EXISTS']);
      continue;
    }
    await prisma.order.create({
      data: {
        id: o.id,
        orderNo: o.orderNo,
        source: 'MINIAPP',
        userId: wang?.id ?? null,
        productId: pDef.id,
        quantity: 1,
        unitPriceFen: o.totalAmountFen,
        totalAmountFen: o.totalAmountFen,
        status: 'COMPLETED',
        paidAt: now,
        confirmedAt: now,
        attributionStoreId: store.id,
        storeExternalId: store.externalId ?? storeExternalId,
        dealerExternalId,
        beauticianExternalId: expertExternalId,
        profitSharable: false,
        paySubMchid: null,
        metadata: {
          demoSeed: 'seed-settlement.ts',
          demo: true,
          note: '分账演示预造已完成订单（演示数据；流水由真实引擎补记生成）',
        },
        items: {
          create: [
            {
              productId: pDef.id,
              quantity: 1,
              unitPriceFen: o.totalAmountFen,
              totalAmountFen: o.totalAmountFen,
            },
          ],
        },
      },
    });
    items.push([
      `PG Order（分账 ¥${o.key}）`,
      `${o.id} orderNo=${o.orderNo} total=${o.totalAmountFen}分`,
      'CREATED',
    ]);
  }

  // ── manifest（settlement 独立 scope，供 reset-settlement 白名单）─────────
  const m = readManifest('settlement');
  for (const o of S.orders) {
    if (!m.pg.orderIds.includes(o.id)) m.pg.orderIds.push(o.id);
  }
  if (!m.pg.productIds.includes(pDef.id)) m.pg.productIds.push(pDef.id);
  writeManifest('settlement', m);
  recordRun(
    'settlement',
    'seed-settlement.ts',
    items.filter((i) => i[2] === 'CREATED').length,
    items.filter((i) => i[2] === 'EXISTS').length,
  );
  printSummary('seed-settlement.ts', items);

  // ── 6. 补记：可选自动调 tRPC；否则打印明确指引（不手写 ledger）──────────
  const apiBase = process.env.DEMO_API_BASE;
  const adminPassword = process.env.DEMO_ADMIN_PASSWORD;
  if (apiBase && adminPassword) {
    try {
      const trpcBase = process.env.DEMO_TRPC_URL || `${apiBase.replace(/\/api\/?$/, '')}/trpc`;
      const adminUsername = process.env.DEMO_ADMIN_USERNAME || 'superadmin@example.com';
      const loginRes = await fetch(`${trpcBase}/auth.adminLogin`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: adminUsername, password: adminPassword }),
      });
      const loginJson = (await loginRes.json()) as {
        result?: { data?: { accessToken?: string } };
        error?: { message?: string };
      };
      const token = loginJson?.result?.data?.accessToken;
      if (!loginRes.ok || !token) {
        throw new Error(
          `adminLogin 失败 HTTP ${loginRes.status}：${loginJson?.error?.message ?? '无 accessToken'}`,
        );
      }
      const backfillRes = await fetch(`${trpcBase}/settlement.backfillCompletedOrders`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const backfillJson = (await backfillRes.json()) as {
        result?: {
          data?: {
            scanned?: number;
            recorded?: number;
            skipped?: number;
            failed?: number;
            capBlocked?: number;
          };
        };
        error?: { message?: string };
      };
      const data = backfillJson?.result?.data;
      if (!backfillRes.ok || !data) {
        throw new Error(
          `settlement.backfillCompletedOrders 失败 HTTP ${backfillRes.status}：${backfillJson?.error?.message ?? ''}`,
        );
      }
      console.log(
        `\n自动补记完成（tRPC settlement.backfillCompletedOrders）：扫描 ${data.scanned ?? 0} / 新记 ${data.recorded ?? 0} / 跳过 ${data.skipped ?? 0} / 失败 ${data.failed ?? 0} / 超上限 ${data.capBlocked ?? 0}`,
      );
      if ((data.failed ?? 0) > 0 || (data.capBlocked ?? 0) > 0) {
        console.warn('⚠ 补记存在失败或超上限订单，请跑 verify-settlement.ts 查看具体原因');
      }
    } catch (err) {
      console.warn(
        `\n[WARN] 自动补记失败（规则/上限/商品/订单已就绪，可稍后重试）：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      console.warn(
        '  请手动：admin → 商城 → 资金 → 记账流水 → 点「补记」；或检查 DEMO_API_BASE / 管理员凭据后重跑本脚本。',
      );
    }
  } else {
    console.log(`
未提供 DEMO_API_BASE + DEMO_ADMIN_PASSWORD（管理员登录凭据）：跳过自动补记。
下一步（生成真实引擎流水，勿手写 ledger）：
  请在 admin → 商城 → 资金 → 记账流水页点「补记」（tRPC settlement.backfillCompletedOrders）`);
  }

  console.log(`
下一步：
  1. 验证：pnpm tsx scripts/demo-seed/verify-settlement.ts（未补记时退出码 2 并提示补记）
  2. 演练后清理（默认 dry-run，加 --apply 才删）：pnpm tsx scripts/demo-seed/reset-settlement.ts [--apply]`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('seed-settlement.ts 失败:', err);
  process.exit(1);
});
