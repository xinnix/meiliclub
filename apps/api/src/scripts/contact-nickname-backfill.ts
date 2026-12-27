/**
 * 企微联系人昵称/头像存量回填（一次性/可反复执行，幂等）
 *
 * 背景：Contact.nickname / avatarUrl 只在加好友回调之后新增/回流的好友才会写回
 * （oneid-merge.service 的 syncExternalContact / backfillContactProfile）；存量联系人
 * （含只有 wx_ 占位用户名、昵称仍为空的顾客）需要一次性回填。
 * 通道：externalcontact/get（按 external_userid 逐个拉 external_contact.name / avatar）
 * → 仅空写（与运行时 backfillContactProfile 同语义），不写 phone/gender/unionid。
 *
 * 运行（仓库内）：pnpm --filter @meiliclub/api exec tsx src/scripts/contact-nickname-backfill.ts
 * 运行（容器内）：node /app/dist/scripts/contact-nickname-backfill.js
 * 演练（不写库）：DRY_RUN=1 node /app/dist/scripts/contact-nickname-backfill.js
 * 幂等：仅空写（nickname / avatarUrl 为空才写），重复执行第二遍应为 0 更新。
 * 限流：逐个调用间隔 BACKFILL_DELAY_MS（默认 100ms）。
 */
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@meiliclub/database';

const WECOM_API_BASE = 'https://qyapi.weixin.qq.com/cgi-bin';

/** access_token 失效 / 权限类错误：继续重试无意义，应中止整轮回填 */
const ABORT_ERRCODES = new Set([40014, 42001, 48002]);

/** 非好友 / 无效 external_userid：跳过计数不中断 */
const SKIP_ERRCODES = new Set([84061, 40096, 40003]);

export type WecomErrorAction = 'abort' | 'skip' | 'fail';

/** 企微 errcode 分类：中止 / 跳过 / 记为失败 */
export function classifyWecomError(errcode: number | undefined | null): WecomErrorAction {
  if (!errcode) return 'fail';
  if (ABORT_ERRCODES.has(errcode)) return 'abort';
  if (SKIP_ERRCODES.has(errcode)) return 'skip';
  return 'fail';
}

export function isEmptyField(value: string | null | undefined): boolean {
  return value == null || value.trim() === '';
}

export interface ContactProfileTarget {
  nickname?: string | null;
  avatarUrl?: string | null;
}

export interface ExternalContactProfile {
  name?: string | null;
  avatarUrl?: string | null;
}

export interface ProfileUpdatePlan {
  nickname?: string;
  avatarUrl?: string;
}

/**
 * 计算单条联系人需要回填的字段：仅当库内为空且企微返回非空时才写。
 * 返回 null 表示无需更新（已有值不覆盖，或企微侧也无值）。
 */
export function planProfileUpdate(
  contact: ContactProfileTarget,
  profile: ExternalContactProfile,
): ProfileUpdatePlan | null {
  const plan: ProfileUpdatePlan = {};
  const name = typeof profile.name === 'string' ? profile.name.trim() : '';
  if (name && isEmptyField(contact.nickname)) plan.nickname = name;
  const avatarUrl = typeof profile.avatarUrl === 'string' ? profile.avatarUrl.trim() : '';
  if (avatarUrl && isEmptyField(contact.avatarUrl)) plan.avatarUrl = avatarUrl;
  return Object.keys(plan).length > 0 ? plan : null;
}

/** 覆盖率：有昵称 / 企微好友总数 */
export function computeCoverage(total: number, withNickname: number) {
  return {
    total,
    withNickname,
    rate: total > 0 ? ((withNickname / total) * 100).toFixed(1) : '0.0',
  };
}

/** 解析限流间隔（毫秒），非法值回退默认 100 */
export function parseDelayMs(raw: string | undefined): number {
  if (raw == null || raw.trim() === '') return 100;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 100;
}

export function isDryRun(raw: string | undefined): boolean {
  return raw === '1' || raw === 'true';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 容器内没有 .env（环境变量由容器注入），dotenv 不可用或文件缺失都不能报错
  try {
    const dotenv = require('dotenv');
    dotenv.config({ path: '../../.env' });
  } catch {
    // 忽略：环境变量已由运行时注入
  }

  const delayMs = parseDelayMs(process.env.BACKFILL_DELAY_MS);
  const dryRun = isDryRun(process.env.DRY_RUN);

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    const setting = async (key: string) =>
      (await pool.query('SELECT value FROM system_settings WHERE key = $1', [key])).rows[0]
        ?.value ?? '';
    const corpId = await setting('WX_WORK_CORP_ID');
    const secret = await setting('WX_WORK_SIDEBAR_SECRET');
    if (!corpId || !secret) {
      console.error('缺少 WX_WORK_CORP_ID / WX_WORK_SIDEBAR_SECRET（管理后台 → 平台参数）');
      process.exitCode = 1;
      return;
    }

    let tokenData: any;
    try {
      const tokenRes = await fetch(
        `${WECOM_API_BASE}/gettoken?corpid=${encodeURIComponent(corpId)}&corpsecret=${encodeURIComponent(secret)}`,
      );
      tokenData = await tokenRes.json();
    } catch (err: any) {
      console.error(`gettoken 请求失败: ${err?.message ?? err}`);
      process.exitCode = 1;
      return;
    }
    if (!tokenData?.access_token) {
      console.error(`gettoken 失败: errcode=${tokenData?.errcode} ${tokenData?.errmsg}`);
      process.exitCode = 1;
      return;
    }
    const token = tokenData.access_token as string;

    const coverage = async () => {
      const baseWhere = {
        externalUserId: { not: null },
        status: { not: 'ARCHIVED' as const },
      };
      const total = await prisma.contact.count({ where: baseWhere });
      const withNickname = await prisma.contact.count({
        where: {
          ...baseWhere,
          AND: [{ nickname: { not: null } }, { nickname: { not: '' } }],
        },
      });
      return computeCoverage(total, withNickname);
    };
    const before = await coverage();
    console.log(
      `回填前: 企微好友=${before.total} 有昵称=${before.withNickname}（${before.rate}%）`,
    );

    const pending = await prisma.contact.findMany({
      where: {
        externalUserId: { not: null },
        status: { not: 'ARCHIVED' },
        OR: [{ nickname: null }, { nickname: '' }, { avatarUrl: null }, { avatarUrl: '' }],
      },
      select: { id: true, externalUserId: true, nickname: true, avatarUrl: true },
      orderBy: { createdAt: 'asc' },
    });
    console.log(
      `待回填: ${pending.length} 个（nickname 或 avatarUrl 为空且 externalUserId 非空）${dryRun ? ' [DRY_RUN 不写库]' : ''}`,
    );

    let updated = 0;
    let wouldUpdate = 0;
    let skipped = 0;
    let failed = 0;
    let aborted = false;

    for (const c of pending) {
      try {
        const res = await fetch(
          `${WECOM_API_BASE}/externalcontact/get?access_token=${encodeURIComponent(token)}&external_userid=${encodeURIComponent(c.externalUserId!)}`,
        );
        let data: any;
        try {
          data = await res.json();
        } catch {
          failed++;
          console.warn(`  ${c.externalUserId}: 响应非 JSON（HTTP ${res.status}）`);
          await sleep(delayMs);
          continue;
        }
        if (data.errcode && data.errcode !== 0) {
          const action = classifyWecomError(data.errcode);
          if (action === 'abort') {
            console.error(
              `企微接口中止: errcode=${data.errcode} ${data.errmsg}（access_token 失效或权限不足，已中止）`,
            );
            aborted = true;
            break;
          }
          if (action === 'skip') {
            skipped++;
            // 84061 = 非外部联系人（已删除/已流失），静默跳过；其余打警告便于排查
            if (data.errcode !== 84061) {
              console.warn(`  ${c.externalUserId}: errcode=${data.errcode} ${data.errmsg}`);
            }
          } else {
            failed++;
            console.warn(`  ${c.externalUserId}: errcode=${data.errcode} ${data.errmsg}`);
          }
          await sleep(delayMs);
          continue;
        }

        const info = data.external_contact ?? {};
        const plan = planProfileUpdate(
          { nickname: c.nickname, avatarUrl: c.avatarUrl },
          {
            name: typeof info.name === 'string' ? info.name : null,
            avatarUrl: typeof info.avatar === 'string' ? info.avatar : null,
          },
        );
        if (!plan) {
          skipped++;
          await sleep(delayMs);
          continue;
        }
        if (dryRun) {
          wouldUpdate++;
          console.log(`  [DRY_RUN] ${c.externalUserId}: 将更新 ${Object.keys(plan).join('/')}`);
        } else {
          let wrote = false;
          if (plan.nickname) {
            const r = await prisma.contact.updateMany({
              where: { id: c.id, OR: [{ nickname: null }, { nickname: '' }] },
              data: { nickname: plan.nickname },
            });
            if (r.count > 0) wrote = true;
          }
          if (plan.avatarUrl) {
            const r = await prisma.contact.updateMany({
              where: { id: c.id, OR: [{ avatarUrl: null }, { avatarUrl: '' }] },
              data: { avatarUrl: plan.avatarUrl },
            });
            if (r.count > 0) wrote = true;
          }
          if (wrote) updated++;
          else skipped++;
        }
      } catch (err: any) {
        failed++;
        console.warn(`  ${c.externalUserId}: ${err?.message ?? err}`);
      }
      await sleep(delayMs);
    }

    const after = await coverage();
    if (dryRun) {
      console.log(
        `回填后（未写库）: 企微好友=${after.total} 有昵称=${after.withNickname}（${after.rate}%）｜将更新=${wouldUpdate} 跳过=${skipped} 失败=${failed}`,
      );
    } else {
      console.log(
        `回填后: 企微好友=${after.total} 有昵称=${after.withNickname}（${after.rate}%）｜本次更新=${updated} 跳过=${skipped} 失败=${failed}`,
      );
    }
    if (aborted) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('回填脚本异常:', err);
    process.exitCode = 1;
  });
}
