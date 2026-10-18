import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { StyleExampleService } from '../../style-training/services/style-example.service';
import { ConversationEngine } from '../../conversation/services/conversation-engine.service';
import type { ConversationAgent } from '../../conversation/types';
import { SalesLlmService } from './sales-llm.service';
import { KfAgentService, KfAgentIdentity } from './kf-agent.service';
import { KfComplianceService } from './kf-compliance.service';

/** KF 通道引擎装配入参（全部为 WechatKfService 构造器已注入的实例）；style 可选（spec 直构路径可不带） */
export interface KfConversationEngineDeps {
  agent: KfAgentService;
  kernel: SalesLlmService;
  knowledge: KnowledgeService;
  style?: StyleExampleService;
  compliance: KfComplianceService;
}

/**
 * KF 通道的会话引擎装配工厂（S2 行为等价抽取的零 spec 改动机制）：
 * Nest DI provider（WechatKfModule CONVERSATION_ENGINE 工厂）与 WechatKfService
 * spec 直构的默认路径**共用本函数**，两条构造路径逐字段同构，杜绝双路径漂移。
 */
export function createKfConversationEngine(deps: KfConversationEngineDeps): ConversationEngine {
  // 受限工具循环的通道包装：identity 形状为 SelfServiceIdentity 超集，直传
  const agent: ConversationAgent = {
    generate: (ctx, identity) =>
      deps.agent.generateReplyWithTools(ctx, identity as KfAgentIdentity),
  };
  return new ConversationEngine({
    agent,
    kernel: {
      singleGenerate: (ctx) => deps.kernel.generateReply(ctx),
      validateTransition: (current, suggested) =>
        deps.kernel.validateTransition(current, suggested),
      fallbackResponse: () => deps.kernel.getFallbackResponse(),
    },
    knowledge: deps.knowledge,
    style: deps.style,
    compliance: deps.compliance,
  });
}
