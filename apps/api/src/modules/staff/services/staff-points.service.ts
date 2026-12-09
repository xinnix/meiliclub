import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { z } from 'zod';
import type { StaffPointsLedgerQuery, StaffRedeemInput } from '@meiliclub/shared';
import type { StaffIdentity } from '../staff.tokens';
import { PrismaService } from '../../../prisma/prisma.service';
import { GiftService } from '../../points/services/gift.service';

/**
 * staff.points_changed 直处理载荷收口（收件箱目录校验后的二次类型收口；
 * 契约键表两仓 SSOT：mono open_mall_contract OUTBOX_PAYLOAD_CONTRACT 一字不差）。
 * 明文手机号不在契约键内——流水不落不回传手机号（拆分方案三条红线）。
 */
export const StaffPointsChangedPayloadSchema = z.object({
  brandId: z.number().int(),
  identityType: z.enum(['guide', 'expert']),
  identityExtId: z.number().int().positive(),
  credentialId: z.string().min(1),
  amount: z.number().int(),
  sourceType: z.enum(['CLAIM', 'VERIFY', 'ACTIVATE', 'RETURN']),
  sourceId: z.string(),
  dealerExternalId: z.number().int().nullable().optional(),
  dealerPath: z.array(z.number().int()).optional(),
});
export type StaffPointsChangedPayload = z.infer<typeof StaffPointsChangedPayloadSchema>;

/** 会话 identities（staff_accounts.identities Json）解析形态 */
const STAFF_IDENTITY_PARSER = z.object({ type: z.string(), extId: z.number() });

function parseIdentities(raw: Prisma.JsonValue | null | undefined): Array<{
  type: 'guide' | 'expert';
  extId: number;
}> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ type: 'guide' | 'expert'; extId: number }> = [];
  for (const item of raw) {
    const parsed = STAFF_IDENTITY_PARSER.safeParse(item);
    if (parsed.success && (parsed.data.type === 'guide' || parsed.data.type === 'expert')) {
      out.push({ type: parsed.data.type, extId: parsed.data.extId });
    }
  }
  return out;
}

function isP2002(err: unknown): err is Prisma.PrismaClientKnownRequestError {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/**
 * 员工积分账户/流水（D5-A，拆分方案 §4.10）：销售积分唯一事实源在美丽俱乐部。
 * - 入账：一物一码 staff.points_changed 事件按 credentialId 幂等（唯一索引兜底并发），
 *   upsert 账户 + 落流水同事务；amount 允许为负（退货扣回，余额可负，N6 口径）；
 *   totalEarned 只累加正数额（累计口径=历史入账合计，扣回不冲减）。
 * - 查询：StaffJwtGuard 会话 identities[].type/extId 匹配本人账户，多身份取并集；
 *   不做店长/经销商层级汇总（拆分方案 §4.10 口径）；端点不回传手机号。
 */
@Injectable()
export class StaffPointsService {
  private readonly logger = new Logger(StaffPointsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly giftService: GiftService,
  ) {}

  /** 事件入账/扣回。credentialId 已见 → 幂等跳过（审计 reason 交收件箱落 outcome）。 */
  async creditFromEvent(
    payload: StaffPointsChangedPayload,
  ): Promise<{ status: 'credited' | 'skipped'; reason?: string }> {
    const existing = await this.prisma.staffPointsLedger.findUnique({
      where: { credentialId: payload.credentialId },
      select: { id: true },
    });
    if (existing) {
      return { status: 'skipped', reason: 'CREDENTIAL_SEEN' };
    }

    const name = await this.resolveAccountName(payload.identityType, payload.identityExtId);

    // 账户并发首建竞争（双方同走 create 路径撞 @@unique）时 upsert 退到 update 重试一次；
    // credentialId 撞唯一（并发重投）是幂等 skip，不是失败。
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const account = await tx.staffPointsAccount.upsert({
            where: {
              identityType_identityExtId: {
                identityType: payload.identityType,
                identityExtId: payload.identityExtId,
              },
            },
            create: {
              identityType: payload.identityType,
              identityExtId: payload.identityExtId,
              brandId: payload.brandId,
              name,
              balance: payload.amount,
              totalEarned: Math.max(payload.amount, 0),
            },
            update: {
              balance: { increment: payload.amount },
              totalEarned: { increment: Math.max(payload.amount, 0) },
            },
          });
          await tx.staffPointsLedger.create({
            data: {
              accountId: account.id,
              type: payload.amount < 0 ? 'REVOKE' : 'EARN',
              amount: payload.amount,
              balanceAfter: account.balance,
              credentialId: payload.credentialId,
              sourceType: payload.sourceType,
              sourceId: payload.sourceId,
            },
          });
        });
        this.logger.log(
          `员工积分入账: ${payload.identityType}#${payload.identityExtId} ${payload.amount > 0 ? '+' : ''}${payload.amount} credential=${payload.credentialId} source=${payload.sourceType}/${payload.sourceId}`,
        );
        return { status: 'credited' };
      } catch (err) {
        if (isP2002(err)) {
          const target = String((err.meta as { target?: unknown })?.target ?? '');
          if (target.includes('credential_id')) {
            return { status: 'skipped', reason: 'CREDENTIAL_SEEN' };
          }
          continue; // 账户唯一键竞争：第二次 upsert 走 update 路径
        }
        throw err;
      }
    }
    // 两次都撞账户唯一键且 ledger 未见：极端竞争，按失败交收件箱 FAILED（中台会重投，重投幂等）
    throw new Error('staff_points_account 并发首建竞争超过重试次数');
  }

  /** 本人余额+账户（多身份并集；无账户返 0+空列表） */
  async getSummary(staff: StaffIdentity): Promise<{
    balance: number;
    totalEarned: number;
    hasAccount: boolean;
    accounts: Array<{
      identityType: string;
      identityExtId: number;
      name: string;
      brandId: number;
      balance: number;
      totalEarned: number;
    }>;
  }> {
    const accounts = await this.ownAccounts(staff.accountId);
    return {
      balance: accounts.reduce((s, a) => s + a.balance, 0),
      totalEarned: accounts.reduce((s, a) => s + a.totalEarned, 0),
      hasAccount: accounts.length > 0,
      accounts: accounts.map((a) => ({
        identityType: a.identityType,
        identityExtId: a.identityExtId,
        name: a.name,
        brandId: a.brandId,
        balance: a.balance,
        totalEarned: a.totalEarned,
      })),
    };
  }

  /** 明细分页（本人账户并集，时间倒序；items 键包裹避开 TransformInterceptor 白名单） */
  async listLedger(
    staff: StaffIdentity,
    query: StaffPointsLedgerQuery,
  ): Promise<{
    items: Array<{
      id: string;
      type: string;
      amount: number;
      balanceAfter: number;
      sourceType: string | null;
      sourceId: string | null;
      createdAt: Date;
    }>;
    total: number;
    page: number;
    pageSize: number;
  }> {
    const accounts = await this.ownAccounts(staff.accountId);
    if (accounts.length === 0) {
      return { items: [], total: 0, page: query.page, pageSize: query.pageSize };
    }
    const where = { accountId: { in: accounts.map((a) => a.id) } };
    const [rows, total] = await Promise.all([
      this.prisma.staffPointsLedger.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          type: true,
          amount: true,
          balanceAfter: true,
          sourceType: true,
          sourceId: true,
          createdAt: true,
        },
      }),
      this.prisma.staffPointsLedger.count({ where }),
    ]);
    return { items: rows, total, page: query.page, pageSize: query.pageSize };
  }

  /**
   * 员工钱包兑换（D5-B）：解析本人积分账户为支付候选（expert 优先——销售积分当前
   * 恒为 expert，guide 账户兜底），委托 GiftService.redeemForStaff 走员工兑换单
   * （事务内按候选逐个条件扣减，余额校验即扣减、并发安全；回补由兑换单取消/关单
   * 按钱包分流处理）。入参不带身份键——候选只出本人会话（越权面收口同查询端点）。
   */
  async redeemGift(staff: StaffIdentity, dto: StaffRedeemInput) {
    const accounts = await this.ownAccounts(staff.accountId);
    if (accounts.length === 0) {
      throw new BadRequestException('暂无员工积分账户');
    }
    const candidates = [...accounts]
      .sort((a, b) => (a.identityType === 'expert' ? 0 : 1) - (b.identityType === 'expert' ? 0 : 1))
      .map((a) => ({ id: a.id, identityType: a.identityType }));
    return this.giftService.redeemForStaff({
      staffExtId: staff.staffExtId,
      candidates,
      giftId: dto.giftId,
      address: dto.address,
    });
  }

  /** 会话 identities[].type/extId 匹配本人账户（只出本人，无层级汇总） */
  private async ownAccounts(accountId: string) {
    const shadow = await this.prisma.staffAccount.findUnique({
      where: { id: accountId },
      select: { identities: true },
    });
    const identities = parseIdentities(shadow?.identities);
    if (identities.length === 0) return [];
    return this.prisma.staffPointsAccount.findMany({
      where: {
        OR: identities.map((i) => ({ identityType: i.type, identityExtId: i.extId })),
      },
      orderBy: [{ identityType: 'asc' }, { identityExtId: 'asc' }],
    });
  }

  /** 姓名冗余快照：expert 从一物一码字典同步的 channel_store_staff 补；guide 无本地缓存置空 */
  private async resolveAccountName(identityType: string, identityExtId: number): Promise<string> {
    if (identityType !== 'expert') return '';
    const staff = await this.prisma.storeStaff.findUnique({
      where: { externalId: identityExtId },
      select: { name: true },
    });
    return staff?.name ?? '';
  }
}
