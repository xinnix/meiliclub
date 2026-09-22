import { Controller, Get } from '@nestjs/common';
import { EmployeeService } from '../services/employee.service';

/**
 * 销售顾问浏览（公开端点，游客可看）：与 /gifts、/products/active 对称。
 * qrUrl 为企微「联系我」活码，缺失时由服务端 lazy 生成（失败降级为无码）。
 */
@Controller('employees')
export class EmployeeController {
  constructor(private readonly employeeService: EmployeeService) {}

  @Get()
  list() {
    return this.employeeService.listForMiniapp();
  }
}
