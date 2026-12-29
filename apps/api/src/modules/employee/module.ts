import { Module, forwardRef } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { EmployeeService } from './services/employee.service';
import { AdvisorAssignService } from './services/advisor-assign.service';
import { WecomOrgSyncSchedule } from './schedule/wecom-org-sync.schedule';
import { EmployeeController } from './rest/employee.controller';
import { AdvisorController } from './rest/advisor.controller';

/**
 * 企业员工（销售顾问）模块：管理端 tRPC CRUD + 小程序 REST。
 * - `GET /employees`：公开顾问列表（admin/后台探针用，语义已收窄）；
 * - `GET /employees/advisor`：客户专属顾问（分配式，advisor-assignment-plan Phase A）；
 * 活码与插件 config_id 生成依赖 WecomModule 的 ContactWayService。
 */
@Module({
  imports: [forwardRef(() => WecomModule)],
  controllers: [EmployeeController, AdvisorController],
  // 带 @Cron 的 schedule 服务只在本 Module 声明一次（customer-profile.module.ts 先例）
  providers: [EmployeeService, AdvisorAssignService, WecomOrgSyncSchedule],
  exports: [EmployeeService, AdvisorAssignService],
})
export class EmployeeModule {}
