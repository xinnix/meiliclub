import { Module } from '@nestjs/common';
import { CopilotTaskService } from './services/copilot-task.service';

/**
 * 生命周期任务域（F7 / mvp.md 步骤 5）
 * 纯领域逻辑：任务生成（发货钩子）/ 待跟进查询 / 完成 / 过期扫描。
 * 不依赖任何业务模块（Prisma/Config 均全局）——被 ProductModule（发货钩子）
 * 与 SidebarModule（侧边栏待跟进）共用，避免循环依赖。
 */
@Module({
  providers: [CopilotTaskService],
  exports: [CopilotTaskService],
})
export class TaskModule {}
