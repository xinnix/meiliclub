import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { StaffJwtGuard } from '../guards/staff-jwt.guard';
import { Staff } from '../staff.tokens';
import type { StaffIdentity } from '../staff.tokens';
import { StaffSettlementService } from '../services/staff-settlement.service';

/**
 * 员工端分账详情（staffapp 分账详情页数据源，item 121）：
 * GET /api/staff/settlement/ledger/:id → 单条 ProfitSharingLedger 只读详情。
 * 范围校验在 StaffSettlementService（HQ/DEALER/STORE 自有口径，不走后台权限）。
 */
@Controller('staff/settlement')
@UseGuards(StaffJwtGuard)
export class StaffSettlementController {
  constructor(private readonly staffSettlement: StaffSettlementService) {}

  @Get('ledger/:id')
  getLedgerDetail(@Staff() staff: StaffIdentity, @Param('id') id: string) {
    return this.staffSettlement.getLedgerDetailForStaff(staff, id);
  }
}
