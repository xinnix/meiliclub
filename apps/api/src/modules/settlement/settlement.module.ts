import { Module } from '@nestjs/common';
import { SettlementService } from './services/settlement.service';
import { ProfitSharingExecutionService } from './services/profit-sharing-execution.service';
import { WechatPayPartnerClientModule } from '../payment/partner-client.module';

/**
 * 三方分账与对账单（第 2 步批 2A 记账 + 第 3 步批 3A 连锁品牌真实分账引擎）。
 * SettingsModule / PrismaModule 均为全局模块；本模块导出 SettlementService 与
 * ProfitSharingExecutionService，供 ProductModule / StaffModule / MallModule 注入旁路记账、
 * 下单冻结门禁与退款回退联动。@Cron 仅在 ProfitSharingExecutionService 单点声明。
 */
@Module({
  imports: [WechatPayPartnerClientModule],
  providers: [SettlementService, ProfitSharingExecutionService],
  exports: [SettlementService, ProfitSharingExecutionService],
})
export class SettlementModule {}
