import { Injectable, Logger } from '@nestjs/common';
import { scrubWechatPlaceholder, type AgentProfileSceneKey } from '@meiliclub/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import type { StaffIdentity } from '../staff.tokens';

export interface StaffAiTextResult {
  text: string;
  /** true = 模型不可用/未启用/异常，走了模板兜底 */
  degraded: boolean;
}

/**
 * 员工端文本生成（早报 staff_today / 回访话术 staff_script / 晚间日报 staff_daily_report）：
 * 场景解析 → LLM 单次 chat → 失败/未启用/空输出退模板文案（拆分方案 §4.8）。
 * 每次调用落一条 staff_agent_runs 审计（§4.5）；不手写 agent loop。
 */
@Injectable()
export class StaffAiTextService {
  private readonly logger = new Logger(StaffAiTextService.name);

  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly audit: StaffAgentAuditService,
  ) {}

  async generate(opts: {
    sceneKey: Extract<AgentProfileSceneKey, 'staff_today' | 'staff_script' | 'staff_daily_report'>;
    staff: StaffIdentity;
    systemPrompt: string;
    userContent: string;
    fallbackText: string;
    refType?: string;
    refId?: string;
  }): Promise<StaffAiTextResult> {
    const startedAt = Date.now();
    let status: 'SUCCESS' | 'ERROR' | 'DEGRADED' = 'SUCCESS';
    let error: string | null = null;
    // 护栏：历史任务标题等输入可能残留 wx_<openid> 占位，进模型上下文与出口文案前统一清洗
    const userContent = scrubWechatPlaceholder(opts.userContent);
    const fallbackText = scrubWechatPlaceholder(opts.fallbackText);
    try {
      const resolved = await this.agentResolver.resolve(opts.sceneKey);
      // AgentProfile 缺失/停用（enabled=false）但全局默认连接（apiUrl/apiKey）可用时仍调用模型；
      // 仅完全无连接、调用抛错或空输出才降级走模板。
      if (!resolved.apiUrl || !resolved.apiKey) {
        status = 'DEGRADED';
        return { text: fallbackText, degraded: true };
      }
      const raw = await this.llmClient.chat({
        systemPrompt: opts.systemPrompt,
        userContent,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        model: resolved.model,
        temperature: resolved.temperature ?? 0.5,
        maxTokens: 512,
        timeoutMs: 15_000,
        thinkingParam: resolved.thinkingParam,
        trace: {
          sceneKey: opts.sceneKey,
          llmConfigId: resolved.llmConfigId ?? undefined,
          refType: opts.refType ?? 'staffAccount',
          refId: opts.refId ?? opts.staff.accountId,
        },
      });
      const text = scrubWechatPlaceholder(raw?.trim() ?? '');
      if (!text) {
        status = 'DEGRADED';
        return { text: fallbackText, degraded: true };
      }
      return { text, degraded: false };
    } catch (err) {
      status = 'ERROR';
      error = (err as Error).message;
      this.logger.warn(`[staff-ai] ${opts.sceneKey} 生成失败，退模板: ${error}`);
      return { text: fallbackText, degraded: true };
    } finally {
      void this.audit
        .recordRun({
          staff: opts.staff,
          sceneKey: opts.sceneKey,
          status,
          latencyMs: Date.now() - startedAt,
          resultSummary: null,
          error,
          refType: opts.refType ?? 'staffAccount',
          refId: opts.refId ?? opts.staff.accountId,
        })
        .catch(() => undefined);
    }
  }
}
