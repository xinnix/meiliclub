import { Injectable } from '@nestjs/common';
import { SettingsService } from '../../modules/settings/settings.service';

export interface LlmChatParams {
  systemPrompt: string;
  userContent: string;
  /** AgentProfile.llmModel 覆盖；缺省用全局 LLM_MODEL ?? 'deepseek-chat' */
  model?: string;
  /** AgentProfile.llmTemperature 覆盖 */
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

/**
 * 共享 LLM 单次调用客户端（OpenAI 兼容 /chat/completions）。
 * 基础设施配置读平台参数（LLM_API_URL / LLM_API_KEY / LLM_MODEL），
 * 场景差异（人设/模型/温度）由 AgentProfile 覆盖后经参数传入。
 * 调用失败 throw，由调用方决定降级策略。
 */
@Injectable()
export class LlmClientService {
  constructor(private readonly settings: SettingsService) {}

  isConfigured(): boolean {
    return Boolean(this.settings.get('LLM_API_URL') && this.settings.get('LLM_API_KEY'));
  }

  async chat(params: LlmChatParams): Promise<string> {
    const apiUrl = this.settings.get('LLM_API_URL');
    const apiKey = this.settings.get('LLM_API_KEY');
    if (!apiUrl || !apiKey) {
      throw new Error('LLM_API_URL 或 LLM_API_KEY 未配置');
    }
    const model = params.model || this.settings.get('LLM_MODEL') || 'deepseek-chat';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 15_000);

    try {
      const response = await fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userContent },
          ],
          temperature: params.temperature ?? 0.7,
          max_tokens: params.maxTokens ?? 1024,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`LLM API error: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('LLM 返回空内容');
      }
      return content;
    } finally {
      clearTimeout(timeout);
    }
  }
}
