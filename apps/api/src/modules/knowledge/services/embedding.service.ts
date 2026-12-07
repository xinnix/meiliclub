import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { LlmTraceService } from '../../llm-trace/llm-trace.service';

interface EmbeddingConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  dim?: number;
}

const MAX_TEXT_LENGTH = 2000;
const BATCH_SIZE = 16;
const TIMEOUT_MS = 15000;

/**
 * Embedding 客户端 —— OpenAI 兼容 /embeddings 接口的多 provider 抽象。
 *
 * 配置链（resolveConfig）：平台参数「向量接入」（EMBEDDING_LLM_CONFIG_ID → LlmConfig 行，
 * 模型 = EMBEDDING_MODEL 留空用接入默认）优先；无效/未选回退历史全局键
 * EMBEDDING_API_URL/KEY/MODEL（deprecated，配置入口已从平台参数移除）；全空 = 纯关键词检索。
 * 仿 FileStorageService：配置改完即生效（绑定行每次解析直查，无缓存生命周期问题）。
 */
@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    /** @Optional：用量埋点（EMBEDDING 行）；缺省时静默跳过 */
    @Optional() private readonly trace?: LlmTraceService,
  ) {}

  private parseDim(): number | undefined {
    const dimRaw = this.settings.get('EMBEDDING_DIM')?.trim();
    return dimRaw ? Number.parseInt(dimRaw, 10) : undefined;
  }

  /** 解析有效配置；null = 未配置（知识库退化纯关键词检索） */
  private async resolveConfig(): Promise<EmbeddingConfig | null> {
    const boundId = this.settings.get('EMBEDDING_LLM_CONFIG_ID')?.trim();
    if (boundId) {
      const cfg = await this.prisma.llmConfig
        .findUnique({ where: { id: boundId } })
        .catch(() => null);
      if (cfg?.enabled && cfg.apiUrl && cfg.apiKey) {
        const model = this.settings.get('EMBEDDING_MODEL')?.trim() || cfg.model;
        return {
          baseUrl: cfg.apiUrl.replace(/\/+$/, ''),
          apiKey: cfg.apiKey,
          model,
          dim: this.parseDim(),
        };
      }
      this.logger.warn(
        `平台参数「向量接入」指向的 LLM 接入无效（停用或缺少地址/密钥），回退历史 EMBEDDING_* 配置: ${boundId}`,
      );
    }
    const baseUrl = this.settings.get('EMBEDDING_API_URL')?.trim();
    const apiKey = this.settings.get('EMBEDDING_API_KEY')?.trim();
    const model = this.settings.get('EMBEDDING_MODEL')?.trim();
    return baseUrl && apiKey && model
      ? { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey, model, dim: this.parseDim() }
      : null;
  }

  /** 已解析到有效配置（向量轨启用） */
  async isConfigured(): Promise<boolean> {
    return (await this.resolveConfig()) !== null;
  }

  /** 当前模型名（未配置返回 null）；知识节点用它对齐 embeddingModel */
  async getModel(): Promise<string | null> {
    return (await this.resolveConfig())?.model ?? null;
  }

  /** 批量向量化；失败抛错由调用方决定降级。整次 embed() 记一条用量（usage 顺手解析，缺省靠 chars 估算） */
  async embed(texts: string[]): Promise<number[][]> {
    const cfg = await this.resolveConfig();
    if (!cfg) throw new Error('Embedding 未配置');
    const input = texts.map((t) => (t || '').slice(0, MAX_TEXT_LENGTH));

    const startedAt = Date.now();
    let inputTokens: number | null = null;
    let errorInfo: { errorClass: string; errorMsg: string } | null = null;
    const out: number[][] = [];
    try {
      for (let i = 0; i < input.length; i += BATCH_SIZE) {
        const batch = input.slice(i, i + BATCH_SIZE);
        const res = await fetch(`${cfg.baseUrl}/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
          body: JSON.stringify({
            model: cfg.model,
            input: batch,
            ...(cfg.dim ? { dimensions: cfg.dim } : {}),
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) {
          const body = await res.text().catch(() => '');
          throw new Error(`Embedding API ${res.status}: ${body.slice(0, 200)}`);
        }
        const json: {
          data: Array<{ index: number; embedding: number[] }>;
          usage?: { prompt_tokens?: number };
        } = await res.json();
        if (typeof json.usage?.prompt_tokens === 'number') {
          inputTokens = (inputTokens ?? 0) + json.usage.prompt_tokens;
        }
        const sorted = [...json.data].sort((a, b) => a.index - b.index);
        if (sorted.length !== batch.length) throw new Error('Embedding API 返回数量不符');
        out.push(...sorted.map((d) => d.embedding));
      }
      return out;
    } catch (e) {
      const msg = (e as Error)?.message ?? String(e);
      const hm = /Embedding API (\d{3})/.exec(msg);
      errorInfo = {
        errorClass:
          (e as Error)?.name === 'TimeoutError' || /timeout/i.test(msg)
            ? 'timeout'
            : hm
              ? Number(hm[1]) < 500
                ? 'http_4xx'
                : 'http_5xx'
              : 'unknown',
        errorMsg: msg.slice(0, 200),
      };
      throw e;
    } finally {
      this.trace?.record({
        sceneKey: 'knowledge_embedding',
        callType: 'EMBEDDING',
        model: cfg.model,
        status: errorInfo ? 'ERROR' : 'SUCCESS',
        inputTokens,
        promptChars: input.reduce((n, t) => n + t.length, 0),
        latencyMs: Date.now() - startedAt,
        refType: 'knowledge',
        ...(errorInfo ?? {}),
      });
    }
  }
}
