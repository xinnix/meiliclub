import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ItemcodeApiError,
  ItemcodeConflictError,
  ItemcodeNetworkError,
} from './itemcode-client.service';
import { ItemcodeClaimService } from './itemcode-claim.service';

/**
 * 构造带 mock 依赖的 ItemcodeClaimService。
 * $transaction 直接以 prisma 自身充当 tx（mock 场景下等价）。
 */
function createService(config: Record<string, string> = {}) {
  const prisma: any = {
    user: { findUnique: vi.fn() },
    itemcodeClaimLedger: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(async () => []),
      create: vi.fn(),
      update: vi.fn(),
    },
    itemcodeInboxEvent: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    store: { findUnique: vi.fn(async () => null) },
    channelBinding: { findFirst: vi.fn(async () => null) },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  const client: any = {
    isEnabled: vi.fn(() => true),
    codeInspect: vi.fn(),
    codeVerify: vi.fn(),
    codeClaim: vi.fn(),
    claimGet: vi.fn(),
  };
  const points: any = {
    earn: vi.fn(),
    revokeDeduct: vi.fn(),
  };
  const events: any = { emit: vi.fn() };
  const settings: any = { get: vi.fn((key: string) => config[key]) };
  // 默认无法计算（productId 缺失/未同步）→ 走中台数额回退路径，与既有断言语义一致
  const itemcodePoints: any = {
    computeByProductId: vi.fn(async () => null),
  };
  const channelBinding: any = {
    ensureStoreSlot: vi.fn(),
  };
  const service = new ItemcodeClaimService(
    prisma,
    client,
    points,
    events,
    settings,
    itemcodePoints,
    channelBinding,
  );
  return { service, prisma, client, points, events, settings, itemcodePoints, channelBinding };
}

/** 一条 PENDING 流水行的默认形状 */
const pendingRow = (over: Record<string, unknown> = {}) => ({
  id: 'led_1',
  claimRequestId: 'req-uuid-0001',
  claimId: null,
  code: 'seg-abc',
  userId: 'u1',
  phone: '13800000000',
  status: 'PENDING',
  points: null,
  brandId: null,
  storeExternalId: null,
  storeId: null,
  attemptCount: 0,
  lastError: null,
  createdAt: new Date('2026-11-30T10:00:00Z'),
  updatedAt: new Date('2026-11-30T10:00:00Z'),
  ...over,
});

const claimOk = {
  claimId: 'claim_0001',
  brandId: 1,
  points: 100,
  productId: 501,
  soldAt: '2026-11-30 12:00:05',
  expertBonus: null,
  currentDealerId: null,
  isInStore: false,
};

/** 货已进店的核销结果（G4 扫码绑店锚点齐全） */
const claimInStore = {
  ...claimOk,
  currentDealerId: 88,
  isInStore: true,
};

const usableStore = {
  id: 's1',
  name: '罗丽芬滨江银泰店',
  status: 'ACTIVE',
  deletedAt: null,
  dealer: { externalId: 88 },
};

describe('ItemcodeClaimService.claimForUser', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService({ ITEMCODE_BRAND_ID: '1' });
    ctx.prisma.user.findUnique.mockResolvedValue({ id: 'u1', phone: '13800000000' });
    ctx.prisma.itemcodeClaimLedger.findFirst.mockResolvedValue(null);
    ctx.prisma.itemcodeClaimLedger.create.mockImplementation(({ data }: any) =>
      Promise.resolve(pendingRow({ claimRequestId: data.claimRequestId })),
    );
    ctx.prisma.itemcodeClaimLedger.findUnique.mockResolvedValue(
      pendingRow({ status: 'POSTED', points: 100 }),
    );
    ctx.client.codeClaim.mockResolvedValue(claimOk);
  });

  it('未绑定手机号 → 400（D14 领取门槛）', async () => {
    ctx.prisma.user.findUnique.mockResolvedValue({ id: 'u1', phone: null });
    await expect(ctx.service.claimForUser('u1', 'seg-abc')).rejects.toThrow(BadRequestException);
    expect(ctx.client.codeClaim).not.toHaveBeenCalled();
  });

  it('用户不存在 → 404', async () => {
    ctx.prisma.user.findUnique.mockResolvedValue(null);
    await expect(ctx.service.claimForUser('u1', 'seg-abc')).rejects.toThrow(NotFoundException);
  });

  it('领取成功：claimRequestId 先落库、入账幂等键用 claimId、流水置 POSTED、发事件', async () => {
    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(outcome.status).toBe('POSTED');
    expect(outcome.claimRequestId).toBeTruthy();
    // create（先落库）必须先于 codeClaim（后调中台）
    expect(ctx.prisma.itemcodeClaimLedger.create).toHaveBeenCalledBefore(ctx.client.codeClaim);
    expect(ctx.client.codeClaim).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'seg-abc', memberRef: 'u1', phone: '13800000000' }),
    );
    // claimRequestId 与落库值一致（复用同一幂等键）
    expect(ctx.client.codeClaim.mock.calls[0][0].claimRequestId).toBe(outcome.claimRequestId);
    expect(ctx.points.earn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: 'u1',
        delta: 100,
        idempotencyKey: 'ITEMCODE_CLAIM:claim_0001',
      }),
    );
    expect(ctx.prisma.itemcodeClaimLedger.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'led_1' },
        data: expect.objectContaining({ status: 'POSTED', points: 100 }),
      }),
    );
    expect(ctx.events.emit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'identity.code_verified',
        dedupeKey: 'code-verified:claim_0001',
      }),
    );
  });

  it('已存在活跃流水（双击/重进）→ 直接返回既有状态 + 绑定视图，不再发核销请求', async () => {
    ctx.prisma.itemcodeClaimLedger.findFirst.mockResolvedValue(
      pendingRow({ status: 'POSTED', points: 100, lastError: null }),
    );

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    // 幂等路径的 binding：changed 取流水审计列（本行无 → false），门店信息取当前 ACTIVE
    expect(outcome).toEqual({
      status: 'POSTED',
      claimRequestId: 'req-uuid-0001',
      points: 100,
      binding: { changed: false, storeId: null, storeName: null, storeStaffId: null },
    });
    expect(ctx.client.codeClaim).not.toHaveBeenCalled();
    expect(ctx.prisma.itemcodeClaimLedger.create).not.toHaveBeenCalled();
  });

  it('中台 409 冲突 → 流水 FAILED，原因透出冲突码', async () => {
    ctx.client.codeClaim.mockRejectedValue(
      new ItemcodeConflictError('CLAIMED_BY_OTHER', '该码已被其他会员领取'),
    );

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(outcome.status).toBe('FAILED');
    expect(outcome.reason).toBe('CLAIMED_BY_OTHER');
    expect(ctx.prisma.itemcodeClaimLedger.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          lastError: expect.stringContaining('CLAIMED_BY_OTHER'),
        }),
      }),
    );
    expect(ctx.points.earn).not.toHaveBeenCalled();
  });

  it('传输失败 → 流水保持 PENDING（补发任务接管），返回稍后到账', async () => {
    ctx.client.codeClaim.mockRejectedValue(new ItemcodeNetworkError('超时'));

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(outcome.status).toBe('PENDING');
    expect(ctx.points.earn).not.toHaveBeenCalled();
    expect(ctx.prisma.itemcodeClaimLedger.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastError: expect.any(String) }),
      }),
    );
    // 不能把流水置 FAILED——结果未知
    expect(ctx.prisma.itemcodeClaimLedger.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }),
    );
  });

  it('部署品牌二次校验：码品牌 ≠ 配置品牌 → 拒绝入账（BRAND_MISMATCH_LOCAL）', async () => {
    ctx.client.codeClaim.mockResolvedValue({ ...claimOk, brandId: 99 });

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(outcome.status).toBe('FAILED');
    expect(outcome.reason).toBe('BRAND_MISMATCH_LOCAL');
    expect(ctx.points.earn).not.toHaveBeenCalled();
  });
});

describe('ItemcodeClaimService.getClaimOutcome（幂等路径 binding）', () => {
  it('POSTED + 流水有门店审计列 → binding.changed=true + 当前 ACTIVE 门店信息', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeClaimLedger.findFirst.mockResolvedValue(
      pendingRow({ status: 'POSTED', points: 100, storeExternalId: 88, storeId: 's1' }),
    );
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      storeId: 's1',
      storeStaffId: 'st1',
      store: { name: '罗丽芬滨江银泰店' },
    });

    const outcome = await ctx.service.getClaimOutcome('u1', 'req-uuid-0001');

    expect(outcome.status).toBe('POSTED');
    expect(outcome.binding).toEqual({
      changed: true, // 流水审计列有值 = 该次领取曾新建/补填绑店
      storeId: 's1',
      storeName: '罗丽芬滨江银泰店',
      storeStaffId: 'st1',
    });
  });

  it('PENDING：不带 binding（引导只在成功态）', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeClaimLedger.findFirst.mockResolvedValue(pendingRow());

    const outcome = await ctx.service.getClaimOutcome('u1', 'req-uuid-0001');

    expect(outcome.status).toBe('PENDING');
    expect(outcome.binding).toBeUndefined();
  });
});

describe('ItemcodeClaimService.postClaim 绑店钩子（G4 扫码绑店）', () => {
  let ctx: ReturnType<typeof createService>;

  beforeEach(() => {
    ctx = createService({ ITEMCODE_BRAND_ID: '1' });
    ctx.prisma.user.findUnique.mockResolvedValue({ id: 'u1', phone: '13800000000' });
    ctx.prisma.itemcodeClaimLedger.findFirst.mockResolvedValue(null);
    ctx.prisma.itemcodeClaimLedger.create.mockImplementation(({ data }: any) =>
      Promise.resolve(pendingRow({ claimRequestId: data.claimRequestId })),
    );
    ctx.prisma.itemcodeClaimLedger.findUnique.mockResolvedValue(
      pendingRow({ status: 'POSTED', points: 100 }),
    );
  });

  it('货已进店且门店可用：ensureStoreSlot(ITEMCODE_SCAN) 绑店 + 流水回填审计列 + changed=true', async () => {
    ctx.client.codeClaim.mockResolvedValue(claimInStore);
    ctx.prisma.store.findUnique.mockResolvedValue(usableStore);
    ctx.channelBinding.ensureStoreSlot.mockResolvedValue({
      bindingId: 'b1',
      storeId: 's1',
      created: false,
      filled: true, // 美容师-only 行补门店槽位
    });
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      storeId: 's1',
      storeStaffId: null,
      store: { name: '罗丽芬滨江银泰店' },
    });

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(ctx.prisma.store.findUnique).toHaveBeenCalledWith({
      where: { externalId: 88 },
      select: expect.objectContaining({ status: true, deletedAt: true }),
    });
    expect(ctx.channelBinding.ensureStoreSlot).toHaveBeenCalledWith(
      ctx.prisma,
      expect.objectContaining({
        userId: 'u1',
        storeId: 's1',
        dealerExternalId: 88,
        source: 'ITEMCODE_SCAN',
      }),
    );
    // 流水审计列随核销回填（对账与幂等路径 changed 判据）
    expect(ctx.prisma.itemcodeClaimLedger.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'led_1' },
        data: expect.objectContaining({ storeExternalId: 88, storeId: 's1' }),
      }),
    );
    expect(outcome.status).toBe('POSTED');
    expect(outcome.binding).toEqual({
      changed: true,
      storeId: 's1',
      storeName: '罗丽芬滨江银泰店',
      storeStaffId: null,
    });
  });

  it('已有 ACTIVE 门店：不覆盖（created/filled 均 false），不改审计列，changed=false', async () => {
    ctx.client.codeClaim.mockResolvedValue(claimInStore);
    ctx.prisma.store.findUnique.mockResolvedValue(usableStore);
    ctx.channelBinding.ensureStoreSlot.mockResolvedValue({
      bindingId: 'b1',
      storeId: 's-other',
      created: false,
      filled: false,
    });
    ctx.prisma.channelBinding.findFirst.mockResolvedValue({
      storeId: 's-other',
      storeStaffId: 'st1',
      store: { name: '另一家店' },
    });

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(outcome.binding).toEqual({
      changed: false,
      storeId: 's-other',
      storeName: '另一家店',
      storeStaffId: 'st1', // 已绑美容师：前端不引导
    });
    // 审计列只记录「本次领取造成绑定变化」的行
    expect(ctx.prisma.itemcodeClaimLedger.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ storeId: expect.anything() }),
      }),
    );
  });

  it('isInStore=false（货在经销商/转运中）：静默跳过绑店', async () => {
    ctx.client.codeClaim.mockResolvedValue({ ...claimInStore, isInStore: false });

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(ctx.prisma.store.findUnique).not.toHaveBeenCalled();
    expect(ctx.channelBinding.ensureStoreSlot).not.toHaveBeenCalled();
    expect(outcome.status).toBe('POSTED');
    expect(outcome.binding?.changed).toBe(false);
  });

  it('currentDealerId 查无对应门店：静默跳过（新店未同步的常态）', async () => {
    ctx.client.codeClaim.mockResolvedValue(claimInStore);
    ctx.prisma.store.findUnique.mockResolvedValue(null);

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(ctx.channelBinding.ensureStoreSlot).not.toHaveBeenCalled();
    expect(outcome.status).toBe('POSTED');
    expect(outcome.binding?.changed).toBe(false);
  });

  it('门店已停用/已删：静默跳过', async () => {
    ctx.client.codeClaim.mockResolvedValue(claimInStore);
    ctx.prisma.store.findUnique.mockResolvedValue({ ...usableStore, status: 'INACTIVE' });

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(ctx.channelBinding.ensureStoreSlot).not.toHaveBeenCalled();
    expect(outcome.binding?.changed).toBe(false);
  });

  it('绑店钩子抛错：只降级 changed=false，不影响入账与响应', async () => {
    ctx.client.codeClaim.mockResolvedValue(claimInStore);
    ctx.prisma.store.findUnique.mockRejectedValue(new Error('db down'));

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(outcome.status).toBe('POSTED');
    expect(outcome.points).toBe(100);
    expect(ctx.points.earn).toHaveBeenCalled();
    expect(outcome.binding).toEqual({
      changed: false,
      storeId: null,
      storeName: null,
      storeStaffId: null,
    });
  });

  it('绑定视图读取失败：binding 整体降级省略（POSTED 正常返回）', async () => {
    ctx.client.codeClaim.mockResolvedValue(claimOk); // 无锚点 → 钩子跳过
    ctx.prisma.channelBinding.findFirst.mockRejectedValue(new Error('db down'));

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(outcome.status).toBe('POSTED');
    expect(outcome.binding).toBeUndefined();
  });
});

describe('ItemcodeClaimService.reconcilePending（补发任务）', () => {
  it('claimGet 已核销 → 补入账（补发路径跳过品牌校验）', async () => {
    const ctx = createService({ ITEMCODE_BRAND_ID: '1' });
    ctx.prisma.itemcodeClaimLedger.findMany.mockResolvedValue([
      pendingRow({ updatedAt: new Date('2026-11-30T09:00:00Z') }),
    ]);
    ctx.client.claimGet.mockResolvedValue({
      claimId: 'claim_0001',
      status: 'CLAIMED',
      points: 100,
      claimRequestId: 'req-uuid-0001',
      memberRef: 'u1',
      phone: '13800000000',
      claimedAt: '2026-11-30 12:00:05',
      revokedAt: null,
      revokeReason: null,
    });

    const posted = await ctx.service.reconcilePending(new Date('2026-11-30T12:05:00Z'));

    expect(posted).toBe(1);
    expect(ctx.client.claimGet).toHaveBeenCalledWith({ claimRequestId: 'req-uuid-0001' });
    expect(ctx.points.earn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ delta: 100, idempotencyKey: 'ITEMCODE_CLAIM:claim_0001' }),
    );
  });

  it('claimGet 已撤销（未入账）→ 直接终态 REVOKED，不扣分', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeClaimLedger.findMany.mockResolvedValue([pendingRow()]);
    ctx.client.claimGet.mockResolvedValue({
      claimId: 'claim_0001',
      status: 'REVOKED',
      points: 100,
      claimRequestId: 'req-uuid-0001',
      memberRef: 'u1',
      phone: '13800000000',
      claimedAt: '2026-11-30 12:00:05',
      revokedAt: '2026-11-30 12:10:00',
      revokeReason: '退货',
    });

    await ctx.service.reconcilePending(new Date('2026-11-30T12:15:00Z'));

    expect(ctx.points.revokeDeduct).not.toHaveBeenCalled();
    expect(ctx.prisma.itemcodeClaimLedger.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'led_1' },
        data: expect.objectContaining({ status: 'REVOKED', revokeReason: '退货' }),
      }),
    );
  });

  it('claimGet 404 → 同 claimRequestId 重发核销（幂等）并补入账', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeClaimLedger.findMany.mockResolvedValue([pendingRow()]);
    ctx.client.claimGet.mockRejectedValue(new ItemcodeApiError('码不存在', 'NOT_FOUND', 404));
    ctx.client.codeClaim.mockResolvedValue(claimOk);

    await ctx.service.reconcilePending(new Date('2026-11-30T12:15:00Z'));

    // 重发复用同一 claimRequestId
    expect(ctx.client.codeClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'seg-abc',
        claimRequestId: 'req-uuid-0001',
        memberRef: 'u1',
      }),
    );
    expect(ctx.points.earn).toHaveBeenCalled();
  });

  it('claimGet 传输失败 → attemptCount+1，本轮跳过', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeClaimLedger.findMany.mockResolvedValue([pendingRow()]);
    ctx.client.claimGet.mockRejectedValue(new ItemcodeNetworkError('超时'));

    await ctx.service.reconcilePending(new Date('2026-11-30T12:15:00Z'));

    expect(ctx.points.earn).not.toHaveBeenCalled();
    expect(ctx.prisma.itemcodeClaimLedger.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'led_1' },
        data: expect.objectContaining({ attemptCount: { increment: 1 } }),
      }),
    );
  });

  it('未启用对接 → 直接返回 0，不查不发', async () => {
    const ctx = createService();
    ctx.client.isEnabled.mockReturnValue(false);

    expect(await ctx.service.reconcilePending()).toBe(0);
    expect(ctx.prisma.itemcodeClaimLedger.findMany).not.toHaveBeenCalled();
  });
});

describe('ItemcodeClaimService.handleClaimRevokedEvent（退货撤销收件）', () => {
  const event = {
    eventId: 'evt_1',
    claimId: 'claim_0001',
    code: 'seg-abc',
    memberRef: 'u1',
    phone: '13800000000',
    points: 100,
    revokeReason: '退货单 RT1',
    occurredAt: '2026-11-30 12:30:00' as const,
  };

  it('已入账流水 → 扣回（幂等键=事件 id）+ 流水 REVOKED + 收件箱 PROCESSED', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeInboxEvent.findUnique.mockResolvedValue(null);
    ctx.prisma.itemcodeInboxEvent.create.mockResolvedValue({});
    ctx.prisma.itemcodeClaimLedger.findUnique.mockResolvedValue(
      pendingRow({ status: 'POSTED', claimId: 'claim_0001', points: 100 }),
    );

    const result = await ctx.service.handleClaimRevokedEvent(event);

    expect(result).toBe('processed');
    expect(ctx.points.revokeDeduct).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: 'u1',
        amount: 100,
        idempotencyKey: 'ITEMCODE_CLAIM_REVOKED:evt_1',
      }),
    );
    expect(ctx.prisma.itemcodeClaimLedger.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'led_1' },
        data: expect.objectContaining({ status: 'REVOKED', revokeReason: '退货单 RT1' }),
      }),
    );
    expect(ctx.prisma.itemcodeInboxEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId: 'evt_1' },
        data: expect.objectContaining({ status: 'PROCESSED' }),
      }),
    );
  });

  it('PENDING 流水（从未入账）→ 终态 REVOKED，不扣分', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeInboxEvent.findUnique.mockResolvedValue(null);
    ctx.prisma.itemcodeInboxEvent.create.mockResolvedValue({});
    ctx.prisma.itemcodeClaimLedger.findUnique.mockResolvedValue(
      pendingRow({ claimId: 'claim_0001' }),
    );

    const result = await ctx.service.handleClaimRevokedEvent(event);

    expect(result).toBe('processed');
    expect(ctx.points.revokeDeduct).not.toHaveBeenCalled();
  });

  it('本地无对应流水 → unmatched + 收件箱 FAILED 终态（不让中台重试）', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeInboxEvent.findUnique.mockResolvedValue(null);
    ctx.prisma.itemcodeInboxEvent.create.mockResolvedValue({});
    ctx.prisma.itemcodeClaimLedger.findUnique.mockResolvedValue(null);

    const result = await ctx.service.handleClaimRevokedEvent(event);

    expect(result).toBe('unmatched');
    expect(ctx.prisma.itemcodeInboxEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId: 'evt_1' },
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });

  it('eventId 已存在（重复投递）→ duplicate，不再处理', async () => {
    const ctx = createService();
    ctx.prisma.itemcodeInboxEvent.findUnique.mockResolvedValue({
      id: 'inbox_1',
      eventId: 'evt_1',
      status: 'PROCESSED',
    });

    const result = await ctx.service.handleClaimRevokedEvent(event);

    expect(result).toBe('duplicate');
    expect(ctx.prisma.itemcodeInboxEvent.create).not.toHaveBeenCalled();
    expect(ctx.points.revokeDeduct).not.toHaveBeenCalled();
  });
});
