import { Module } from '@nestjs/common';
import { ReferralService } from './services/referral.service';
import { ReferralController } from './rest/referral.controller';

/**
 * 推荐裂变域（A-P5）：推荐码 + 归因绑定 + 防刷状态机 + 奖励事件发出。
 * 依赖图红线：不 import 任何消息发送通道（对齐 marketing 模块）——
 * 发奖物理上在营销策略引擎（referral.* 触发事件 × GRANT_POINTS），本模块只产生事件。
 * EventModule 为 @Global，EventService 注入零 import 成本。
 */
@Module({
  providers: [ReferralService],
  controllers: [ReferralController],
  exports: [ReferralService],
})
export class ReferralModule {}
