/**
 * 归属销售存量回填（一次性/可反复执行，幂等）
 *
 * 背景：Contact.ownerEmployeeId 历史上是纯手工字段（admin 调整归属），列表大量无主。
 * 2026-10-23 起加好友事件自动首属（external-contact.service handleAdd 按回调 UserID 反查 Employee）。
 * 本脚本把存量无主且仍为企微好友的 Contact 按同语义吃干净：
 * externalcontact/get 拉 follow_user[0]（首个跟进人 = 添加人）→ Employee.wecomUserid 反查 → 仅空写。
 *
 * 运行：pnpm --filter @meiliclub/api exec tsx scripts/owner-backfill.ts
 * 幂等：仅空写（owner 为 null 才写），重复执行零副作用，末尾打印前后归属率对比。
 * 限流：逐个调用间隔 100ms（客户联系接口限额远高于此，纯保护）；无主量级为百级时全程 < 1 分钟。
 */
import { config } from 'dotenv';
config({ path: '../../.env' });
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@meiliclub/database';

const WECOM_API_BASE = 'https://qyapi.weixin.qq.com/cgi-bin';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    // 业务配置只进 DB 平台参数（与 SettingsService 同源，脚本直读表）
    const setting = async (key: string) =>
      (await pool.query('SELECT value FROM system_settings WHERE key = $1', [key])).rows[0]
        ?.value ?? '';
    const corpId = await setting('WX_WORK_CORP_ID');
    const secret = await setting('WX_WORK_SIDEBAR_SECRET');
    if (!corpId || !secret) {
      console.error('缺少 WX_WORK_CORP_ID / WX_WORK_SIDEBAR_SECRET（管理后台 → 平台参数）');
      process.exit(1);
    }

    const tokenRes = await fetch(
      `${WECOM_API_BASE}/gettoken?corpid=${corpId}&corpsecret=${secret}`,
    );
    const tokenData: any = await tokenRes.json();
    if (!tokenData.access_token) {
      console.error(`gettoken 失败: errcode=${tokenData.errcode} ${tokenData.errmsg}`);
      process.exit(1);
    }
    const token = tokenData.access_token as string;

    const ownedRate = async () => {
      const total = await prisma.contact.count({
        where: { externalUserId: { not: null } },
      });
      const owned = await prisma.contact.count({
        where: { externalUserId: { not: null }, ownerEmployeeId: { not: null } },
      });
      return { total, owned, rate: total ? ((owned / total) * 100).toFixed(1) : '0.0' };
    };
    const before = await ownedRate();
    console.log(`回填前: 企微好友=${before.total} 已归属=${before.owned}（${before.rate}%）`);

    const pending = await prisma.contact.findMany({
      where: { ownerEmployeeId: null, externalUserId: { not: null } },
      select: { id: true, externalUserId: true },
      orderBy: { createdAt: 'asc' },
    });
    console.log(`待回填: ${pending.length} 个（无主且 externalUserId 非空）`);
    if (pending.length === 0) return;

    // 员工 wecomUserid → id 反查表（一次拉全，避免逐个查库；停用员工不参与归属）
    const employees = await prisma.employee.findMany({
      where: { isActive: true },
      select: { id: true, wecomUserid: true, name: true },
    });
    const empByWecomUserid = new Map(
      employees.filter((e) => e.wecomUserid).map((e) => [e.wecomUserid as string, e]),
    );

    let assigned = 0;
    let skipped = 0;
    let failed = 0;
    for (const c of pending) {
      try {
        const res = await fetch(
          `${WECOM_API_BASE}/externalcontact/get?access_token=${token}&external_userid=${encodeURIComponent(c.externalUserId!)}`,
        );
        const data: any = await res.json();
        if (data.errcode) {
          skipped++;
          // 84061 = 非外部联系人（已删除/已流失），静默跳过；其余打警告便于排查
          if (data.errcode !== 84061) {
            console.warn(`  ${c.externalUserId}: errcode=${data.errcode} ${data.errmsg}`);
          }
        } else {
          const firstFollower = data.follow_user?.[0]?.userid as string | undefined;
          const emp = firstFollower ? empByWecomUserid.get(firstFollower) : undefined;
          if (emp) {
            const r = await prisma.contact.updateMany({
              where: { id: c.id, ownerEmployeeId: null }, // 仅空写（与运行时同语义）
              data: { ownerEmployeeId: emp.id },
            });
            if (r.count > 0) assigned++;
          } else {
            skipped++;
            if (firstFollower) {
              console.warn(
                `  ${c.externalUserId}: 跟进人 ${firstFollower} 未在员工管理建档（wecomUserid 未维护）`,
              );
            }
          }
        }
      } catch (err: any) {
        failed++;
        console.warn(`  ${c.externalUserId}: ${err?.message}`);
      }
      await sleep(100);
    }

    const after = await ownedRate();
    console.log(
      `回填后: 企微好友=${after.total} 已归属=${after.owned}（${after.rate}%）｜本次归属=${assigned} 跳过=${skipped} 失败=${failed}`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main();
