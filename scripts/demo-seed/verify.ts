/**
 * 演示数据验收断言（checklist §B 逐项）—— 2026-12-16 甲方演示 · item 45
 *
 * 三档：
 *   默认            静态断言（两库存在性/状态/映射/漏斗/违禁词自检）
 *   --trigger       策略触发断言：直插 behavior.skin_test_completed 事件 →
 *                   等事件补扫（Cron 每 2 分钟）→ 断言 MarketingRun SUGGESTED
 *   --e2e           到店券核销链路断言：REST 领券（user JWT）→ REST 核销
 *                   （staff JWT；影子行按换会话同构预插）→ 断言订单/券/应结凭证。
 *
 * dev 演练：三档全跑。staging 执行手册按 DEMO-SEED.md 逐档验收。
 * 断言失败 exit 1；--trigger/--e2e 产生的行全部记 manifest（复位可清）。
 * 用法：pnpm tsx scripts/demo-seed/verify.ts [--trigger] [--e2e]
 */
import * as crypto from 'node:crypto';
import {
  newPrisma,
  newMonoConn,
  apiRequire,
  parseDotEnv,
  DATABASE_URL,
  DEMO,
  readManifest,
  writeManifest,
  recordRun,
  printSummary,
} from './common.js';

const prisma = newPrisma();
const jwt = apiRequire('jsonwebtoken');
const MEILICLUB_ENV = parseDotEnv(`${process.cwd()}/.env`);
const JWT_SECRET = MEILICLUB_ENV.JWT_SECRET;

type Conn = Awaited<ReturnType<typeof newMonoConn>>;
const results: Array<{ item: string; pass: boolean; detail: string }> = [];

function assert(item: string, pass: boolean, detail: string): void {
  results.push({ item, pass, detail });
  console.log(`  ${pass ? '✓' : '✗'} ${item} — ${detail}`);
}

/** 等待事件补扫（Cron 每 2 分钟；回看窗 10 分钟，直插事件 occurredAt=now 即被下一轮回放） */
async function waitForReplay(): Promise<void> {
  const waitMs = 150_000;
  console.log(`  等待事件补扫（Cron 每 2 分钟，最多等 ${waitMs / 1000}s）…`);
  await new Promise((r) => setTimeout(r, waitMs));
}

async function assertMono(conn: Conn): Promise<void> {
  console.log('\n[§B1/2/3 mono 侧]');
  const monoStore = await conn
    .query(
      'SELECT id, name, isStore, status, isDeleted, brandIds FROM dealer_dealer WHERE dealerCode = ?',
      [DEMO.mono.storeCode],
    )
    .then((r: unknown) => ((r as never)[0] as Array<Record<string, unknown>>)[0]);
  assert(
    '§B1 演示门店（mono isStore=1）',
    !!monoStore &&
      Number(monoStore.isStore) === 1 &&
      Number(monoStore.status) === 1 &&
      Number(monoStore.isDeleted) === 0,
    monoStore ? `dealer_dealer.id=${monoStore.id} ${String(monoStore.name)}` : '缺行',
  );

  const xf = DEMO.mono.xiaofang;
  const expert = await conn
    .query(
      'SELECT id, name, adminUserId, status, isDeleted, storeId FROM user_expert WHERE salerCode = ?',
      [xf.salerCode],
    )
    .then((r: unknown) => ((r as never)[0] as Array<Record<string, unknown>>)[0]);
  const xfAdmin = expert
    ? await conn
        .query(
          'SELECT u.id, u.status, ur.roleId, r.name AS role_name FROM base_sys_user u LEFT JOIN base_sys_user_role ur ON ur.userId = u.id LEFT JOIN base_sys_role r ON r.id = ur.roleId WHERE u.username = ? LIMIT 1',
          [xf.username],
        )
        .then((r: unknown) => ((r as never)[0] as Array<Record<string, unknown>>)[0])
    : null;
  const xfStaff = expert
    ? await conn
        .query('SELECT id, status, adminId, phone FROM staff_staff WHERE unionid = ?', [
          xf.staffUnionid,
        ])
        .then((r: unknown) => ((r as never)[0] as Array<Record<string, unknown>>)[0])
    : null;
  assert(
    '§B2 美容师小芳登录链',
    !!expert &&
      Number(expert.status) === 1 &&
      Number(expert.adminUserId) > 0 &&
      !!xfAdmin &&
      Number(xfAdmin.status) === 1 &&
      !!xfStaff &&
      Number(xfStaff.status) === 1,
    expert ? `user_expert=${expert.id} admin=${xfAdmin?.id} staff=${xfStaff?.id}` : '缺行',
  );

  const mgAdmin = await conn
    .query(
      `SELECT u.id, u.status, u.dealerId, r.label FROM base_sys_user u
     JOIN base_sys_user_role ur ON ur.userId = u.id
     JOIN base_sys_role r ON r.id = ur.roleId
     WHERE u.username = ? LIMIT 1`,
      [DEMO.mono.manager.username],
    )
    .then((r: unknown) => ((r as never)[0] as Array<Record<string, unknown>>)[0]);
  assert(
    '§B2 店长账号（store_manager 角色标签）',
    !!mgAdmin &&
      Number(mgAdmin.status) === 1 &&
      mgAdmin.label === 'store_manager' &&
      Number(mgAdmin.dealerId) === Number(monoStore?.id ?? -1),
    mgAdmin
      ? `base_sys_user=${mgAdmin.id} role=${mgAdmin.label} dealer=${mgAdmin.dealerId}`
      : '缺行',
  );

  // §B3 员工积分在 meiliclub（D5-B 拆分后唯一事实源；mono user_account.salePoints 是旧中台侧口径，不参与）
  void conn;
}

async function assertPg(): Promise<void> {
  console.log('\n[§B3/4/5/6/7/8/9 meiliclub 侧]');
  const m = readManifest('pg');
  const storeExternalId = m.mono.storeIds[0];
  const expertExternalId = m.mono.expertIds[0];
  const store = await prisma.store.findUnique({
    where: { externalId: storeExternalId },
    include: { dealer: true },
  });
  assert(
    '§B1 门店缓存对齐（Store.externalId）',
    !!store && store.status === 'ACTIVE' && !store.deletedAt,
    store ? `Store.id=${store.id} external=${storeExternalId}` : '缺行',
  );

  // §B3 员工积分（最小可换 ACTIVE 礼品价）
  const minGift = await prisma.gift.findFirst({
    where: { status: 'ACTIVE', deletedAt: null, stock: { gt: 0 } },
    orderBy: { pointsPrice: 'asc' },
    select: { name: true, pointsPrice: true },
  });
  const points = expertExternalId
    ? await prisma.staffPointsAccount.findUnique({
        where: {
          identityType_identityExtId: { identityType: 'expert', identityExtId: expertExternalId },
        },
      })
    : null;
  assert(
    '§B3 员工积分预存（够兑换最小礼品）',
    !!points && !!minGift && points.balance >= minGift.pointsPrice,
    points
      ? `balance=${points.balance} vs 礼品「${minGift?.name}」=${minGift?.pointsPrice} 分`
      : '缺账户',
  );

  // §B4 券模板 ×2
  const redeemTpl = await prisma.couponTemplate.findUnique({ where: { id: DEMO.redeemTpl.id } });
  assert(
    '§B4 REDEEM 满赠券 ACTIVE',
    !!redeemTpl &&
      redeemTpl.status === 'ACTIVE' &&
      !redeemTpl.deletedAt &&
      redeemTpl.kind === 'REDEEM',
    redeemTpl ? `id=${redeemTpl.id} product=${redeemTpl.productId}` : '缺行',
  );
  const visitTpl = await prisma.couponTemplate.findUnique({ where: { id: DEMO.storeVisitTpl.id } });
  const scopeOk =
    !!visitTpl &&
    Array.isArray(visitTpl.storeScopeIds) &&
    (visitTpl.storeScopeIds as string[]).includes(store?.id ?? '');
  assert(
    '§B4 到店券 ACTIVE + LIST scope 绑演示门店',
    !!visitTpl && visitTpl.status === 'ACTIVE' && visitTpl.kind === 'STORE_VISIT' && scopeOk,
    visitTpl
      ? `scopeIds=${JSON.stringify(visitTpl.storeScopeIds)}（LIST 存 Store.id=${store?.id}）`
      : '缺行',
  );

  // §B5 商品 ×2
  const products = await Promise.all([
    prisma.product.findUnique({ where: { slug: DEMO.cream.slug } }),
    prisma.product.findUnique({ where: { slug: DEMO.service.productSlug } }),
  ]);
  assert(
    '§B5 演示商品×2 ACTIVE 可加购',
    products.every((p) => p && p.status === 'ACTIVE' && !p.deletedAt && (p.stock ?? 1) > 0),
    products.map((p) => `${p?.name}(stock=${p?.stock})`).join(' / '),
  );

  // 到店券核销映射：serviceItemId → SkinServiceItem；券建单 productId → 补水套餐商品
  const serviceItem = visitTpl?.serviceItemId
    ? await prisma.skinServiceItem.findUnique({ where: { id: visitTpl.serviceItemId } })
    : null;
  assert(
    '§B5 到店券 serviceItemId 映射（报告页预选 + 核销链消费）',
    !!serviceItem &&
      serviceItem.status === 'ACTIVE' &&
      !!visitTpl &&
      visitTpl.productId === products[1]?.id,
    serviceItem ? `serviceItem=${serviceItem.name} ↔ product=${products[1]?.name}` : '缺映射',
  );

  // §B6 SkinTip 池
  const activeTips = await prisma.skinTip.count({ where: { status: 'ACTIVE' } });
  const tips = await prisma.skinTip.findMany({
    where: { status: 'ACTIVE' },
    select: { content: true },
  });
  const shared = apiRequire('@meiliclub/shared') as typeof import('@meiliclub/shared');
  const violations = tips
    .map((t) => ({ content: t.content, hits: shared.findSkinTipMedicalViolations(t.content) }))
    .filter((t) => t.hits.length > 0);
  assert(
    '§B6 SkinTip 池 ≥22 条 ACTIVE 且无医疗宣称词',
    activeTips >= 22 && violations.length === 0,
    `ACTIVE=${activeTips}；违禁命中=${violations.length ? JSON.stringify(violations) : '0'}`,
  );

  // §B7 策略 + 模板
  const strategy = await prisma.marketingStrategy.findUnique({ where: { id: DEMO.strategy.id } });
  const strategyTpl = strategy?.couponTemplateId
    ? await prisma.couponTemplate.findUnique({ where: { id: strategy.couponTemplateId } })
    : null;
  assert(
    '§B7 策略 ENABLED + 券模板 ACTIVE',
    !!strategy &&
      strategy.status === 'ENABLED' &&
      !strategy.deletedAt &&
      strategy.triggerEventType === 'behavior.skin_test_completed' &&
      strategy.subjectType === 'CONTACT' &&
      strategy.action === 'SUGGEST_COUPON' &&
      !!strategyTpl &&
      strategyTpl.status === 'ACTIVE',
    strategy
      ? `strategy=${strategy.id} tpl=${strategy.couponTemplateId}(${strategyTpl?.status})`
      : '缺行',
  );

  // §B8 发卡漏斗（造数段 demo-cpn-*）
  const demoCoupons = await prisma.coupon.findMany({
    where: { id: { startsWith: 'demo-cpn-' } },
    include: { grant: true },
  });
  const now = Date.now();
  const issued = demoCoupons.length;
  const claimed = demoCoupons.filter(
    (c) => c.grant?.touchStatus === 'CLAIMED' || c.status === 'REDEEMED',
  ).length;
  const redeemed = demoCoupons.filter((c) => c.status === 'REDEEMED').length;
  assert(
    '§B8 发卡历史 ≥20 且发放/领取/核销漏斗非空',
    issued >= 20 && issued > claimed && claimed > redeemed && redeemed > 0,
    `发放=${issued} 已领=${claimed} 已核销=${redeemed}`,
  );

  // §B9 健康快照
  const snaps = await prisma.storeHealthSnapshot.findMany({
    where: { storeExternalId },
    orderBy: { date: 'desc' },
    take: 5,
  });
  assert(
    '§B9 门店健康快照 ≥2 天且色标合法',
    snaps.length >= 2 &&
      snaps.every((s) => ['GREEN', 'YELLOW', 'RED', 'UNKNOWN'].includes(s.grade)),
    snaps.map((s) => `${s.date}:${s.grade}(${s.totalScore ?? '-'})`).join(' '),
  );

  // 员工映射链（早报/日报 STAFF_DAILY_REPORT 扇出钥匙）
  const staffAcc = expertExternalId
    ? await prisma.staffAccount.findUnique({ where: { staffExtId: expertExternalId } })
    : null;
  void staffAcc; // 影子行由换会话自动建（演示登录后即有）；此处仅在 --e2e 断言
}

async function assertTrigger(): Promise<void> {
  console.log('\n[§B7 策略触发断言 --trigger]');
  const m = readManifest('pg');
  const eventId = 'demo-evt-skintest-001';
  const dedupeKey = 'demo-seed-skin-test-001';
  const existRun = await prisma.marketingRun.findUnique({
    where: { strategyId_eventId: { strategyId: DEMO.strategy.id, eventId } },
  });
  if (existRun) {
    assert(
      '策略触发断言（MarketingRun）',
      true,
      `已存在 run=${existRun.id} status=${existRun.status}（幂等跳过）`,
    );
    return;
  }
  await prisma.event.create({
    data: {
      id: eventId,
      type: 'behavior.skin_test_completed',
      category: 'behavior',
      source: 'miniapp',
      userId: DEMO.wang.id,
      payload: { reportId: 'demo-report-0001', source: 'SOFT', skinType: '干性' },
      dedupeKey,
      occurredAt: new Date(),
    },
  });
  console.log(
    `  事件已直插 id=${eventId}（userId=${DEMO.wang.id}，CONTACT 桥按 Contact.userId 反查）`,
  );
  await waitForReplay();
  const run = await prisma.marketingRun.findUnique({
    where: { strategyId_eventId: { strategyId: DEMO.strategy.id, eventId } },
  });
  assert(
    '策略触发断言（MarketingRun SUGGESTED）',
    !!run && run.status === 'SUGGESTED',
    run
      ? `run=${run.id} status=${run.status} subject=${run.subjectType}/${run.subjectId}`
      : '未生成 run：补扫未跑或 CONTACT 桥未命中（查 Contact.userId 与 api 进程日志）',
  );
}

/** 影子行（复刻换会话 upsert create 分支；演示真实登录后以真实行刷新同键为准） */
async function ensureShadowAccount(): Promise<{
  id: string;
  staffExtId: number;
  dealerId: number;
}> {
  const m = readManifest('pg');
  const staffExtId = m.mono.expertIds[0];
  const existing = await prisma.staffAccount.findUnique({ where: { staffExtId } });
  if (existing) return { id: existing.id, staffExtId, dealerId: existing.dealerId };
  const row = await prisma.staffAccount.create({
    data: {
      staffExtId,
      adminExtId: m.mono.adminUserIds[0] ?? 0,
      name: DEMO.xiaofang.name,
      phone: DEMO.xiaofang.phone,
      brandId: DEMO.mono.brandId,
      brandName: '黛昂丝',
      dealerId: storeExternalIdNum(),
      dealerName: DEMO.store.name,
      isStore: true,
      dealerPath: [1, DEMO.mono.parentId, storeExternalIdNum()],
      roles: ['self_expert'],
      identities: [{ type: 'expert', extId: staffExtId }],
      scope: 'STORE',
      isActive: true,
    },
  });
  return { id: row.id, staffExtId, dealerId: row.dealerId };
}

function storeExternalIdNum(): number {
  const m = readManifest('pg');
  return Number(m.mono.storeIds[0]);
}

async function assertE2e(): Promise<void> {
  console.log('\n[核销链路断言 --e2e]');
  const base = process.env.DEMO_API_BASE || 'http://127.0.0.1:3030/api';
  const m = readManifest('pg');
  const store = await prisma.store.findUnique({ where: { externalId: storeExternalIdNum() } });
  const tpl = await prisma.couponTemplate.findUnique({ where: { id: DEMO.storeVisitTpl.id } });
  if (!store || !tpl) throw new Error('前置缺失：先跑 seed-meiliclub.ts');

  // ① user JWT 领到店券（REST；幂等：重复调用返回既有结果）
  const userToken = jwt.sign({ sub: DEMO.wang.id, type: 'user' }, JWT_SECRET, { expiresIn: '10m' });
  const claimRes = await fetch(`${base}/channel/coupons/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${userToken}` },
    body: JSON.stringify({ templateId: tpl.id, storeId: store.id }),
  });
  const claim = (await claimRes.json()) as {
    code?: number;
    data?: { coupon: { id: string }; order: { id: string; orderNo: string } };
    message?: string;
  };
  const claimOk = claimRes.ok && !!claim.data?.order?.id;
  assert(
    '链路① 顾客领到店券（0 元到店单建单）',
    claimOk,
    claimOk
      ? `coupon=${claim.data.coupon.id} order=${claim.data.order.orderNo}`
      : `HTTP ${claimRes.status} ${claim.message ?? ''}`,
  );
  if (!claimOk) return;
  const { coupon, order } = claim.data;

  // ② staff JWT 核销（影子行按换会话同构预插）
  const shadow = await ensureShadowAccount();
  const staffToken = jwt.sign(
    {
      sub: shadow.id,
      type: 'staff',
      tier: 'STORE',
      dealerId: shadow.dealerId,
      staffExtId: shadow.staffExtId,
    },
    JWT_SECRET,
    { expiresIn: '10m' },
  );
  const fulfillRes = await fetch(`${base}/staff/orders/${order.id}/fulfill`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${staffToken}` },
    body: JSON.stringify({}),
  });
  const fulfill = (await fulfillRes.json()) as {
    code?: number;
    data?: { orderStatus: string; couponStatus: string };
    message?: string;
  };
  const fulfillOk = fulfillRes.ok && fulfill.data?.orderStatus === 'COMPLETED';
  assert(
    '链路② 员工核销（订单 COMPLETED + 券 REDEEMED）',
    fulfillOk,
    fulfillOk
      ? `orderStatus=${fulfill.data.orderStatus} couponStatus=${fulfill.data.couponStatus}`
      : `HTTP ${fulfillRes.status} ${fulfill.message ?? ''}`,
  );

  // ③ DB 终态断言（订单/券/应结凭证）
  const [orderRow, couponRow, settlement] = await Promise.all([
    prisma.order.findUnique({ where: { id: order.id } }),
    prisma.coupon.findUnique({ where: { id: coupon.id } }),
    prisma.storeSettlementRecord.findUnique({ where: { orderId: order.id } }),
  ]);
  const pointsBack = await prisma.pointsLedger
    .count({ where: { userId: DEMO.wang.id, refOrderId: order.id } })
    .catch(() => -1);
  assert(
    '链路③ 核销终态（COMPLETED/REDEEMED/应结凭证 PENDING）',
    orderRow?.status === 'COMPLETED' &&
      couponRow?.status === 'REDEEMED' &&
      !!settlement &&
      settlement.status === 'PENDING',
    `order=${orderRow?.status} coupon=${couponRow?.status} settlement=${settlement ? `${settlement.amountFen}分/${settlement.status}` : '缺'}`,
  );

  // 记 manifest（复位可清）
  if (!m.pg.couponIds.includes(coupon.id)) m.pg.couponIds.push(coupon.id);
  if (!m.pg.orderIds.includes(order.id)) m.pg.orderIds.push(order.id);
  writeManifest('pg', m);
  recordRun('pg', 'verify --e2e', 2, 0);
  console.log(
    `  （核销断言产生的券/订单已记 manifest：coupon=${coupon.id} order=${order.id} settlement=${settlement?.id}）`,
  );
}

async function main() {
  const doTrigger = process.argv.includes('--trigger');
  const doE2e = process.argv.includes('--e2e');
  if (!JWT_SECRET && doE2e) throw new Error('JWT_SECRET 未配置（.env），无法自签测试会话');

  const conn = await newMonoConn();
  try {
    await assertMono(conn);
    await assertPg();
    if (doTrigger) await assertTrigger();
    if (doE2e) await assertE2e();
  } finally {
    await conn.end();
    await prisma.$disconnect();
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n=== 验收汇总：${results.length - failed.length}/${results.length} 通过 ===`);
  if (failed.length > 0) {
    console.log('未通过项：');
    for (const f of failed) console.log(`  ✗ ${f.item} — ${f.detail}`);
    process.exit(1);
  }
  // 防呆：连接串误指向生产（按库名简单守卫，对齐仓内红线惯例）
  if (DATABASE_URL.includes('prod')) console.warn('⚠ DATABASE_URL 疑似指向生产库，请确认');
}

main().catch((err) => {
  console.error('verify.ts 失败:', err);
  process.exit(1);
});
