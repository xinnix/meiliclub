import { Injectable } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * 营销策略 CRUD（admin 配置面 + 引擎热查询）。
 * 策略状态语义：ENABLED 参与事件匹配；DISABLED/ARCHIVED 不参与（历史不补，补扫按当次查询状态匹配）。
 */
@Injectable()
export class MarketingStrategyService extends BaseService<'marketingStrategy'> {
  constructor(prisma: PrismaService) {
    super(prisma, 'marketingStrategy');
  }

  /** 引擎热查询：某事件类型命中的全部启用策略。
   * 被活码绑定的策略（welcomeLiveCodes 非空）与全局默认欢迎福利（isWelcomeDefault）均由欢迎流程
   * 同步执行（F8 欢迎福利 + 直加兜底），引擎跳过防双发。 */
  listEnabledByEventType(eventType: string) {
    return this.prisma.marketingStrategy.findMany({
      where: {
        status: 'ENABLED',
        deletedAt: null,
        triggerEventType: eventType,
        welcomeLiveCodes: { none: {} },
        isWelcomeDefault: false,
      },
      orderBy: { createdAt: 'asc' },
    });
  }
}
