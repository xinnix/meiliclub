import { z } from 'zod';
import { NotFoundBusinessException } from '../../../core/exceptions';
import type { PrismaService } from '../../../prisma/prisma.service';

export const STAFF_ACCOUNT_SCOPES = ['HQ', 'DEALER', 'STORE', 'SELF'] as const;
export const STAFF_POINTS_LEDGER_TYPES = ['EARN', 'REVOKE', 'IMPORT', 'REDEEM'] as const;

export const staffAccountsQuerySchema = z
  .object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    keyword: z.string().trim().min(1).optional(),
    scope: z.enum(STAFF_ACCOUNT_SCOPES).optional(),
    role: z.string().trim().min(1).optional(),
    wecomBound: z.enum(['BOUND', 'UNBOUND']).optional(),
    isActive: z.boolean().optional(),
  })
  .optional();

export const staffPointsAccountsQuerySchema = z
  .object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    keyword: z.string().trim().min(1).optional(),
    identityType: z.enum(['expert', 'guide']).optional(),
    negativeOnly: z.boolean().optional(),
  })
  .optional();

export const staffPointsLedgersQuerySchema = z.object({
  accountId: z.string().min(1),
  type: z.enum(STAFF_POINTS_LEDGER_TYPES).optional(),
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export type StaffAccountsQueryInput = z.infer<typeof staffAccountsQuerySchema>;
export type StaffPointsAccountsQueryInput = z.infer<typeof staffPointsAccountsQuerySchema>;
export type StaffPointsLedgersQueryInput = z.infer<typeof staffPointsLedgersQuerySchema>;

function parseRoles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r): r is string => typeof r === 'string' && r.trim().length > 0);
}

function parseIdentities(raw: unknown): Array<{ type: string; extId: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ type: string; extId: number }> = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as { type?: unknown }).type === 'string' &&
      typeof (item as { extId?: unknown }).extId === 'number'
    ) {
      out.push({
        type: (item as { type: string }).type,
        extId: (item as { extId: number }).extId,
      });
    }
  }
  return out;
}

/**
 * 员工端账号状态只读查询（StaffAccount）：
 * - 隐私红线：显式 select，绝不返回 phone 字段；
 * - 排障聚焦：企微绑定状态（wecomUserid）、数据范围（scope）、所属门店/经销商外部 ID 与最近活跃时间。
 */
export async function listStaffAccounts(prisma: PrismaService, input?: StaffAccountsQueryInput) {
  const page = input?.page ?? 1;
  const pageSize = input?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  const andClauses: Record<string, unknown>[] = [];
  if (input?.scope) andClauses.push({ scope: input.scope });
  if (input?.isActive !== undefined) andClauses.push({ isActive: input.isActive });
  if (input?.role) {
    andClauses.push({ roles: { array_contains: [input.role] } });
  }
  if (input?.wecomBound === 'BOUND') {
    andClauses.push({
      AND: [{ wecomUserid: { not: null } }, { wecomUserid: { not: '' } }],
    });
  } else if (input?.wecomBound === 'UNBOUND') {
    andClauses.push({
      OR: [{ wecomUserid: null }, { wecomUserid: '' }],
    });
  }
  if (input?.keyword) {
    const kw = input.keyword;
    const orList: Record<string, unknown>[] = [
      { name: { contains: kw, mode: 'insensitive' } },
      { wecomUserid: { contains: kw, mode: 'insensitive' } },
      { dealerName: { contains: kw, mode: 'insensitive' } },
      { brandName: { contains: kw, mode: 'insensitive' } },
    ];
    if (/^\d+$/.test(kw)) {
      const num = Number(kw);
      if (Number.isSafeInteger(num)) {
        orList.push({ staffExtId: num }, { adminExtId: num }, { dealerId: num });
      }
    }
    andClauses.push({ OR: orList });
  }

  const where = andClauses.length > 0 ? { AND: andClauses } : {};

  const [rows, total, totalCount, activeCount, wecomBoundCount, wecomUnboundActiveCount] =
    await Promise.all([
      prisma.staffAccount.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ lastSeenAt: 'desc' }, { updatedAt: 'desc' }],
        select: {
          id: true,
          staffExtId: true,
          adminExtId: true,
          name: true,
          brandId: true,
          brandName: true,
          dealerId: true,
          dealerName: true,
          isStore: true,
          roles: true,
          identities: true,
          scope: true,
          isActive: true,
          wecomUserid: true,
          lastSeenAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.staffAccount.count({ where }),
      prisma.staffAccount.count(),
      prisma.staffAccount.count({ where: { isActive: true } }),
      prisma.staffAccount.count({
        where: { AND: [{ wecomUserid: { not: null } }, { wecomUserid: { not: '' } }] },
      }),
      prisma.staffAccount.count({
        where: {
          isActive: true,
          OR: [{ wecomUserid: null }, { wecomUserid: '' }],
        },
      }),
    ]);

  const items = rows.map((row) => ({
    id: row.id,
    staffUserId: row.staffExtId,
    staffExtId: row.staffExtId,
    adminExtId: row.adminExtId,
    name: row.name,
    brandId: row.brandId,
    brandName: row.brandName,
    dealerId: row.dealerId,
    dealerName: row.dealerName,
    isStore: row.isStore,
    scope: row.scope,
    roles: parseRoles(row.roles),
    identities: parseIdentities(row.identities),
    wecomUserid: row.wecomUserid,
    wecomBound: Boolean(row.wecomUserid && row.wecomUserid.trim().length > 0),
    isActive: row.isActive,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    summary: {
      totalCount,
      activeCount,
      wecomBoundCount,
      wecomUnboundActiveCount,
    },
  };
}

/**
 * 美容师积分钱包列表（StaffPointsAccount）：
 * 附带轻量批量聚合的累计扣回（REVOKE）/ 累计兑换（REDEEM）/ 流水笔数。
 */
export async function listStaffPointsAccounts(
  prisma: PrismaService,
  input?: StaffPointsAccountsQueryInput,
) {
  const page = input?.page ?? 1;
  const pageSize = input?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (input?.identityType) where.identityType = input.identityType;
  if (input?.negativeOnly) where.balance = { lt: 0 };
  if (input?.keyword) {
    const kw = input.keyword;
    const orList: Record<string, unknown>[] = [{ name: { contains: kw, mode: 'insensitive' } }];
    if (/^\d+$/.test(kw)) {
      const num = Number(kw);
      if (Number.isSafeInteger(num)) {
        orList.push({ identityExtId: num }, { brandId: num });
      }
    }
    where.OR = orList;
  }

  const [rows, total] = await Promise.all([
    prisma.staffPointsAccount.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ updatedAt: 'desc' }, { balance: 'desc' }],
      select: {
        id: true,
        identityType: true,
        identityExtId: true,
        brandId: true,
        name: true,
        balance: true,
        totalEarned: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.staffPointsAccount.count({ where }),
  ]);

  const accountIds = rows.map((r) => r.id);
  const ledgerStats =
    accountIds.length > 0
      ? await prisma.staffPointsLedger.groupBy({
          by: ['accountId', 'type'],
          where: { accountId: { in: accountIds } },
          _sum: { amount: true },
          _count: { id: true },
        })
      : [];

  const statsMap = new Map<
    string,
    { totalRevoked: number; totalRedeemed: number; totalImported: number; ledgerCount: number }
  >();
  for (const row of ledgerStats) {
    const entry = statsMap.get(row.accountId) ?? {
      totalRevoked: 0,
      totalRedeemed: 0,
      totalImported: 0,
      ledgerCount: 0,
    };
    const sum = row._sum.amount ?? 0;
    entry.ledgerCount += row._count.id;
    if (row.type === 'REVOKE') entry.totalRevoked += Math.abs(sum);
    else if (row.type === 'REDEEM') entry.totalRedeemed += Math.abs(sum);
    else if (row.type === 'IMPORT') entry.totalImported += sum;
    statsMap.set(row.accountId, entry);
  }

  const items = rows.map((row) => {
    const stat = statsMap.get(row.id) ?? {
      totalRevoked: 0,
      totalRedeemed: 0,
      totalImported: 0,
      ledgerCount: 0,
    };
    return {
      ...row,
      totalRevoked: stat.totalRevoked,
      totalRedeemed: stat.totalRedeemed,
      totalDeducted: stat.totalRevoked + stat.totalRedeemed,
      totalImported: stat.totalImported,
      ledgerCount: stat.ledgerCount,
    };
  });

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

/** 美容师积分流水明细（StaffPointsLedger） */
export async function listStaffPointsLedgers(
  prisma: PrismaService,
  input: StaffPointsLedgersQueryInput,
) {
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  const account = await prisma.staffPointsAccount.findUnique({
    where: { id: input.accountId },
    select: {
      id: true,
      identityType: true,
      identityExtId: true,
      brandId: true,
      name: true,
      balance: true,
      totalEarned: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  if (!account) {
    throw new NotFoundBusinessException('StaffPointsAccount', input.accountId);
  }

  const where: Record<string, unknown> = { accountId: input.accountId };
  if (input.type) where.type = input.type;

  const [items, total] = await Promise.all([
    prisma.staffPointsLedger.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ createdAt: 'desc' }],
      select: {
        id: true,
        accountId: true,
        type: true,
        amount: true,
        balanceAfter: true,
        credentialId: true,
        sourceType: true,
        sourceId: true,
        createdAt: true,
      },
    }),
    prisma.staffPointsLedger.count({ where }),
  ]);

  return {
    account,
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}
