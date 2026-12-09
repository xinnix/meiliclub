import { Injectable, Logger } from '@nestjs/common';
import {
  StaffPerformanceDraftInputSchema,
  StaffPerformanceDraftResponseSchema,
  StaffPerformanceDraftSchema,
  type StaffPerformanceDraft,
  type StaffPerformanceDraftInput,
  type StaffPerformanceDraftResponse,
} from '@meiliclub/shared';
import { z } from 'zod';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { StaffMonoClientService } from './staff-mono-client.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import type { StaffIdentity } from '../staff.tokens';

/** 喂给模型的产品字典行数上限（mono /open/mall/query/products，size 上限 200） */
const PRODUCT_DICT_SIZE = 100;
/** 口述草稿两次机会：第一次原文，第二次把校验问题喂回去（开颜 notes 先例） */
const EXTRACT_ATTEMPTS = 2;

const DRAFT_SYSTEM_PROMPT = `你是罗丽芬员工端的业绩登记助手。员工在业绩登记页口述一段登记内容，你把它整理成结构化草稿。
只输出一个 JSON 对象，不要解释、不要 markdown 代码块。
底线：只整理口述里真实提到的内容，绝不编造；产品码是唯一登记凭据，口述和上下文里都没有就留 null，绝不猜测或拼凑。`;

/** 提取指令。产品字典一并交给模型：口述说的常是简称，产品名照抄字典全名（开颜价目先例）。 */
function draftInstruction(productNames: string[], knownCode: string, knownProduct: string): string {
  return `把这段口述整理成业绩登记草稿。只输出一行紧凑 JSON：
{"codeValue":"产品码","productName":"产品名","quantity":1,"customerName":"顾客称呼","note":"备注要点"}
字段：
- codeValue：产品码。只抄口述里念出的码或上下文已给的码，逐字照抄；没有就 null。
- productName：口述提到的产品。优先从「产品字典」里照抄全名（口述是简称时也对成全名）；字典里确实没有的才用口述原话；没提到就 null。
- quantity：口述提到的笔数，默认 1。
- customerName：口述提到的顾客称呼（如「王女士」）；没有就 null。
- note：值得核对人员知道的备注要点（≤100 字）；没有就 null。
规则：只整理口述里真实提到的内容，绝不添加。codeValue 绝不猜测。
产品字典：${productNames.length > 0 ? productNames.join('、') : '（暂无）'}${knownCode ? `\n页面已扫/预填的产品码：${knownCode}（口述未提码时可填它）` : ''}${knownProduct ? `\n页面已知产品名：${knownProduct}` : ''}`;
}

function emptyDraft(): StaffPerformanceDraft {
  return {
    codeValue: null,
    productName: null,
    quantity: null,
    customerName: null,
    note: null,
  };
}

/** 手机号红线（R4）：口述/出参里的独立 11 位手机号抹成占位（词边界，长数字码不受影响） */
const PHONE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/g;

function scrubPhone(text: string): string {
  return text.replace(PHONE_PATTERN, '[号码已隐去]');
}

/** 降级壳：空草稿 + 问题清单（AI 未启用/异常/两次都不过时交付，页面照常手动填） */
function degradedResponse(issues: string[]): StaffPerformanceDraftResponse {
  return StaffPerformanceDraftResponseSchema.parse({
    draft: emptyDraft(),
    missing: [],
    issues: issues.slice(0, 8),
    degraded: true,
  });
}

/** 模型原始输出 → 草稿（JSON.parse + zod；契约外字段被剥掉，字段可信后才组装） */
function parseDraft(raw: string, productNames: string[]): StaffPerformanceDraft {
  const draft = StaffPerformanceDraftSchema.parse(JSON.parse(raw));
  // 手机号红线：模型回显的字段不留手机号（口述里提过号码时模型可能照抄）
  draft.codeValue = draft.codeValue ? scrubPhone(draft.codeValue) : null;
  draft.productName = draft.productName ? scrubPhone(draft.productName) : null;
  draft.customerName = draft.customerName ? scrubPhone(draft.customerName) : null;
  draft.note = draft.note ? scrubPhone(draft.note) : null;
  // 产品名兜底修正：口述简称对回字典全名（名称包含即命中，开颜 confirm 先例）
  if (draft.productName && productNames.length > 0) {
    const hit = productNames.find(
      (n) => n.includes(draft.productName!) || draft.productName!.includes(n),
    );
    if (hit) draft.productName = hit;
  }
  return draft;
}

function summarizeDraft(response: StaffPerformanceDraftResponse): string {
  if (response.degraded) return '口述草稿降级（AI 未出结果），员工手动填写';
  const d = response.draft;
  return `口述草稿：码=${d.codeValue ?? '缺'} 产品=${d.productName ?? '缺'} 笔数=${d.quantity ?? 1}`;
}

/**
 * M4-C 口述业绩草稿（staff_performance_draft 场景）：口述文本 → LLM 结构化草稿，
 * **只出草稿不落库**——登记提交永远由员工在业绩登记页人工核对后走 mono 原接口
 * （POST /app/staff/bx/performance/add）。解析/校验不过把问题喂回模型重试一次；
 * 两次都不过返回 degraded 空草稿 + 问题清单（验收口径「可交付的部分草稿」，
 * 与开颜 notes 抛错不同——这里页面要能继续手动填）。
 * 手机号不进模型：上下文只有员工姓名/范围与产品字典；出参无私密字段。
 * 每次调用落一条 staff_agent_runs 审计（actions 带 draft_performance EXECUTED 行）。
 */
@Injectable()
export class StaffPerformanceDraftService {
  private readonly logger = new Logger(StaffPerformanceDraftService.name);

  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly monoClient: StaffMonoClientService,
    private readonly audit: StaffAgentAuditService,
  ) {}

  /** 口述 → 草稿（不 throw：场景未启用/模型故障都降级为 degraded 草稿，页面照常手动填） */
  async draft(
    staff: StaffIdentity,
    input: StaffPerformanceDraftInput,
  ): Promise<StaffPerformanceDraftResponse> {
    const startedAt = Date.now();
    const parsed = StaffPerformanceDraftInputSchema.parse(input);
    let status: 'SUCCESS' | 'ERROR' | 'DEGRADED' = 'SUCCESS';
    let error: string | null = null;
    let response: StaffPerformanceDraftResponse = degradedResponse([
      'AI 口述整理出现异常，请直接手动填写',
    ]);
    try {
      const resolved = await this.agentResolver.resolve('staff_performance_draft');
      if (!resolved.enabled || !resolved.apiUrl || !resolved.apiKey) {
        status = 'DEGRADED';
        response = degradedResponse(['AI 口述整理未启用，请直接手动填写']);
      } else {
        const productNames = await this.loadProductNames(staff);
        response = await this.extractWithRetry(staff, resolved, parsed, productNames);
        if (response.degraded) status = 'DEGRADED';
      }
    } catch (err) {
      status = 'ERROR';
      error = (err as Error).message;
      this.logger.warn(`[staff-performance-draft] 草稿生成异常: ${error}`);
      response = degradedResponse(['AI 口述整理出现异常，请直接手动填写']);
    } finally {
      void this.audit
        .recordRun({
          staff,
          sceneKey: 'staff_performance_draft',
          status,
          latencyMs: Date.now() - startedAt,
          toolNames: ['draft_performance'],
          resultSummary: summarizeDraft(response),
          error,
          refType: 'staffAccount',
          refId: staff.accountId,
          actions: [
            {
              toolName: 'draft_performance',
              status: 'EXECUTED',
              result: JSON.stringify(response),
            },
          ],
        })
        .catch(() => undefined);
    }
    return response;
  }

  /** mono 产品字典 → 名称清单（签名通道只读；失败降级空字典，不挡草稿） */
  private async loadProductNames(staff: StaffIdentity): Promise<string[]> {
    try {
      const page = await this.monoClient.query('products', staff.staffExtId, {
        size: PRODUCT_DICT_SIZE,
      });
      return page.rows
        .map((r) => (typeof r.name === 'string' ? r.name : ''))
        .filter((n) => n.length > 0);
    } catch (err) {
      this.logger.warn(
        `[staff-performance-draft] 产品字典拉取失败（草稿继续，产品名靠口述原话）: ${(err as Error).message}`,
      );
      return [];
    }
  }

  /** 两次机会：解析/zod 不过把问题喂回模型（第二次 prompt 带首错反馈） */
  private async extractWithRetry(
    staff: StaffIdentity,
    resolved: Awaited<ReturnType<AgentResolverService['resolve']>>,
    parsed: StaffPerformanceDraftInput,
    productNames: string[],
  ): Promise<StaffPerformanceDraftResponse> {
    const messages = [
      {
        role: 'system' as const,
        content: DRAFT_SYSTEM_PROMPT,
      },
      {
        role: 'user' as const,
        content: `${draftInstruction(productNames, parsed.code ?? '', parsed.productName ?? '')}\n\n口述内容：${scrubPhone(parsed.text.trim())}`,
      },
    ];
    let lastError = '';
    for (let attempt = 0; attempt < EXTRACT_ATTEMPTS; attempt++) {
      let raw: string;
      try {
        raw = await this.llmClient.chatJson({
          messages:
            attempt === 0
              ? messages
              : [
                  ...messages,
                  { role: 'assistant', content: '已收到' },
                  {
                    role: 'user',
                    content: `上面的输出有问题：${lastError}。请重新输出完整 JSON（紧凑单行），只整理口述里真实提到的内容，codeValue 绝不猜测。`,
                  },
                ],
          model: resolved.model,
          apiUrl: resolved.apiUrl,
          apiKey: resolved.apiKey,
          temperature: resolved.temperature ?? 0.1,
          maxTokens: 512,
          timeoutMs: 30_000,
          thinkingParam: resolved.thinkingParam,
          trace: {
            sceneKey: resolved.sceneKey,
            llmConfigId: resolved.llmConfigId ?? undefined,
            refType: 'staffAccount',
            refId: staff.accountId,
          },
        });
      } catch (err) {
        lastError = (err as Error).message.slice(0, 200);
        continue;
      }
      try {
        return this.assembleResponse(parseDraft(raw, productNames), parsed, productNames);
      } catch (err) {
        lastError =
          err instanceof z.ZodError
            ? err.issues
                .slice(0, 3)
                .map((i) => `${i.path.join('.') || '(根)'}: ${i.message}`)
                .join('; ')
            : (err as Error).message.slice(0, 200);
      }
    }
    return degradedResponse(['AI 两次都没能整理出口述草稿，请直接手动填写']);
  }

  /** 草稿组装：missing/issues 服务端按实况算（不信模型自报） */
  private assembleResponse(
    draft: StaffPerformanceDraft,
    parsed: StaffPerformanceDraftInput,
    productNames: string[],
  ): StaffPerformanceDraftResponse {
    const issues: string[] = [];
    if ((draft.quantity ?? 1) > 1) {
      issues.push(`口述提到 ${draft.quantity} 笔，一码一笔，请逐码登记`);
    }
    // 页面已扫的码优先（人工扫的为准），模型抄错也不覆盖，只提示口径
    if (parsed.code && draft.codeValue && draft.codeValue !== parsed.code) {
      issues.push(`口述码（${draft.codeValue}）与页面已扫的码（${parsed.code}）不一致，以页面为准`);
      draft.codeValue = parsed.code;
    }
    // 页面已扫码但模型没抄到（口述不会念 16 位码）：回填页面码（只填空位）
    if (!draft.codeValue && parsed.code) {
      draft.codeValue = parsed.code;
    }
    const missing: string[] = [];
    if (!draft.codeValue) missing.push('产品码：请扫码或手动输入');
    if (!draft.productName) missing.push('产品：口述未提到，扫码后由系统核对');
    if (draft.productName && productNames.length > 0 && !productNames.includes(draft.productName)) {
      issues.push(`口述产品名「${draft.productName}」未在产品库精确命中，请核对`);
    }
    return StaffPerformanceDraftResponseSchema.parse({
      draft,
      missing,
      issues,
      degraded: false,
    });
  }
}
