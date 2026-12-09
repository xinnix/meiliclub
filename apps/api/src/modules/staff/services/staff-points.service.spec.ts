import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@meiliclub/database';
import { OUTBOX_EVENT_TYPES, ITEMCODE_EVENT_PAYLOAD_EXAMPLES } from '@meiliclub/shared';
import { StaffPointsChangedPayloadSchema, StaffPointsService } from './staff-points.service';

/**
 * 员工积分入账/查询行为测试（D5-A）：
 * - 事件夹具 = mono 真实载荷形状（ITEMCODE_EVENT_PAYLOAD_EXAMPLES 镜像）；
 * - 幂等：credentialId 已见跳过（预检 + 唯一索引并发兜底 P2002）；
 * - 负数扣回（REVOKE）允许余额为负；totalEarned 只累加正数额；
 * - balanceAfter 连续性（EARN/REVOKE 交替链）；
 * - 账户并发首建竞争（P2002 非凭证键）重试走 update 路径；
 * - 查询只出本人（会话 identities 并集），无账户返 0+空明细。
 */

const EXAMPLE = ITEMCODE_EVENT_PAYLOAD_EXAMPLES[OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED] as {
  brandId: number;
  identityType: string;
  identityExtId: number;
  credentialId: string;
  amount: number;
  sourceType: string;
  sourceId: string;
  dealerExternalId: number;
  dealerPath: number[];
};

/** 行内 Prisma 最小桩：账户 upsert / 流水 create / 凭证 findUnique / 影子与专家字典 */
function buildPrisma(opts: { existingLedger?: { id: string } } = {}) {
  const accounts: Array<Record<string, any>> = [];
  const ledgers: Array<Record<string, any>> = [];
  const state = { failNextAccountCreate: false };

  const staffPointsLedger = {
    findUnique: vi.fn(async () => opts.existingLedger ?? null),
    create: vi.fn(async ({ data }: any) => {
      if (ledgers.some((l) => l.credentialId === data.credentialId)) {
        throw new Prisma.PrismaClientKnownRequestError('dup credential', {
          code: 'P2002',
          clientVersion: '7.2.0',
          meta: { target: ['staff_points_ledgers_credential_id_key'] },
        });
      }
      const row = { id: `led_${ledgers.length + 1}`, ...data };
      ledgers.push(row);
      return row;
    }),
    findMany: vi.fn(async () => ledgers),
    count: vi.fn(async () => ledgers.length),
  };

  const staffPointsAccount = {
    upsert: vi.fn(async ({ where, create, update }: any) => {
      const key = `${where.identityType_identityExtId.identityType}#${where.identityType_identityExtId.identityExtId}`;
      let row = accounts.find((a) => `${a.identityType}#${a.identityExtId}` === key);
      if (!row) {
        if (state.failNextAccountCreate) {
          state.failNextAccountCreate = false;
          throw new Prisma.PrismaClientKnownRequestError('dup account', {
            code: 'P2002',
            clientVersion: '7.2.0',
            meta: { target: ['staff_points_accounts_identityType_identity_ext_id_key'] },
          });
        }
        row = {
          id: `acc_${accounts.length + 1}`,
          balance: 0,
          totalEarned: 0,
          ...create,
        };
        row.balance = create.balance;
        row.totalEarned = create.totalEarned;
        accounts.push(row);
        return row;
      }
      row.balance += update.balance.increment;
      row.totalEarned += update.totalEarned.increment;
      return row;
    }),
    // 按 where.OR（identityType+identityExtId 对）过滤，模拟真实查询语义
    findMany: vi.fn(async ({ where }: any) => {
      const pairs: Array<{ identityType: string; identityExtId: number }> = where?.OR ?? [];
      if (pairs.length === 0) return accounts;
      return accounts.filter((a) =>
        pairs.some((p) => p.identityType === a.identityType && p.identityExtId === a.identityExtId),
      );
    }),
  };

  const storeStaff = {
    findUnique: vi.fn(async ({ where }: any) =>
      where.externalId === 301 ? { name: '王小丽' } : null,
    ),
  };

  const staffAccount = {
    findUnique: vi.fn(async ({ where }: any) =>
      where.id === 'acct_shadow'
        ? {
            identities: [
              { type: 'expert', extId: 301 },
              { type: 'guide', extId: 21 },
            ],
          }
        : where.id === 'acct_other'
          ? { identities: [{ type: 'expert', extId: 999 }] }
          : where.id === 'acct_none'
            ? { identities: [] }
            : null,
    ),
  };

  const prisma: any = {
    staffPointsLedger,
    staffPointsAccount,
    storeStaff,
    staffAccount,
    // 模拟 Prisma $transaction：fn 抛错时恢复账户快照（回滚增量）
    $transaction: vi.fn(async (fn: any) => {
      const snapshot = accounts.map((a) => ({ ...a }));
      try {
        return await fn(prisma);
      } catch (e) {
        accounts.length = 0;
        accounts.push(...snapshot);
        throw e;
      }
    }),
  };
  return { prisma, accounts, ledgers, state };
}

function buildService(prisma: any, giftService: any = { redeemForStaff: vi.fn() }) {
  return new StaffPointsService(prisma, giftService);
}

function payload(over: Partial<typeof EXAMPLE> = {}) {
  return StaffPointsChangedPayloadSchema.parse({ ...EXAMPLE, ...over });
}

describe('StaffPointsService.creditFromEvent', () => {
  let env: ReturnType<typeof buildPrisma>;
  let service: StaffPointsService;

  beforeEach(() => {
    env = buildPrisma();
    service = buildService(env.prisma);
  });

  it('首笔 EARN：建账户（expert 姓名补快照）+ 流水 balanceAfter=amount，totalEarned 只加正数', async () => {
    const out = await service.creditFromEvent(payload());
    expect(out.status).toBe('credited');
    expect(env.accounts).toHaveLength(1);
    expect(env.accounts[0]).toMatchObject({
      identityType: 'expert',
      identityExtId: 301,
      name: '王小丽', // channel_store_staff 字典快照
      brandId: 1,
      balance: 20,
      totalEarned: 20,
    });
    expect(env.ledgers).toHaveLength(1);
    expect(env.ledgers[0]).toMatchObject({
      type: 'EARN',
      amount: 20,
      balanceAfter: 20,
      credentialId: '555',
      sourceType: 'ACTIVATE',
      sourceId: '555',
    });
  });

  it('guide 身份：建账但姓名置空（无本地字典）', async () => {
    await service.creditFromEvent(
      payload({ identityType: 'guide', identityExtId: 21, credentialId: 'g1' }),
    );
    expect(env.accounts[0]).toMatchObject({ identityType: 'guide', name: '' });
  });

  it('CLAIM 直领（2026-12-09 补埋）：EARN 入账与 ACTIVATE 同路径，凭证幂等通用', async () => {
    const env3 = buildPrisma();
    const svc3 = buildService(env3.prisma);
    const out = await svc3.creditFromEvent(
      payload({ credentialId: '7710', amount: 5, sourceType: 'CLAIM', sourceId: '7710' }),
    );
    expect(out).toEqual({ status: 'credited' });
    expect(env3.accounts[0]).toMatchObject({ balance: 5, totalEarned: 5 });
    expect(env3.ledgers).toHaveLength(1);
    expect(env3.ledgers[0]).toMatchObject({
      type: 'EARN',
      amount: 5,
      balanceAfter: 5,
      credentialId: '7710',
      sourceType: 'CLAIM',
      sourceId: '7710',
    });
  });

  it('凭证已见（预检）→ skipped:CREDENTIAL_SEEN，不重复入账', async () => {
    const env2 = buildPrisma({ existingLedger: { id: 'led_seen' } });
    const out = await buildService(env2.prisma).creditFromEvent(payload());
    expect(out).toEqual({ status: 'skipped', reason: 'CREDENTIAL_SEEN' });
    expect(env2.accounts).toHaveLength(0);
    expect(env2.ledgers).toHaveLength(0);
  });

  it('同凭证并发重投（流水 P2002）→ skipped，账户增量随事务回滚不重复加', async () => {
    await service.creditFromEvent(payload());
    const before = env.accounts[0].balance;
    const out = await service.creditFromEvent(payload());
    expect(out).toEqual({ status: 'skipped', reason: 'CREDENTIAL_SEEN' });
    expect(env.accounts[0].balance).toBe(before);
    expect(env.ledgers).toHaveLength(1);
  });

  it('REVOKE 负数：余额可为负、totalEarned 不冲减', async () => {
    await service.creditFromEvent(payload());
    const out = await service.creditFromEvent(
      payload({ credentialId: '8823', amount: -50, sourceType: 'RETURN', sourceId: '55' }),
    );
    expect(out.status).toBe('credited');
    expect(env.accounts[0]).toMatchObject({ balance: -30, totalEarned: 20 });
    expect(env.ledgers[1]).toMatchObject({ type: 'REVOKE', amount: -50, balanceAfter: -30 });
  });

  it('balanceAfter 连续性：EARN/REVOKE 交替链每笔快照等于上笔+本笔', async () => {
    await service.creditFromEvent(payload({ credentialId: 'c1', amount: 100 }));
    await service.creditFromEvent(
      payload({ credentialId: 'c2', amount: -30, sourceType: 'RETURN' }),
    );
    await service.creditFromEvent(payload({ credentialId: 'c3', amount: 5 }));
    const chain = env.ledgers.map((l) => l.balanceAfter);
    expect(chain).toEqual([100, 70, 75]);
    expect(env.accounts[0].balance).toBe(75);
  });

  it('账户并发首建竞争（P2002 非凭证键）→ 重试走 update 路径成功', async () => {
    env.state.failNextAccountCreate = true;
    const out = await service.creditFromEvent(payload());
    expect(out.status).toBe('credited');
    expect(env.accounts).toHaveLength(1);
    expect(env.accounts[0].balance).toBe(20);
  });

  it('未知负载（schema 收口）拒绝：sourceType 值域外 / amount 非整数', () => {
    expect(
      StaffPointsChangedPayloadSchema.safeParse({ ...EXAMPLE, sourceType: 'DIRECT' }).success,
    ).toBe(false);
    expect(StaffPointsChangedPayloadSchema.safeParse({ ...EXAMPLE, amount: 1.5 }).success).toBe(
      false,
    );
    expect(
      StaffPointsChangedPayloadSchema.safeParse({ ...EXAMPLE, identityType: 'manager' }).success,
    ).toBe(false);
  });
});

describe('StaffPointsService.getSummary / listLedger（本人并集，无层级汇总）', () => {
  it('多身份取并集汇总；无账户返 0+空明细', async () => {
    const env = buildPrisma();
    const service = buildService(env.prisma);
    // 预置 301 账户（会话含 expert#301 + guide#21 并集匹配它）
    env.accounts.push({
      id: 'acc_1',
      identityType: 'expert',
      identityExtId: 301,
      name: '王小丽',
      brandId: 1,
      balance: 20,
      totalEarned: 20,
    });

    const summary = await service.getSummary({ accountId: 'acct_shadow' } as any);
    expect(summary.hasAccount).toBe(true);
    expect(summary.balance).toBe(20);
    expect(summary.accounts).toHaveLength(1);

    const empty = await service.getSummary({ accountId: 'acct_none' } as any);
    expect(empty).toMatchObject({ balance: 0, totalEarned: 0, hasAccount: false, accounts: [] });

    const noShadow = await service.getSummary({ accountId: 'acct_missing' } as any);
    expect(noShadow).toMatchObject({ balance: 0, hasAccount: false });
  });

  it('越权隔离：他人会话 identities 不含 301 → 查不到我的账户；流水只出本人账户行', async () => {
    const env = buildPrisma();
    const service = buildService(env.prisma);
    env.accounts.push({
      id: 'acc_mine',
      identityType: 'expert',
      identityExtId: 301,
      name: '王小丽',
      brandId: 1,
      balance: 20,
      totalEarned: 20,
    });
    env.ledgers.push({ id: 'led_mine', credentialId: '555' });

    // 他人会话（expert#999）：summary 空、明细空
    const otherSummary = await service.getSummary({ accountId: 'acct_other' } as any);
    expect(otherSummary.hasAccount).toBe(false);
    const otherLedger = await service.listLedger({ accountId: 'acct_other' } as any, {
      page: 1,
      pageSize: 20,
    });
    expect(otherLedger).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });

    // 本人会话拿得到自己的明细行（items 键包裹）
    const mine = await service.listLedger({ accountId: 'acct_shadow' } as any, {
      page: 1,
      pageSize: 20,
    });
    expect(mine.total).toBe(1);
    expect(mine.items[0].id).toBe('led_mine');
  });

  it('分页参数透传（page/pageSize）', async () => {
    const env = buildPrisma();
    const service = buildService(env.prisma);
    env.accounts.push({
      id: 'acc_1',
      identityType: 'expert',
      identityExtId: 301,
      name: '',
      brandId: 1,
      balance: 0,
      totalEarned: 0,
    });
    await service.listLedger({ accountId: 'acct_shadow' } as any, { page: 2, pageSize: 5 });
    expect(env.prisma.staffPointsLedger.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 5, take: 5 }),
    );
  });
});

// ─── D5-B 员工钱包兑换（身份解析 → 支付候选 → GiftService 委托）──────────────

describe('StaffPointsService.redeemGift', () => {
  const ADDRESS = {
    receiver: '张小丽',
    phone: '13800001234',
    province: '广东省',
    city: '深圳市',
    district: '南山区',
    detail: '科技园 1 栋',
  };

  function seedAccounts(env: ReturnType<typeof buildPrisma>) {
    env.accounts.push(
      {
        id: 'acc_guide',
        identityType: 'guide',
        identityExtId: 21,
        name: '',
        brandId: 1,
        balance: 500,
        totalEarned: 500,
      },
      {
        id: 'acc_expert',
        identityType: 'expert',
        identityExtId: 301,
        name: '王小丽',
        brandId: 1,
        balance: 200,
        totalEarned: 200,
      },
    );
  }

  it('支付候选 expert 优先（销售积分恒为 expert），staffExtId/地址透传 GiftService', async () => {
    const env = buildPrisma();
    seedAccounts(env);
    const giftService = { redeemForStaff: vi.fn(async () => ({ id: 'o_staff' })) };
    const service = buildService(env.prisma, giftService);

    const out = await service.redeemGift({ accountId: 'acct_shadow', staffExtId: 12 } as any, {
      giftId: 'g1',
      address: ADDRESS,
    });

    expect(out).toEqual({ id: 'o_staff' });
    expect(giftService.redeemForStaff).toHaveBeenCalledWith({
      staffExtId: 12,
      // expert 在前、guide 兜底；候选只含本人会话账户（越权面收口）
      candidates: [
        { id: 'acc_expert', identityType: 'expert' },
        { id: 'acc_guide', identityType: 'guide' },
      ],
      giftId: 'g1',
      address: ADDRESS,
    });
  });

  it('无积分账户 → 400 拒绝，不触达 GiftService', async () => {
    const env = buildPrisma();
    const giftService = { redeemForStaff: vi.fn() };
    const service = buildService(env.prisma, giftService);

    await expect(
      service.redeemGift({ accountId: 'acct_none', staffExtId: 12 } as any, {
        giftId: 'g1',
        address: ADDRESS,
      }),
    ).rejects.toThrow('暂无员工积分账户');
    expect(giftService.redeemForStaff).not.toHaveBeenCalled();
  });
});
