import { Module } from '@nestjs/common';
import { ServiceDeskModule } from '../service-desk/module';
import { CopilotTaskService } from './services/copilot-task.service';

/**
 * 生命周期任务域（F7 / mvp.md 步骤 5）
 * 纯领域逻辑：任务生成（发货钩子）/ 待跟进查询 / 完成 / 过期扫描。
 * 依赖 ServiceDeskModule（任务完成派生 C 端顾问服务动态，单向）——
 * 被 ProductModule（发货钩子）与 SidebarModule（侧边栏待跟进）共用，无循环依赖。
 */
@Module({
  imports: [ServiceDeskModule],
  providers: [CopilotTaskService],
  exports: [CopilotTaskService],
})
export class TaskModule {}
