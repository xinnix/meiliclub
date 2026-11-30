/**
 * 客户性别存量回填（一次性/可反复执行，幂等）—— PRD F11 配套
 *
 * 背景：Contact.gender（企微口径 0未知/1男/2女）2026-10-23 建字段，存量全为 0；
 * 分群筛选用（如「女性客户」），不回填则性别筛选上线即空结果。
 * 通道：externalcontact/batch/get_by_user（按跟进人成员拉其全部客户，
 * userid_list=企业成员 userid 非 external_userid；100/页 cursor 分页）→ 仅空写。
 *
 * 运行：pnpm --filter @meiliclub/api exec tsx scripts/gender-backfill.ts
 * 幂等：仅空写（gender=0 才写），重复执行零副作用；无增量通道（加好友回调不带
 * gender），可定期重跑吃新客。
 * 限流：成员间 200ms（客户联系接口限额远高于此，纯保护）。
 */
import { config } from 'dotenv';
config({ path: '../../.env' });
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@meiliclub/database';

const WECOM_API_BASE = 'https://qyapi.weixin.qq.com/cgi-bin';
const PAGE_LIMIT = 100; // 官方上限 100/页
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

    // 跟进人 = 在职且已建档企微 userid 的员工（batch/get_by_user 的 userid_list 是成员而非客户）
    const members = await prisma.employee.findMany({
      where: { wecomUserid: { not: '' }, isActive: true },
      select: { wecomUserid: true, name: true },
    });
    console.log(`跟进人: ${members.length} 个（${members.map((m) => m.name).join('/')}）`);

    // 企微好友集合（只回填库内存在的联系人）
    const contacts = await prisma.contact.findMany({
      where: { gender: 0, externalUserId: { not: null }, status: { not: 'ARCHIVED' } },
      select: { externalUserId: true },
    });
    const pendingIds = new Set(contacts.map((c) => c.externalUserId as string));
    console.log(`待回填: ${pendingIds.size} 个（gender=0 且 externalUserId 非空）`);
    if (pendingIds.size === 0) return;

    let updated = 0;
    let skipped = 0;
    let failed = 0;
    for (const member of members) {
      let cursor = '';
      for (let page = 0; page < 50; page++) {
        const res = await fetch(
          `${WECOM_API_BASE}/externalcontact/batch/get_by_user?access_token=${token}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userid_list: [member.wecomUserid], cursor, limit: PAGE_LIMIT }),
          },
        );
        let data: any;
        try {
          data = await res.json();
        } catch {
          failed++;
          console.warn(`  ${member.wecomUserid} 第${page + 1}页响应非 JSON（HTTP ${res.status}）`);
          break;
        }
        if (data.errcode && data.errcode !== 0) {
          failed++;
          console.warn(`  ${member.wecomUserid} errcode=${data.errcode} ${data.errmsg}`);
          break;
        }
        for (const item of data.external_contact_list ?? []) {
          const ec = item.external_contact ?? {};
          if (
            !pendingIds.has(ec.external_userid) ||
            typeof ec.gender !== 'number' ||
            ec.gender === 0
          ) {
            skipped++;
            continue;
          }
          const r = await prisma.contact.updateMany({
            where: { externalUserId: ec.external_userid, gender: 0 }, // 仅空写（与运行时同语义）
            data: { gender: ec.gender },
          });
          if (r.count > 0) updated++;
        }
        // 无有效互通许可的成员（fail_info）——其客户拉不到
        const unlicensed = data.fail_info?.unlicensed_userid_list ?? [];
        if (unlicensed.length > 0) {
          console.warn(`  ${member.wecomUserid} 无有效互通许可（客户信息拉不到）`);
        }
        if (!data.next_cursor) break;
        cursor = data.next_cursor;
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
