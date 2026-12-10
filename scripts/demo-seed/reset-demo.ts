/**
 * 演示前复位脚本（spec 任务 11）—— 2026-12-16 甲方演示，演示前 1 小时跑
 *
 * 复位清单（逐项；能脚本复位的复位，必须人工的在结尾输出清单）：
 *   1. 裂变归因复位：删 ReferralRelation 中 referee=演示账号（u_demo_wang / u_demo_gf）的行
 *      （先查后删、逐行输出 id；refereeId 唯一——删后可再次绑定 +300）
 *      注：裂变奖励积分是 PointsLedger 审计流水（不删）；彩排多次入账余额只增不减，无碍演示
 *   2. 券弹窗服务端态复位：发放单触达态 POPPED/NOTIFIED/SKIPPED → PENDING（限本目录造数 grant
 *      与演示账号 grant；CLAIMED 不动，已领的券不会重弹）
 *   3. 积分到账弹窗复位：PointsNotice DISPLAYED → PENDING（限演示账号）
 *   4. 员工积分余额核对：balance vs Σledger 连续性校验；不足最小可换礼品价时按当日凭证补 IMPORT
 *   5. 发卡今日数据清点（只读报告）：今日发放/领取/核销笔数
 *   6. 输出人工项清单（小程序本地 storage 频控 / KF 48h 预热 / 当日健康快照确认）
 *
 * 红线：清数只按具体行 id / 演示账号白名单键，禁日期范围等宽条件；禁 truncate。
 * 用法：pnpm tsx scripts/demo-seed/reset-demo.ts [--dry-run]
 */
import { newPrisma, DEMO, readManifest, printSummary } from './common.js';

const prisma = newPrisma();
const items: Array<[string, string, 'RESET' | 'OK' | 'INFO' | 'DRY']> = [];
const DRY = process.argv.includes('--dry-run');

async function main() {
  const m = readManifest('pg');
  const demoUserIds = [DEMO.wang.id, DEMO.gf.id];
  const now = Date.now();
  const todayStart = new Date(new Date().setHours(0, 0, 0, 0));

  // ── 1. 裂变归因复位（referee 演示账号白名单）────────────────────────────
  const referrals = await prisma.referralRelation.findMany({
    where: { refereeId: { in: demoUserIds } },
    select: { id: true, refereeId: true, status: true },
  });
  if (referrals.length === 0) {
    items.push(['裂变归因复位', '无归因行（干净）', 'OK']);
  } else {
    for (const r of referrals) {
      console.log(`    删 ReferralRelation id=${r.id} referee=${r.refereeId} status=${r.status}`);
    }
    if (DRY) {
      items.push(['裂变归因复位', `${referrals.length} 行待删（dry-run 未删）`, 'DRY']);
    } else {
      await prisma.referralRelation.deleteMany({
        where: { id: { in: referrals.map((r) => r.id) } },
      });
      items.push(['裂变归因复位', `已删 ${referrals.length} 行（按上列 id）`, 'RESET']);
    }
  }

  // ── 2. 券弹窗服务端态复位（造数 grant ∪ 演示账号 grant；CLAIMED 不动）───────
  const grantIds = m.pg.couponGrantIds.filter((id) => id.startsWith('demo-cg-'));
  const grants = await prisma.couponGrant.findMany({
    where: {
      OR: [{ id: { in: grantIds } }, { ownerUserId: { in: demoUserIds } }],
      touchStatus: { in: ['POPPED', 'NOTIFIED', 'SKIPPED'] },
    },
    select: { id: true, touchStatus: true },
  });
  if (DRY) {
    items.push(['券弹窗服务端态复位', `${grants.length} 单待复位 → PENDING（dry-run）`, 'DRY']);
  } else {
    const res = await prisma.couponGrant.updateMany({
      where: { id: { in: grants.map((g) => g.id) } },
      data: { touchStatus: 'PENDING' },
    });
    items.push([
      '券弹窗服务端态复位',
      `${res.count} 单 POPPED/NOTIFIED/SKIPPED → PENDING`,
      'RESET',
    ]);
  }

  // ── 3. 积分到账弹窗复位（演示账号）──────────────────────────────────────
  const notices = await prisma.pointsNotice.findMany({
    where: { ownerUserId: { in: demoUserIds }, touchStatus: 'DISPLAYED' },
    select: { id: true },
  });
  if (DRY) {
    items.push(['积分到账弹窗复位', `${notices.length} 单待复位 → PENDING（dry-run）`, 'DRY']);
  } else {
    const res = await prisma.pointsNotice.updateMany({
      where: { id: { in: notices.map((n) => n.id) } },
      data: { touchStatus: 'PENDING', displayedAt: null },
    });
    items.push(['积分到账弹窗复位', `${res.count} 单 DISPLAYED → PENDING`, 'RESET']);
  }

  // ── 4. 员工积分余额核对（连续性 + 不足补 IMPORT）─────────────────────────
  const expertExt = m.mono.expertIds[0];
  const account = expertExt
    ? await prisma.staffPointsAccount.findUnique({
        where: { identityType_identityExtId: { identityType: 'expert', identityExtId: expertExt } },
        include: { ledgers: { orderBy: { createdAt: 'asc' } } },
      })
    : null;
  if (!account) {
    items.push(['员工积分余额核对', '无账户（先跑 seed-meiliclub.ts）', 'INFO']);
  } else {
    const sumOk = account.ledgers.every((l, i) =>
      i === 0 ? true : account.ledgers[i - 1].balanceAfter + l.amount === l.balanceAfter,
    );
    const replaySum = account.ledgers.reduce((s, l) => s + l.amount, 0);
    const consistent = sumOk && replaySum === account.balance;
    const minGift = await prisma.gift.findFirst({
      where: { status: 'ACTIVE', deletedAt: null, stock: { gt: 0 } },
      orderBy: { pointsPrice: 'asc' },
      select: { pointsPrice: true, name: true },
    });
    const shortfall = Math.max(0, (minGift?.pointsPrice ?? 0) - account.balance);
    if (shortfall > 0) {
      // 按日凭证 = 幂等键：同一天重复跑只补一次；IMPORT/REDEEM 流水 credentialId 是唯一键（schema）
      const credentialId = `DEMO-TOPUP-${new Date().toISOString().slice(0, 10)}`;
      const seen = await prisma.staffPointsLedger.findUnique({ where: { credentialId } });
      if (!seen && !DRY) {
        await prisma.staffPointsLedger.create({
          data: {
            accountId: account.id,
            type: 'IMPORT',
            amount: shortfall,
            balanceAfter: account.balance + shortfall,
            credentialId,
            sourceId: 'reset-demo',
          },
        });
        await prisma.staffPointsAccount.update({
          where: { id: account.id },
          data: { balance: { increment: shortfall }, totalEarned: { increment: shortfall } },
        });
        items.push([
          '员工积分余额核对',
          `连续性=${consistent ? 'OK' : '断链！'}；余额 ${account.balance} < 最小礼品价，补 IMPORT ${shortfall} 分`,
          'RESET',
        ]);
      } else if (DRY) {
        items.push([
          '员工积分余额核对',
          `连续性=${consistent ? 'OK' : '断链！'}；需补 ${shortfall} 分（dry-run 未补）`,
          'DRY',
        ]);
      } else {
        items.push([
          '员工积分余额核对',
          `连续性=${consistent ? 'OK' : '断链！'}；当日凭证已补过（${credentialId}）`,
          'OK',
        ]);
      }
    } else {
      items.push([
        '员工积分余额核对',
        `连续性=${consistent ? 'OK' : '断链！'}；余额 ${account.balance} ≥ 最小礼品价（${minGift?.pointsPrice}）`,
        'OK',
      ]);
    }
  }

  // ── 5. 发卡今日数据清点（只读）──────────────────────────────────────────
  const demoCoupons = await prisma.coupon.findMany({
    where: { id: { startsWith: 'demo-cpn-' } },
    select: { id: true, status: true, createdAt: true, redeemedAt: true },
  });
  const issuedToday = demoCoupons.filter((c) => c.createdAt >= todayStart).length;
  const redeemedToday = demoCoupons.filter(
    (c) => c.redeemedAt && c.redeemedAt >= todayStart,
  ).length;
  const pendingUnclaimed = demoCoupons.filter(
    (c) => c.status === 'ISSUED' && c.createdAt < now - 30 * 24 * 60 * 60 * 1000,
  ).length;
  items.push([
    '发卡今日清点',
    `今日发放=${issuedToday} 今日核销=${redeemedToday}；过期未领=${pendingUnclaimed}`,
    'INFO',
  ]);

  await prisma.$disconnect();
  printSummary('reset-demo.ts', items);
  console.log(`
────────────── 必须人工的复位项（演示前 1 小时清单）───────────────
  ① 小程序券弹窗本地频控：首页弹窗按天频控存手机本地 storage（dismissed_yyyymmdd），
    跨天自动失效；当天二彩排需 换号 / 清小程序缓存 / 删除小程序重进
  ② 裂变演示第二台手机（闺蜜号）：须为干净新客——若用过同一微信号演示过，
    需换号（脚本只清了服务端归因，本地登录态与既有用户身份不可脚本复位）
  ③ KF 48h 窗口预热：王女士号给顾问发一条企微消息（sidebar 建议依赖）
  ④ 当日门店健康快照确认：每日 04:00 任务自然跑；当日快照未生成时 admin /insight 补跑
  ⑤ 早报确认：用前一天 20:00 实推的企微消息（演示等不到当天的）`);
}

main().catch((err) => {
  console.error('reset-demo.ts 失败:', err);
  process.exit(1);
});
