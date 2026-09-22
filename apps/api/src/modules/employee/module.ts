import { Module } from '@nestjs/common';
import { WecomModule } from '../wecom/module';
import { EmployeeService } from './services/employee.service';
import { EmployeeController } from './rest/employee.controller';

/**
 * 企业员工（销售顾问）模块：管理端 tRPC CRUD + 小程序 REST 列表。
 * 活码生成依赖 WecomModule 的 ContactWayService。
 */
@Module({
  imports: [WecomModule],
  controllers: [EmployeeController],
  providers: [EmployeeService],
  exports: [EmployeeService],
})
export class EmployeeModule {}
