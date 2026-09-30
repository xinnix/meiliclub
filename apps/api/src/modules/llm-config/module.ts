import { Module } from '@nestjs/common';
import { LlmConfigService } from './services/llm-config.service';

@Module({
  providers: [LlmConfigService],
  exports: [LlmConfigService],
})
export class LlmConfigModule {}
