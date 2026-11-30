/**
 * OneID 存量回填（一次性/可反复执行，幂等）
 *
 * 把存量数据按既有归并规则吃干净（与 OneidMergeService 同语义，仅空写 1:1 不覆盖）：
 * ① unionid 匹配：User.unionid → Contact.unionId 相同且未归并 → 反写 userId
 * ② phone 匹配：User.phone → Contact.phone 相同且未归并 → 反写 userId
 *    （前置：User.phone 现仅可经微信 getPhoneNumber 实名验证写入，/auth/me 已禁止自报 phone；
 *      若历史数据存在经旧自报路径写入的 phone，先人工核实再跑）
 * ③ 已关联补写：已归并 Contact 的 phone 为空 → 从 User.phone 补写（只填空不覆盖）
 *
 * 运行：pnpm --filter @meiliclub/api exec tsx scripts/oneid-backfill.ts
 * 幂等：全部条件更新（仅空写/只填空），重复执行零副作用，末尾打印前后归并率对比。
 */
import { config } from 'dotenv';
config({ path: '../../.env' });
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@meiliclub/database';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    const before = {
      total: await prisma.contact.count(),
      merged: await prisma.contact.count({ where: { userId: { not: null } } }),
    };
    console.log(
      `回填前: contacts=${before.total} 已归并=${before.merged}（${((before.merged / before.total) * 100).toFixed(1)}%）`,
    );

    // ① unionid 匹配（强标识优先）
    let byUnionid = 0;
    const usersWithUnionid = await prisma.user.findMany({
      where: { unionid: { not: null } },
      select: { id: true, unionid: true },
    });
    for (const u of usersWithUnionid) {
      const r = await prisma.contact.updateMany({
        where: { unionId: u.unionid!, userId: null },
        data: { userId: u.id },
      });
      byUnionid += r.count;
    }
    console.log(`① unionid 匹配反写: ${byUnionid}`);

    // ② phone 匹配
    let byPhone = 0;
    const usersWithPhone = await prisma.user.findMany({
      where: { phone: { not: null } },
      select: { id: true, phone: true },
    });
    for (const u of usersWithPhone) {
      const r = await prisma.contact.updateMany({
        where: { phone: u.phone!, userId: null },
        data: { userId: u.id },
      });
      byPhone += r.count;
    }
    console.log(`② phone 匹配反写: ${byPhone}`);

    // ③ 已关联 Contact 补写 phone（只填空）
    let phoneBackfilled = 0;
    const linkedNoPhone = await prisma.contact.findMany({
      where: { userId: { not: null }, phone: null },
      select: { id: true, userId: true },
    });
    for (const c of linkedNoPhone) {
      const u = await prisma.user.findUnique({
        where: { id: c.userId! },
        select: { phone: true },
      });
      if (u?.phone) {
        const r = await prisma.contact.updateMany({
          where: { id: c.id, phone: null },
          data: { phone: u.phone },
        });
        phoneBackfilled += r.count;
      }
    }
    console.log(`③ 已关联 Contact 补写 phone: ${phoneBackfilled}`);

    const afterTotal = await prisma.contact.count();
    const afterMerged = await prisma.contact.count({ where: { userId: { not: null } } });
    console.log(
      `回填后: contacts=${afterTotal} 已归并=${afterMerged}（${((afterMerged / afterTotal) * 100).toFixed(1)}%）`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('回填失败:', err);
  process.exit(1);
});
