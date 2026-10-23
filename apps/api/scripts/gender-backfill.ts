/**
 * 客户性别存量回填（一次性/可反复执行，幂等）—— PRD F11 配套
 *
 * 背景：Contact.gender（企微口径 0未知/1男/2女）2026-10-23 建字段，存量全为 0；
 * 分群筛选用（如「女性客户」），不回填则性别筛选上线即空结果。
 * 通道：externalcontact/batchget（100 个/批）拉 external_contact.gender → 仅空写（gender=0 才写）。
 *
 * 运行：pnpm --filter @wesale/api exec tsx scripts/gender-backfill.ts
 * 幂等：仅空写，重复执行零副作用；无增量通道（加好友回调不带 gender），可定期重跑吃新客。
 * 限流：批间 200ms（客户联系接口限额远高于此，纯保护）。
 */
import { config } from 'dotenv';
config({ path: '../../.env' });
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@wesale/database';

const WECOM_API_BASE = 'https://qyapi.weixin.qq.com/cgi-bin';
const BATCH_SIZE = 100; // 官方上限 100/批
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

    const coverage = async () => {
      const total = await prisma.contact.count({
        where: { externalUserId: { not: null }, status: { not: 'ARCHIVED' } },
      });
      const known = await prisma.contact.count({
        where: { externalUserId: { not: null }, status: { not: 'ARCHIVED' }, gender: { not: 0 } },
      });
      return { total, known, rate: total ? ((known / total) * 100).toFixed(1) : '0.0' };
    };
    const before = await coverage();
    console.log(`回填前: 企微好友=${before.total} 已知性别=${before.known}（${before.rate}%）`);

    const pending = await prisma.contact.findMany({
      where: { gender: 0, externalUserId: { not: null }, status: { not: 'ARCHIVED' } },
      select: { id: true, externalUserId: true },
      orderBy: { createdAt: 'asc' },
    });
    console.log(`待回填: ${pending.length} 个（gender=0 且 externalUserId 非空）`);
    if (pending.length === 0) return;

    let updated = 0;
    let skipped = 0;
    let failed = 0;
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      const batch = pending.slice(i, i + BATCH_SIZE);
      const idSet = new Map(batch.map((c) => [c.externalUserId as string, c.id]));
      try {
        const res = await fetch(
          `${WECOM_API_BASE}/externalcontact/batchget?access_token=${token}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userid_list: [...idSet.keys()] }),
          },
        );
        const data: any = await res.json();
        if (data.errcode && data.errcode !== 0) {
          failed += batch.length;
          console.warn(`  batchget errcode=${data.errcode} ${data.errmsg}`);
        } else {
          for (const item of data.contact_list ?? []) {
            const contactId = idSet.get(item.external_userid);
            const gender = item.external_contact?.gender;
            if (!contactId || typeof gender !== 'number' || gender === 0) {
              skipped++;
              continue;
            }
            const r = await prisma.contact.updateMany({
              where: { id: contactId, gender: 0 }, // 仅空写（与运行时同语义）
              data: { gender },
            });
            if (r.count > 0) updated++;
          }
          // invalid_user_list 里的失效 id（已删除/非好友）
          skipped += data.invalid_user_list?.length ?? 0;
        }
      } catch (err: any) {
        failed += batch.length;
        console.warn(`  batch 异常: ${err?.message}`);
      }
      await sleep(200);
    }

    const after = await coverage();
    console.log(
      `回填后: 企微好友=${after.total} 已知性别=${after.known}（${after.rate}%）｜本次更新=${updated} 跳过=${skipped} 失败=${failed}`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main();
