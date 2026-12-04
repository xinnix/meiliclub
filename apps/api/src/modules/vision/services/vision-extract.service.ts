import { Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import type { AgentProfileSceneKey } from '@meiliclub/shared';
import { ZodError } from 'zod';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import type { LlmMessageContent } from '../../../shared/services/llm-client.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';

/** 视觉场景键（以 _vision 结尾的那几个；场景配置在 AgentProfile） */
export type VisionSceneKey = Extract<AgentProfileSceneKey, `${string}_vision`>;

export type VisionExtractFailReason = 'NOT_CONFIGURED' | 'CALL_FAILED' | 'INVALID_OUTPUT';

export class VisionExtractError extends Error {
  constructor(
    message: string,
    readonly reason: VisionExtractFailReason,
  ) {
    super(message);
    this.name = 'VisionExtractError';
  }
}

/** 一次「图片 → 结构化草稿」请求 */
export interface VisionExtractRequest<T> {
  sceneKey: VisionSceneKey;
  systemPrompt: string;
  /** 与图片同一条 user 消息里的文字指令 */
  instruction: string;
  image: { dataUri: string };
  /** 输出契约；失败时自纠重试一次 */
  schema: z.ZodType<T>;
  maxTokens: number;
  timeoutMs: number;
  /** 自纠指令：把问题喂回模型 */
  repairInstruction: (problem: string) => string;
  trace: { refType: string; refId: string };
}

export interface VisionExtractResult<T> {
  data: T;
  /** 实际尝试次数（1 = 一次成功） */
  attempts: number;
  ms: number;
}

function describeProblem(err: unknown): string {
  if (err instanceof ZodError) {
    return err.issues
      .slice(0, 3)
      .map((i) => `${i.path.map(String).join('.') || '(根)'}: ${i.message}`)
      .join('; ');
  }
  if (err instanceof SyntaxError) return '输出不是合法 JSON（可能被截断）';
  return (err as Error)?.message ?? String(err);
}

/**
 * 视觉提取服务（管线移植自开颜）：图片 → VLM → zod 契约 → 失败自纠一次。
 * 业务 prompt 与契约由调用方给；连接与模型走 AgentResolver 的场景配置
 * （视觉场景需在「AI 配置」关联支持图片的模型接入）。
 */
@Injectable()
export class VisionExtractService {
  private readonly logger = new Logger(VisionExtractService.name);

  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
  ) {}

  async extract<T>(req: VisionExtractRequest<T>): Promise<VisionExtractResult<T>> {
    const started = Date.now();
    const resolved = await this.agentResolver.resolve(req.sceneKey);
    if (!resolved.enabled || !resolved.apiUrl || !resolved.apiKey) {
      throw new VisionExtractError(
        '视觉识别未启用：请在后台「AI 配置」启用该场景并关联支持图片的模型接入',
        'NOT_CONFIGURED',
      );
    }

    const trace = {
      sceneKey: resolved.sceneKey,
      llmConfigId: resolved.llmConfigId,
      refType: req.trace.refType,
      refId: req.trace.refId,
    };
    const parts: Exclude<LlmMessageContent, string> = [
      { type: 'image_url', image_url: { url: req.image.dataUri } },
      { type: 'text', text: req.instruction },
    ];
    const messages: Array<{ role: string; content: LlmMessageContent }> = [
      { role: 'system', content: req.systemPrompt },
      { role: 'user', content: parts },
    ];

    let responseFormat = true;
    let attempts = 0;
    let lastProblem = '未知问题';

    while (attempts < 2) {
      attempts++;
      let text: string;
      try {
        text = await this.llmClient.chatVisionJson({
          messages,
          model: resolved.model,
          apiUrl: resolved.apiUrl,
          apiKey: resolved.apiKey,
          temperature: resolved.temperature ?? 0.1,
          maxTokens: req.maxTokens,
          timeoutMs: req.timeoutMs,
          responseFormat,
          trace,
        });
      } catch (err) {
        const message = (err as Error).message;
        // 端点不认 response_format（4xx）：去掉重试，不计入自纠次数
        if (responseFormat && /^LLM API error: 4\d\d/.test(message)) {
          this.logger.warn(`[vision] ${req.sceneKey} response_format 被拒绝，改用 prompt 约定重试`);
          responseFormat = false;
          attempts--;
          continue;
        }
        throw new VisionExtractError(`视觉识别调用失败：${message}`, 'CALL_FAILED');
      }

      try {
        const data = req.schema.parse(JSON.parse(text));
        return { data, attempts, ms: Date.now() - started };
      } catch (err) {
        lastProblem = describeProblem(err);
        this.logger.warn(`[vision] ${req.sceneKey} 第 ${attempts} 次输出不合约: ${lastProblem}`);
        if (attempts >= 2) break;
        messages.push(
          { role: 'assistant', content: text.slice(-6000) },
          { role: 'user', content: req.repairInstruction(lastProblem) },
        );
      }
    }

    throw new VisionExtractError(`视觉识别结果不合约：${lastProblem}`, 'INVALID_OUTPUT');
  }
}
