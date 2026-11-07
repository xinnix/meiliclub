import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';

/** 建议处置超时（SUGGESTED 超 N 天未确认/忽略 → EXPIRED；copilot-task 30 天降级先例的对齐物） */
export const MARKETING_SUGGEST_TTL_DAYS = 7;

/**
 * MarketingRun 查询与处置（建议队列 + 审计）。
 * 状态流转用条件 updateMany（where 带 status 前置态）保证并发下只流转一次。
 */
@Injectable()
export class MarketingRunService extends BaseService<'marketingRun'> {
  private readonly logger = new Logger(MarketingRunService.name);

  constructor(prisma: PrismaService) {
    super(prisma, 'marketingRun');
  }

  /** 侧边栏推荐 Tab：该客户待处置的兑换卡建议（TTL 内） */
  listPendingSuggestionsForContact(contactId: string) {
    const since = new Date(Date.now() - MARKETING_SUGGEST_TTL_DAYS * 24 * 60 * 60 * 1000);
    return this.prisma.marketingRun.findMany({
      where: {
        subjectType: 'CONTACT',
        subjectId: contactId,
        status: 'SUGGESTED',
        createdAt: { gte: since },
        strategy: { deletedAt: null, action: 'SUGGEST_COUPON' },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        strategy: { select: { id: true, name: true, couponTemplateId: true } },
      },
    });
  }

  /**
   * 侧边栏按 externalUserId 取建议（contact 反查口径与 sidebar-coupon.issue 一致：
   * externalUserId 优先，回落 openId；无 Contact 返回空——不阻断推荐主链路）。
   */
  async listPendingSuggestionsByExternalUserId(externalUserId: string) {
    const contact =
      (await this.prisma.contact.findUnique({ where: { externalUserId } }).catch(() => null)) ??
      (await this.prisma.contact
        .findFirst({ where: { openId: externalUserId } })
        .catch(() => null));
    if (!contact) return [];
    return this.listPendingSuggestionsForContact(contact.id);
  }

  /** 销售忽略建议（幂等：仅 SUGGESTED 可流转） */
  async dismiss(runId: string, handledBy: string): Promise<boolean> {
    const result = await this.prisma.marketingRun.updateMany({
      where: { id: runId, status: 'SUGGESTED' },
      data: { status: 'DISMISSED', handledBy, handledAt: new Date() },
    });
    return result.count > 0;
  }

  /** 发券成功回写（issue REST 侧调用；条件流转防并发双确认） */
  async confirmByCoupon(runId: string, couponId: string, handledBy: string): Promise<boolean> {
    const result = await this.prisma.marketingRun.updateMany({
      where: { id: runId, status: 'SUGGESTED' },
      data: { status: 'CONFIRMED', grantRef: couponId, handledBy, handledAt: new Date() },
    });
    return result.count > 0;
  }

  /** SUGGESTED 超时清扫：置 EXPIRED（每小时；@Cron 服务必须单模块声明防多实例重复触发） */
  @Cron('17 * * * *')
  async expireStaleSuggestions(): Promise<void> {
    try {
      const since = new Date(Date.now() - MARKETING_SUGGEST_TTL_DAYS * 24 * 60 * 60 * 1000);
      const result = await this.prisma.marketingRun.updateMany({
        where: { status: 'SUGGESTED', createdAt: { lt: since } },
        data: { status: 'EXPIRED' },
      });
      if (result.count > 0) {
        this.logger.log(`营销建议过期清扫：${result.count} 条 SUGGESTED → EXPIRED`);
      }
    } catch (err) {
      this.logger.warn(`营销建议过期清扫失败: ${(err as Error).message}`);
    }
  }
}
