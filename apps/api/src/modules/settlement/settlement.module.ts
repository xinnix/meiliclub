import { Module } from '@nestjs/common';
import { SettlementService } from './services/settlement.service';

/**
 * 三方分账与对账单（第 2 步批 2A，只记账不真动账）。
 * SettingsModule / PrismaModule 均为全局模块；本模块导出 SettlementService
 * 供 ProductModule / StaffModule 的订单完成与核销路径注入旁路记账。
 */
@Module({
  providers: [SettlementService],
  exports: [SettlementService],
})
export class SettlementModule {}
