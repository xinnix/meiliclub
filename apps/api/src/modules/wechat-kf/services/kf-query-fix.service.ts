import { Injectable, Logger } from '@nestjs/common';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService, type LlmTraceMeta } from '../../../shared/services/llm-client.service';
import { KfQueryFixResponseSchema } from '@meiliclub/shared';

/** 查询改写 prompt 骨架：多轮上下文 → 面向知识库检索的独立 query（指代消解 + 口语压缩） */
function buildQueryFixPrompt(
  history: { role: string; content: string }[],
  current: string,
): string {
  const historyLines = history
    .map((m) => `${m.role === 'user' ? '客户' : '客服'}：${m.content}`)
    .join('\n');
  return `你是电商客服的检索查询改写器。根据对话历史，把客户的最新消息改写成一条适合知识库检索的独立查询：
- 消解指代（"它/这个/上面说的"还原为具体事物）
- 去掉寒暄与情绪词，只保留信息需求
- 输出 JSON：{"query":"..."}，query 不超过 100 字，不要解释

对话历史：
${historyLines || '（无）'}

客户最新消息：${current}`;
}

/**
 * KF 检索查询改写（kf_query_fix 场景，管线 queryFix 步骤的消费方）：
 * 多轮上下文 → 独立检索 query。任何失败（未配置/超时/空 query/解析失败）都降级原文，不 throw——
 * 改写是增益步骤，失败行为必须与步骤不存在时逐字节一致（queryFix.enabled=false 的语义）。
 */
@Injectable()
export class KfQueryFixService {
  private readonly logger = new Logger(KfQueryFixService.name);

  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
  ) {}

  /**
   * @returns 改写后的检索 query；任何失败返回原文（fallback 原文由调用方语义保证，这里恒有值）
   */
  async fixQuery(
    history: { role: 'user' | 'assistant'; content: string }[],
    currentMessage: string,
    opts: { historyWindow: number; timeoutMs: number; trace?: LlmTraceMeta },
  ): Promise<string> {
    const original = currentMessage.trim();
    if (!original) return original;
    try {
      const resolved = await this.agentResolver.resolve('kf_query_fix');
      if (!resolved.apiUrl || !resolved.apiKey) {
        throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置（且场景未关联有效 LlmConfig）');
      }
      const { apiUrl, apiKey, model, thinkingParam: thinking } = resolved;

      const windowed = history.slice(-opts.historyWindow);
      const content = await this.llmClient.chatJson({
        messages: [
          {
            role: 'system',
            content: buildQueryFixPrompt(windowed.slice(0, -1), original),
          },
          // 用户角色承载当前消息（与 history 拼装解耦，改写目标是「这一条」）
          { role: 'user', content: original },
        ],
        model,
        temperature: resolved.temperature ?? 0.3,
        maxTokens: 120,
        timeoutMs: opts.timeoutMs,
        apiUrl,
        apiKey,
        thinkingParam: thinking ?? { type: 'disabled' },
        trace: { ...opts.trace, sceneKey: 'kf_query_fix', llmConfigId: resolved.llmConfigId },
      });

      const parsed = KfQueryFixResponseSchema.safeParse(JSON.parse(content));
      const query = parsed.success ? parsed.data.query.trim() : '';
      if (!query) throw new Error('改写结果为空');
      if (query !== original) {
        this.logger.log(`检索查询已改写: "${original.slice(0, 40)}" -> "${query.slice(0, 40)}"`);
      }
      return query;
    } catch (err: any) {
      this.logger.warn(`查询改写失败，降级原文: ${err.message}`);
      return original;
    }
  }
}
