import { Module, forwardRef } from '@nestjs/common';
import { SettlementService } from './services/settlement.service';
import { ProfitSharingExecutionService } from './services/profit-sharing-execution.service';
import { ProfitSharingBatchService } from './services/profit-sharing-batch.service';
import { WechatPayPartnerClientModule } from '../payment/partner-client.module';
import { NotifyModule } from '../notify/module';

/**
 * 三方分账与对账单（第 2 步批 2A 记账 + 第 3 步批 3A 连锁品牌真实分账引擎）。
 * SettingsModule / PrismaModule 均为全局模块；本模块导出 SettlementService 与
 * ProfitSharingExecutionService，供 ProductModule / StaffModule / MallModule 注入旁路记账、
 * 下单冻结门禁与退款回退联动。@Cron 仅在 ProfitSharingExecutionService 单点声明。
 */
@Module({
  // NotifyModule → WecomModule → WechatKfModule → ProductModule → SettlementModule 存在长链路回边，
  // 用 forwardRef 延迟解析，避免模块图初始化顺序导致的循环依赖 undefined。
  imports: [WechatPayPartnerClientModule, forwardRef(() => NotifyModule)],
  providers: [SettlementService, ProfitSharingExecutionService, ProfitSharingBatchService],
  exports: [SettlementService, ProfitSharingExecutionService, ProfitSharingBatchService],
})
export class SettlementModule {}
