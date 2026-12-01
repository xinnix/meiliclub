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
  const service = new ItemcodeClaimService(
    prisma,
    client,
    points,
    events,
    settings,
    itemcodePoints,
  );
  return { service, prisma, client, points, events, settings, itemcodePoints };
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

  it('已存在活跃流水（双击/重进）→ 直接返回既有状态，不再发核销请求', async () => {
    ctx.prisma.itemcodeClaimLedger.findFirst.mockResolvedValue(
      pendingRow({ status: 'POSTED', points: 100, lastError: null }),
    );

    const outcome = await ctx.service.claimForUser('u1', 'seg-abc');

    expect(outcome).toEqual({ status: 'POSTED', claimRequestId: 'req-uuid-0001', points: 100 });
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
