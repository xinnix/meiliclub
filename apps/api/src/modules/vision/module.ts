import { Module } from '@nestjs/common';
import { AgentResolverService } from '../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../shared/services/llm-client.service';
import { VisionExtractService } from './services/vision-extract.service';

/**
 * 视觉提取域（管线移植自开颜）：图片 → VLM → zod 契约 → 自纠。
 * 现消费方：skin（软测肤）；A-P3 仪器报告导入复用同一条管线。
 * SettingsService/Prisma 均全局，模块零业务依赖；AgentResolver/LlmClient 按先例自行 re-provide。
 */
@Module({
  providers: [VisionExtractService, AgentResolverService, LlmClientService],
  exports: [VisionExtractService],
})
export class VisionModule {}
