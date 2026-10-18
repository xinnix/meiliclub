import { Module } from '@nestjs/common';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { StyleTrainingService } from './services/style-training.service';
import { StyleExampleService } from './services/style-example.service';

/**
 * 语气风格学习域（商家级 Persona 资产，PRD F5 增强）：
 * 历史聊天导入 → style_analysis 场景提炼 → 管理端确认 → kf_reception 接待 few-shot 注入。
 * 不依赖任何业务模块（Prisma/Settings 均全局）——被 WechatKfModule（检索注入消费）、
 * trpc 路由层共用，避免循环依赖；StyleTrainingService 带 @Cron（孤儿批次清扫），
 * 必须单次声明（多模块重复 providers 会多实例多次触发）。
 */
@Module({
  providers: [StyleTrainingService, StyleExampleService, AgentResolverService, LlmClientService],
  exports: [StyleTrainingService, StyleExampleService],
})
export class StyleTrainingModule {}
