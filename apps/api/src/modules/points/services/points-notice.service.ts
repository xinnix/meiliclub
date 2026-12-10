import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { PointsNoticePendingOutput } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * 积分到账通知单（PointsNotice，二期 item 43）：GRANT_POINTS 静默入账的「到账弹窗」
 * 承接层。写入只发生在营销引擎 earn 事务内（ledgerId unique 天然幂等，见
 * marketing-engine.executeGrantPoints）；本服务只负责用户侧两动作：
 * pending 待展示列表 / displayed 展示回执（触达语义对齐 CouponGrantService）。
 * 扫码/核销等用户主动操作的入账不建单（预期内不打扰），REST 端点挂 mall 控制器。
 */
@Injectable()
export class PointsNoticeService {
  private readonly logger = new Logger(PointsNoticeService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 我的待展示列表：touchStatus=PENDING，创建时间倒序；delta/reason 取关联积分流水 */
  async pending(userId: string): Promise<PointsNoticePendingOutput> {
    const notices = await this.prisma.pointsNotice.findMany({
      where: { ownerUserId: userId, touchStatus: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        createdAt: true,
        ledger: { select: { delta: true, reason: true } },
      },
    });
    return {
      notices: notices.map((n) => ({
        noticeId: n.id,
        delta: n.ledger.delta,
        reason: n.ledger.reason,
        createdAt: n.createdAt.toISOString(),
      })),
    };
  }

  /** 展示回执：PENDING→DISPLAYED、displayedAt 固化（幂等：已 DISPLAYED 直接回执不报错） */
  async displayed(noticeId: string, userId: string): Promise<void> {
    const notice = await this.prisma.pointsNotice.findUnique({
      where: { id: noticeId },
      select: { id: true, ownerUserId: true },
    });
    if (!notice) throw new NotFoundException('通知单不存在');
    if (notice.ownerUserId !== userId) throw new ForbiddenException('该通知不属于当前用户');
    await this.prisma.pointsNotice.updateMany({
      where: { id: notice.id, touchStatus: 'PENDING' },
      data: { touchStatus: 'DISPLAYED', displayedAt: new Date() },
    });
  }
}
