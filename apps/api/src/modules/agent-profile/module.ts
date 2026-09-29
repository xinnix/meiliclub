import { Module } from '@nestjs/common';
import { AgentProfileService } from './services/agent-profile.service';

@Module({
  providers: [AgentProfileService],
  exports: [AgentProfileService],
})
export class AgentProfileModule {}
