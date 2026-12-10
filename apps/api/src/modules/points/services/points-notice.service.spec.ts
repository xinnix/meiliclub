import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PointsNoticeService } from './points-notice.service';

function buildPrisma() {
  return {
    pointsNotice: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

describe('PointsNoticeService 积分到账通知（二期 item 43）', () => {
  it('pending：只查本人 PENDING、创建时间倒序；delta/reason 取关联积分流水', async () => {
    const prisma = buildPrisma();
    prisma.pointsNotice.findMany.mockResolvedValue([
      {
        id: 'n1',
        createdAt: new Date('2026-12-10T08:00:00Z'),
        ledger: { delta: 100, reason: '营销策略：测肤送分' },
      },
    ]);
    const svc = new PointsNoticeService(prisma as any);
    const out = await svc.pending('u1');
    expect(prisma.pointsNotice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ownerUserId: 'u1', touchStatus: 'PENDING' },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(out.notices).toEqual([
      {
        noticeId: 'n1',
        delta: 100,
        reason: '营销策略：测肤送分',
        createdAt: '2026-12-10T08:00:00.000Z',
      },
    ]);
  });

  it('displayed：PENDING→DISPLAYED、displayedAt 固化', async () => {
    const prisma = buildPrisma();
    prisma.pointsNotice.findUnique.mockResolvedValue({ id: 'n1', ownerUserId: 'u1' });
    const svc = new PointsNoticeService(prisma as any);
    await svc.displayed('n1', 'u1');
    expect(prisma.pointsNotice.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', touchStatus: 'PENDING' },
      data: { touchStatus: 'DISPLAYED', displayedAt: expect.any(Date) },
    });
  });

  it('displayed 幂等：已 DISPLAYED 重复回执不报错（where PENDING 条件兜底）', async () => {
    const prisma = buildPrisma();
    prisma.pointsNotice.findUnique.mockResolvedValue({ id: 'n1', ownerUserId: 'u1' });
    const svc = new PointsNoticeService(prisma as any);
    await expect(svc.displayed('n1', 'u1')).resolves.toBeUndefined();
  });

  it('displayed owner 校验：非本人拒绝', async () => {
    const prisma = buildPrisma();
    prisma.pointsNotice.findUnique.mockResolvedValue({ id: 'n1', ownerUserId: 'u1' });
    const svc = new PointsNoticeService(prisma as any);
    await expect(svc.displayed('n1', 'u2')).rejects.toThrow(ForbiddenException);
    expect(prisma.pointsNotice.updateMany).not.toHaveBeenCalled();
  });

  it('displayed 通知单不存在 → NotFound', async () => {
    const prisma = buildPrisma();
    prisma.pointsNotice.findUnique.mockResolvedValue(null);
    const svc = new PointsNoticeService(prisma as any);
    await expect(svc.displayed('nope', 'u1')).rejects.toThrow(NotFoundException);
  });
});
