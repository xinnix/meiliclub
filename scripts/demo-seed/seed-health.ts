/**
 * 门店健康度快照造数（checklist §B9）—— 2026-12-16 甲方演示 · item 45
 *
 * 造演示门店最近 3 天（今天-3 .. 今天-1）健康度快照：admin「门店健康」tab
 * 色标/综合分/单店详情不空白。打分直接复用 @meiliclub/shared computeHealthScores
 * （口径单源：达标率=值/达标线 clamp，维分=均值×100，total=加权，≥80 GREEN ≥50 YELLOW）。
 * 今天的数据留给每日 04:00 任务自然跑；正式演示前以任务/admin 补跑数据为准（手册注明）。
 *
 * 幂等：@@unique([storeExternalId, date]) upsert（computedAt 刷新无副作用）。
 * 前置：先跑 seed-meiliclub.ts（读 manifest 门店对齐键）。
 * 用法：pnpm tsx scripts/demo-seed/seed-health.ts
 */
import {
  newPrisma,
  apiRequire,
  readManifest,
  writeManifest,
  recordRun,
  printSummary,
} from './common.js';

const shared = apiRequire('@meiliclub/shared') as typeof import('@meiliclub/shared');

/** 三天指标梯度：GREEN → YELLOW → GREEN（演示「经营可视化」的色标变化更真实） */
const DAYS_OF_METRICS: Array<Record<string, number | null>> = [
  // day-3：全维健康（GREEN）
  {
    scanCount: 12,
    newBindingCount: 5,
    couponRedeemRate: 0.45,
    stockCouponRedeemedCount: 3,
    attributedRevenueFen: 380000,
    performanceAmountFen: 450000,
    activeStaffRate: 1.0,
    taskCompletionRate: 0.8,
    contentReceiptRate: 0.6,
    repurchaseRate: 0.15,
  },
  // day-2：业绩回落（YELLOW；演示门店按新店宽松基线打分，值需低于宽松达标线才掉档）
  {
    scanCount: 2,
    newBindingCount: 1,
    couponRedeemRate: 0.15,
    stockCouponRedeemedCount: 1,
    attributedRevenueFen: 80000,
    performanceAmountFen: 60000,
    activeStaffRate: 0.3,
    taskCompletionRate: 0.25,
    contentReceiptRate: 0.15,
    repurchaseRate: 0.03,
  },
  // day-1：回暖（GREEN）
  {
    scanCount: 10,
    newBindingCount: 4,
    couponRedeemRate: 0.4,
    stockCouponRedeemedCount: 3,
    attributedRevenueFen: 350000,
    performanceAmountFen: 420000,
    activeStaffRate: 1.0,
    taskCompletionRate: 0.75,
    contentReceiptRate: 0.6,
    repurchaseRate: 0.12,
  },
];

function dateStr(offsetDays: number): string {
  const d = new Date(Date.now() - offsetDays * 24 * 60 * 60 * 1000);
  // UTC+8 口径（对齐快照生成任务）
  const cn = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return cn.toISOString().slice(0, 10);
}

async function main() {
  const prisma = newPrisma();
  const m = readManifest('pg');
  const items: Array<[string, string, 'CREATED' | 'EXISTS' | 'INFO']> = [];

  const storeExternalId = m.mono.storeIds[0];
  if (!storeExternalId)
    throw new Error('缺 mono 门店对齐键：先跑 mono/seed.ts + seed-meiliclub.ts');
  const store = await prisma.store.findUnique({ where: { externalId: storeExternalId } });
  if (!store)
    throw new Error(`PG Store(external=${storeExternalId}) 不存在：先跑 seed-meiliclub.ts`);

  const config: shared.StoreHealthConfig = {
    weights: { ...shared.STORE_HEALTH_DEFAULTS.weights },
    targets: JSON.parse(JSON.stringify(shared.STORE_HEALTH_DEFAULTS.targets)),
    gradeGreen: shared.STORE_HEALTH_DEFAULTS.gradeGreen,
    gradeYellow: shared.STORE_HEALTH_DEFAULTS.gradeYellow,
    newStoreMonths: shared.STORE_HEALTH_DEFAULTS.newStoreMonths,
  };
  const storeAgeMonths = Math.max(
    0,
    Math.floor((Date.now() - store.createdAt.getTime()) / (30 * 24 * 60 * 60 * 1000)),
  );

  for (let i = 0; i < DAYS_OF_METRICS.length; i++) {
    const offset = DAYS_OF_METRICS.length - i; // 3, 2, 1（今天-3 起）
    const date = dateStr(offset);
    const values = DAYS_OF_METRICS[i];
    const prev = i > 0 ? DAYS_OF_METRICS[i - 1] : null;
    const result = shared.computeHealthScores({ values, config, storeAgeMonths });

    const metrics: Record<string, { value: number; prevValue: number } | null> = {};
    for (const [k, v] of Object.entries(values)) {
      metrics[k] =
        v == null ? null : { value: v, prevValue: (prev?.[k] as number | undefined) ?? v };
    }

    const row = {
      storeExternalId,
      dealerExternalId: store.dealer?.externalId ?? null,
      storeName: store.name,
      date,
      fiveScores: result.fiveScores,
      totalScore: result.totalScore,
      grade: result.grade,
      metrics,
      missingMetrics: result.missingMetrics,
      computedAt: new Date(),
    };
    const exist = await prisma.storeHealthSnapshot.findUnique({
      where: { storeExternalId_date: { storeExternalId, date } },
    });
    if (exist) {
      await prisma.storeHealthSnapshot.update({ where: { id: exist.id }, data: row });
      items.push([`StoreHealthSnapshot ${date}`, `${row.grade} total=${row.totalScore}`, 'EXISTS']);
    } else {
      const created = await prisma.storeHealthSnapshot.create({ data: row });
      if (!m.pg.healthSnapshotIds.includes(created.id)) m.pg.healthSnapshotIds.push(created.id);
      items.push([
        `StoreHealthSnapshot ${date}`,
        `${row.grade} total=${row.totalScore}`,
        'CREATED',
      ]);
    }
  }

  writeManifest('pg', m);
  recordRun(
    'pg',
    'seed-health.ts',
    items.filter((i) => i[2] === 'CREATED').length,
    items.filter((i) => i[2] === 'EXISTS').length,
  );
  printSummary('seed-health.ts', items);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('seed-health.ts 失败:', err);
  process.exit(1);
});
