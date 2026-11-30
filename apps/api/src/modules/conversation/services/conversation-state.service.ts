import { Injectable } from '@nestjs/common';
import type { SessionState } from '@meiliclub/shared';

/**
 * 会话销售状态机的通道无关部分（自 wechat-kf/sales-llm.service 平移）：
 * VALID_TRANSITIONS 白名单 + validateTransition 收敛。
 * 协议保留区（PRD P1）：状态机表硬编码，不随场景配置——通道内核共享同一张表。
 *
 * 纯函数导出供 sales-llm 直接委托（不改其构造签名，保住既有 spec 直构）；
 * 可注入包装供无 SalesLlmService 依赖的通道（mall kernel）消费。
 */
const VALID_TRANSITIONS: Record<SessionState, Set<SessionState>> = {
  GREETING: new Set(['GREETING', 'NEEDS_DISCOVERY', 'ESCALATED']),
  NEEDS_DISCOVERY: new Set(['NEEDS_DISCOVERY', 'PRODUCT_MATCH', 'ESCALATED']),
  PRODUCT_MATCH: new Set(['PRODUCT_MATCH', 'OBJECTION_HANDLING', 'CLOSING', 'ESCALATED']),
  OBJECTION_HANDLING: new Set(['OBJECTION_HANDLING', 'PRODUCT_MATCH', 'CLOSING', 'ESCALATED']),
  CLOSING: new Set(['CLOSING', 'CONVERTED', 'OBJECTION_HANDLING', 'ESCALATED']),
  CONVERTED: new Set(['CONVERTED']),
  ESCALATED: new Set(['ESCALATED']),
  TIMED_OUT: new Set(['TIMED_OUT']),
};

/** 状态转换白名单校验（非法建议落回当前状态） */
export function validateSessionTransition(current: string, suggested: string): string {
  const allowed = VALID_TRANSITIONS[current as SessionState];
  if (!allowed) return current;
  return allowed.has(suggested as SessionState) ? suggested : current;
}

@Injectable()
export class ConversationStateService {
  validateTransition(current: string, suggested: string): string {
    return validateSessionTransition(current, suggested);
  }
}
