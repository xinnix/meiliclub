import { Injectable } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * AI 场景身份配置（统一 AI 配置中心）。
 * sceneKey 寻址：kf_reception / welcome_msg（shared AgentProfileSceneKeySchema）。
 */
@Injectable()
export class AgentProfileService extends BaseService<'agentProfile'> {
  constructor(prisma: PrismaService) {
    super(prisma, 'agentProfile');
  }
}
