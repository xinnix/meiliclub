/**
 * 发卡历史造数（checklist §B8）—— 2026-12-16 甲方演示 · item 45
 *
 * 造 24 条发卡记录（admin 定向发卡 ADMIN_BATCH 通道语义，item 35/43 契约），
 * 漏斗三段非空：发放待领 10 / 已领取 8 / 已核销 6；时间分散过去 7 天。
 * 主体：演示顾客 u_demo_wang（14 张）/ u_demo_gf（10 张）；模板混合
 * tpl-demo-redeem-0001 与 tpl-skin-suggest-0001（更接近真实分布）。
 *
 * 语义对齐（coupon-grant.service.grantToOne）：Coupon(userId=null, issuedVia=ADMIN_BATCH)
 * + CouponGrant(sourceChannel=ADMIN_BATCH, sourceRef=admin:demo-seed)；领取=claimedUserId
 * + grant CLAIMED；核销=REDEEMED + redeemedAt + COUPON_REDEEM 0 元订单（mall coupon.redeem 同构）。
 *
 * 幂等：全部固定 id（demo-cpn-NNN / demo-cg-NNN / demo-ord-rd-NNN），存在即跳过。
 * 前置：先跑 seed-meiliclub.ts。
 * 用法：pnpm tsx scripts/demo-seed/seed-issue-history.ts
 */
import { Prisma } from '@meiliclub/database';
import { newPrisma, DEMO, readManifest, writeManifest, recordRun, printSummary } from './common.js';

const DAY = 24 * 60 * 60 * 1000;

interface Plan {
  couponId: string;
  tplId: string;
  owner: string;
  seg: 'PENDING' | 'CLAIMED' | 'REDEEMED';
  issuedDaysAgo: number;
  claimedDaysAgo?: number;
  redeemedDaysAgo?: number;
  completed?: boolean; // 核销单已确认（发货完成口径）
}

function buildPlans(): Plan[] {
  const plans: Plan[] = [];
  const tpls = [DEMO.redeemTpl.id, DEMO.strategy.couponTemplateId];
  let n = 0;
  const add = (p: Omit<Plan, 'couponId' | 'tplId'>) => {
    n += 1;
    plans.push({
      couponId: `demo-cpn-${String(n).padStart(3, '0')}`,
      tplId: tpls[(n - 1) % tpls.length],
      ...p,
    });
  };
  // 已核销 6（5-7 天前发放 → 2-4 天前领取 → 1-2 天前核销）
  for (let i = 0; i < 6; i++) {
    add({
      owner: i % 2 === 0 ? DEMO.wang.id : DEMO.gf.id,
      seg: 'REDEEMED',
      issuedDaysAgo: 7 - i,
      claimedDaysAgo: 4 - Math.floor(i / 2),
      redeemedDaysAgo: 2 - Math.floor(i / 3),
      completed: i < 2,
    });
  }
  // 已领取未用 8
  for (let i = 0; i < 8; i++) {
    add({
      owner: i % 2 === 0 ? DEMO.wang.id : DEMO.gf.id,
      seg: 'CLAIMED',
      issuedDaysAgo: 4 - Math.floor(i / 2),
      claimedDaysAgo: 2 - Math.floor(i / 4),
    });
  }
  // 发放待领 10（grant 触达态混合 PENDING/POPPED，贴近真实触达分布）
  for (let i = 0; i < 10; i++) {
    add({
      owner: i % 3 === 0 ? DEMO.gf.id : DEMO.wang.id,
      seg: 'PENDING',
      issuedDaysAgo: i % 2,
    });
  }
  return plans;
}

async function main() {
  const prisma = newPrisma();
  const m = readManifest('pg');
  const items: Array<[string, string, 'CREATED' | 'EXISTS' | 'INFO']> = [];
  const plans = buildPlans();
  const now = Date.now();

  for (const [idx, p] of plans.entries()) {
    const existCoupon = await prisma.coupon.findUnique({ where: { id: p.couponId } });
    if (existCoupon) {
      items.push([`Coupon ${p.couponId}（${p.seg}）`, existCoupon.status, 'EXISTS']);
      continue;
    }
    const issuedAt = new Date(now - p.issuedDaysAgo * DAY);
    const expireAt = new Date(issuedAt.getTime() + 30 * DAY);
    const claimedAt = p.claimedDaysAgo != null ? new Date(now - p.claimedDaysAgo * DAY) : null;
    const redeemedAt = p.redeemedDaysAgo != null ? new Date(now - p.redeemedDaysAgo * DAY) : null;
    const grantId = `demo-cg-${String(idx + 1).padStart(3, '0')}`;
    const touchStatus =
      p.seg === 'REDEEMED' || p.seg === 'CLAIMED'
        ? 'CLAIMED'
        : idx % 2 === 0
          ? 'PENDING'
          : 'POPPED';

    await prisma.$transaction(async (tx) => {
      await tx.coupon.create({
        data: {
          id: p.couponId,
          token: p.couponId.replace('demo-cpn-', 'demo-tok-'),
          templateId: p.tplId,
          userId: null, // ADMIN_BATCH 不领不入账：归属意图在发放单
          claimedUserId: p.seg === 'PENDING' ? null : p.owner,
          status: p.seg === 'REDEEMED' ? 'REDEEMED' : 'ISSUED',
          expireAt,
          issuedVia: 'ADMIN_BATCH',
          redeemedAt,
          createdAt: issuedAt,
          updatedAt: redeemedAt ?? claimedAt ?? issuedAt,
        },
      });
      await tx.couponGrant.create({
        data: {
          id: grantId,
          couponId: p.couponId,
          ownerUserId: p.owner,
          sourceChannel: 'ADMIN_BATCH',
          sourceRef: 'admin:demo-seed',
          touchStatus,
          claimedAt,
          createdAt: issuedAt,
        },
      });
      if (p.seg === 'REDEEMED') {
        // COUPON_REDEEM 0 元订单（mall coupon.redeem 同构；completed 单模拟已确认收尾）
        const d = redeemedAt as Date;
        await tx.order.create({
          data: {
            id: `demo-ord-rd-${String(idx + 1).padStart(3, '0')}`,
            orderNo: `WS${d.toISOString().slice(0, 10).replace(/-/g, '')}DEMO${String(idx + 1).padStart(2, '0')}`,
            source: 'COUPON_REDEEM',
            couponId: p.couponId,
            userId: p.owner,
            status: p.completed ? 'COMPLETED' : 'PAID',
            paidAt: d,
            confirmedAt: p.completed ? new Date(d.getTime() + DAY) : null,
            quantity: 1,
            unitPriceFen: 0,
            totalAmountFen: 0,
            createdAt: d,
            updatedAt: d,
            metadata: {
              couponToken: p.couponId.replace('demo-cpn-', 'demo-tok-'),
              couponName: '（演示造数）发卡历史',
              redeemSource: 'coupon',
            } as Prisma.InputJsonValue,
          },
        });
      }
    });
    items.push([`Coupon ${p.couponId}（${p.seg}）`, `${p.couponId}/grant=${grantId}`, 'CREATED']);
    if (!m.pg.couponIds.includes(p.couponId)) m.pg.couponIds.push(p.couponId);
    if (!m.pg.couponGrantIds.includes(grantId)) m.pg.couponGrantIds.push(grantId);
    if (p.seg === 'REDEEMED') {
      const orderId = `demo-ord-rd-${String(idx + 1).padStart(3, '0')}`;
      if (!m.pg.orderIds.includes(orderId)) m.pg.orderIds.push(orderId);
    }
  }

  writeManifest('pg', m);
  recordRun(
    'pg',
    'seed-issue-history.ts',
    items.filter((i) => i[2] === 'CREATED').length,
    items.filter((i) => i[2] === 'EXISTS').length,
  );
  printSummary('seed-issue-history.ts', items);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('seed-issue-history.ts 失败:', err);
  process.exit(1);
});
