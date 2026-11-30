import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Event, MarketingStrategy } from '@meiliclub/database';
import {
  MarketingDecisionOutputSchema,
  MarketingFrequencyCapSchema,
  type MarketingDecisionOutput,
} from '@meiliclub/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { PrismaService } from '../../../prisma/prisma.service';

/** 决策出口：output 落 MarketingRun.decision；fail-closed 时 shouldGrant=false + skipReason */
export interface DecisionOutcome {
  output: MarketingDecisionOutput;
  /** AI 通道降级原因（enabled=false / LLM 缺失 / 校验失败），RULE 通道恒 undefined */
  degradedFrom?: 'ai_disabled' | 'llm_unconfigured' | 'ai_invalid_output';
}

const DECISION_SYSTEM_PROMPT = `你是「营销策略」的发放决策器。系统在业务事件发生时调用你，判断此刻是否对该客户执行一次营销发放。

## 决策红线（硬约束）
- 宁可漏发、不可滥发：证据不足、时机不对、客户状态不适合时一律 shouldGrant=false 并写明 skipReason
- 你的产出不是触达：送积分是站内资产静默入账；兑换卡建议会交给客户归属销售人工确认后才可能发出
- reason 用简洁中文（80 字内）写清判断依据，这段话销售会直接看到

## 输出契约
只输出一个 JSON 对象：{"shouldGrant": true/false, "reason": "判断依据", "suggestedMessage": "配套话术(可选,120字内)", "skipReason": "不发原因(shouldGrant=false 时必填)"}。不要输出任何其他内容。`;

/**
 * 营销决策层（F13）：RULE 直判 / AI 个体级判断。
 * AI 通道 fail-closed：场景未启用、LLM 缺失、校验-修复循环 3 次失败 → 一律不发放。
 * 范式与 segment-compile 逐行同构（chatJson + zod 回喂）。
 */
@Injectable()
export class MarketingDecisionService {
  private readonly logger = new Logger(MarketingDecisionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
  ) {}

  async decide(
    strategy: MarketingStrategy,
    event: Event,
    subjectId: string,
  ): Promise<DecisionOutcome> {
    if (strategy.decisionMode === 'RULE') {
      // M1 规则形态仅 ALWAYS：策略启用 + 事件命中 + 频控通过（引擎前置）即发放
      return {
        output: {
          shouldGrant: true,
          reason: `规则命中：事件 ${event.type} 触发策略「${strategy.name}」`,
        },
      };
    }
    return this.decideByAi(strategy, event, subjectId);
  }

  private async decideByAi(
    strategy: MarketingStrategy,
    event: Event,
    subjectId: string,
  ): Promise<DecisionOutcome> {
    const llm = await this.agentResolver.resolve('marketing_decision');
    if (!llm.enabled) {
      return {
        output: {
          shouldGrant: false,
          reason: 'AI 决策场景未启用',
          skipReason: 'marketing_decision 场景未配置或已停用（fail-closed）',
        },
        degradedFrom: 'ai_disabled',
      };
    }
    if (!this.llmClient.isConfigured({ apiUrl: llm.apiUrl, apiKey: llm.apiKey })) {
      return {
        output: {
          shouldGrant: false,
          reason: 'LLM 未配置',
          skipReason: '平台参数 LLM_API_URL/LLM_API_KEY 缺失（fail-closed）',
        },
        degradedFrom: 'llm_unconfigured',
      };
    }

    const trace = {
      traceId: randomUUID(),
      sceneKey: 'marketing_decision' as const,
      llmConfigId: llm.llmConfigId,
      refType: 'marketing_strategy',
      refId: strategy.id,
    };

    const subjectContext = await this.buildSubjectContext(strategy, subjectId);
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      {
        role: 'system',
        content: buildDecisionSystemPrompt(strategy, llm.personaPrompt),
      },
      {
        role: 'user',
        content: `事件：${event.type}\n事件载荷：${JSON.stringify(event.payload ?? {})}\n\n主体上下文：\n${subjectContext}`,
      },
    ];

    // 校验-修复循环：1 次生成 + ≤2 轮 zod 错误回喂；3 次失败 fail-closed
    let lastIssues = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      let raw: string;
      try {
        raw = await this.llmClient.chatJson({
          messages,
          model: llm.model,
          temperature: llm.temperature ?? 0.2,
          maxTokens: 800,
          timeoutMs: 30_000,
          apiUrl: llm.apiUrl,
          apiKey: llm.apiKey,
          thinkingParam: llm.thinkingParam,
          trace: { ...trace, props: { attempt: attempt + 1 } },
        });
      } catch (err) {
        const msg = (err as Error).message.slice(0, 200);
        this.logger.warn(`营销 AI 决策调用失败 strategy=${strategy.id}: ${msg}`);
        return {
          output: {
            shouldGrant: false,
            reason: 'AI 决策调用失败',
            skipReason: `LLM 调用异常（fail-closed）：${msg}`,
          },
          degradedFrom: 'ai_invalid_output',
        };
      }
      const parsed = safeParseJsonObject(stripCodeFence(raw));
      const r = MarketingDecisionOutputSchema.safeParse(parsed);
      if (r.success) {
        if (!r.data.shouldGrant && !r.data.skipReason) {
          r.data.skipReason = r.data.reason.slice(0, 200);
        }
        return { output: r.data };
      }
      lastIssues = r.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('；');
      messages.push({ role: 'assistant', content: raw });
      messages.push({
        role: 'user',
        content: `你的输出未通过结构校验：${lastIssues}。请重新输出完整 JSON（{"shouldGrant": bool, "reason": "...", "suggestedMessage": "...", "skipReason": "..."}），不要解释，不要输出 JSON 以外的内容。`,
      });
    }
    return {
      output: {
        shouldGrant: false,
        reason: 'AI 连续 3 次未生成合法决策',
        skipReason: `校验-修复循环 3 次失败（fail-closed）：${lastIssues.slice(0, 150)}`,
      },
      degradedFrom: 'ai_invalid_output',
    };
  }

  /** 主体上下文（轻量直查，不引入跨模块服务依赖；查询失败降级为占位说明） */
  private async buildSubjectContext(
    strategy: MarketingStrategy,
    subjectId: string,
  ): Promise<string> {
    const lines: string[] = [];
    try {
      if (strategy.subjectType === 'CONTACT') {
        const contact = await this.prisma.contact.findUnique({
          where: { id: subjectId },
          select: {
            nickname: true,
            gender: true,
            intentLevel: true,
            paidAmountFen: true,
            lastActiveAt: true,
            userId: true,
          },
        });
        if (contact) {
          lines.push(
            `- 企微客户：${contact.nickname ?? '(未命名)'}，意向度=${contact.intentLevel}，企微侧累计消费=${contact.paidAmountFen ?? 0} 分，最近活跃=${contact.lastActiveAt?.toISOString() ?? '未知'}，${contact.userId ? '已关联小程序账号' : '未关联小程序账号'}`,
          );
        }
      } else {
        const user = await this.prisma.user.findUnique({
          where: { id: subjectId },
          select: {
            username: true,
            nickname: true,
            pointsBalance: true,
            totalPaidFen: true,
            createdAt: true,
          },
        });
        if (user) {
          lines.push(
            `- 小程序用户：${user.nickname ?? user.username}，积分余额=${user.pointsBalance}，累计消费=${user.totalPaidFen} 分，注册于=${user.createdAt.toISOString()}`,
          );
        }
      }
    } catch (err) {
      this.logger.warn(
        `营销决策主体上下文查询失败 strategy=${strategy.id} subject=${subjectId}: ${(err as Error).message}`,
      );
    }

    // 最近行为事件（时机判断材料；截 8 条防 prompt 膨胀）
    try {
      const events = await this.prisma.event.findMany({
        where: strategy.subjectType === 'USER' ? { userId: subjectId } : { contactId: subjectId },
        orderBy: { occurredAt: 'desc' },
        take: 8,
        select: { type: true, occurredAt: true },
      });
      if (events.length) {
        lines.push(
          `- 最近事件：${events.map((e) => `${e.type}@${e.occurredAt.toISOString().slice(0, 16)}`).join('、')}`,
        );
      }
    } catch {
      // 事件查询失败不阻断决策（上下文缺失由 AI 自行谨慎判断）
    }
    if (!lines.length) lines.push('- （主体档案暂无数据）');
    return lines.join('\n');
  }
}

/** system prompt 组装（纯函数导出供测试） */
export function buildDecisionSystemPrompt(
  strategy: MarketingStrategy,
  personaPrompt?: string,
): string {
  const actionDesc =
    strategy.action === 'GRANT_POINTS'
      ? `动作：自动送 ${strategy.grantPointsAmount ?? 0} 积分（站内入账）`
      : '动作：生成「发放兑换卡」建议（销售人工确认后才会发出）';
  const capParsed = MarketingFrequencyCapSchema.nullable().safeParse(strategy.frequencyCap ?? null);
  const cap =
    capParsed.success && capParsed.data
      ? `频控：每主体 ${capParsed.data.perUserWindowDays} 天内最多 ${capParsed.data.perUserCount} 次（引擎已前置拦截，仅供参考）`
      : '频控：无';
  return [
    DECISION_SYSTEM_PROMPT,
    '',
    '## 本次策略',
    `策略名：${strategy.name}`,
    actionDesc,
    cap,
    strategy.aiPrompt ? `运营补充指令（优先遵守）：\n${strategy.aiPrompt}` : '',
    personaPrompt ? `\n## 人设（优先遵守）\n${personaPrompt}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** 剥离 LLM 输出的 markdown 代码围栏（segment-compile 同款） */
export function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const m = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  return m ? m[1].trim() : trimmed;
}

function safeParseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
