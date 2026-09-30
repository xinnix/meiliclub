/**
 * AgentProfile.thinkingEnabled(null/true/false)→ LLM 请求体的 thinking 参数。
 * DeepSeek 风格：thinking.type = 'enabled' | 'disabled'；null/undefined = 不传，跟随模型默认。
 */
export function toThinkingParam(
  thinkingEnabled: boolean | null | undefined,
): { type: 'enabled' | 'disabled' } | null {
  if (thinkingEnabled === true) return { type: 'enabled' };
  if (thinkingEnabled === false) return { type: 'disabled' };
  return null;
}
