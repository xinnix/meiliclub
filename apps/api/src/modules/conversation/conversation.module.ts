import { Module } from '@nestjs/common';
import { ConversationStateService } from './services/conversation-state.service';
import { KfComplianceService } from './services/kf-compliance.service';

/**
 * 会话引擎域（S2 通道内核分离）：状态机 + 输出合规等通道无关判定服务。
 * ConversationEngine 本体不在此注册——引擎依赖按通道装配
 * （KF=WechatKfModule 的 CONVERSATION_ENGINE 工厂；mall=assistant 模块），本模块只供判定服务。
 */
@Module({
  providers: [ConversationStateService, KfComplianceService],
  exports: [ConversationStateService, KfComplianceService],
})
export class ConversationModule {}
