import { Module } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { EmployeeService } from './services/employee.service';
import { AdvisorAssignService } from './services/advisor-assign.service';
import { EmployeeController } from './rest/employee.controller';
import { AdvisorController } from './rest/advisor.controller';

/**
 * 企业员工（销售顾问）模块：管理端 tRPC CRUD + 小程序 REST。
 * - `GET /employees`：公开顾问列表（admin/后台探针用，语义已收窄）；
 * - `GET /employees/advisor`：客户专属顾问（分配式，advisor-assignment-plan Phase A）；
 * 活码与插件 config_id 生成依赖 WecomModule 的 ContactWayService。
 */
@Module({
  imports: [WecomModule],
  controllers: [EmployeeController, AdvisorController],
  providers: [EmployeeService, AdvisorAssignService],
  exports: [EmployeeService, AdvisorAssignService],
})
export class EmployeeModule {}
