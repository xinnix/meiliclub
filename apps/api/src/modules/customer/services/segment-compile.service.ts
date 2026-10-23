import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  CustomerSegmentCompileOutputSchema,
  type CustomerSegmentCompileOutput,
  type CustomerSegmentSpec,
} from '@wesale/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { IndustryContextService } from '../../../shared/services/industry-context.service';

/**
 * 筛选维度白名单表（shared SegmentConditionSchema 文字化；改动两处同步）。
 * 每维注明数据源与限制——这是防幻觉的核心：LLM 只能输出表内 type，
 * 数据缺口（年龄/生日无数据源、抖音订单仅核销子集）显式指示写入 warnings。
 */
const DIMENSION_TABLE = `| type | 字段 | 说明与数据源限制 |
|---|---|---|
| keyword | keyword(1-50字) | 昵称/手机号模糊匹配 |
| tag | names(1-10个), match('any'\\|'all'默认any), sources(可选 CHANNEL/LIVECODE/BEHAVIOR/MANUAL) | 客户语义标签，按标签名字面匹配（无标签字典，无法枚举已有标签） |
| purchase | productKeyword(1-50字) 或 category(1-50字) 至少其一, withinDays(1-365,可选), minCount(默认1), exclude(默认false=买过) | 站内订单（已支付口径）；商品名/品类模糊匹配。仅覆盖站内订单——抖音等公域订单仅已核销子集，客户提到抖音购买时写入 warnings |
| paidAmount | minFen/maxFen(分,至少其一) | 企微侧累计消费（Contact.paidAmountFen） |
| lastActiveWithin | days(1-365), negate(默认false) | 最近活跃时间；negate=true 表示超过 N 天未活跃（沉默客户） |
| gender | value('MALE'\\|'FEMALE'\\|'UNKNOWN') | 企微档案性别，存量数据多数为 UNKNOWN（0），筛选 FEMALE/MALE 结果可能偏少 |
| pointsBalance | min/max(至少其一) | 归并小程序账号后的积分余额；未归并客户无此数据（不命中） |
| totalPaidFen | min/max(至少其一) | 归并小程序账号后的累计消费（分）；未归并客户无此数据 |
| intentLevel | values(UNKNOWN/LOW/MEDIUM/HIGH/CLOSING 数组) | 销售标注的意向度快照（会衰减，仅供参考） |
| ownerEmployeeId | employeeId(1个) | 按归属销售筛选 |
| mergeStatus | values(MERGED/CONTACT_ONLY 数组) | OneID 归并状态：MERGED=已归并小程序账号，CONTACT_ONLY=仅企微/KF 侧 |`;

/** 结构不变式（shared superRefine 文字化） */
const INVARIANTS = `- conditions 数组 1-8 条，全部为 AND 语义（无 OR/嵌套；「或」关系用数组字段表达，如 tag.names + match:'any'）
- 同一 type 至多出现 1 次
- purchase 必须给 productKeyword 或 category 至少其一
- paidAmount/pointsBalance/totalPaidFen 必须给 min/max 至少其一`;

/** 假设与降级规则（编译时确定性行为，防 LLM 编造维度） */
const ASSUMPTION_RULES = `- 模糊时间词（近期/最近/这个月）：「近期购买」默认 withinDays=30，其他模糊时间同理取 30 并写入 assumptions
- 「买过/购买过」默认已支付口径（exclude=false）；「没买过」用 exclude=true
- 客户提到年龄/生日：无任何数据源，禁止输出任何条件，写入 warnings（如「暂不支持按年龄筛选：无年龄数据」）
- 客户提到性别：用 gender 条件（提醒自己：存量性别多为 UNKNOWN）
- 客户提到抖音/公域平台购买：不支持，写入 warnings
- 客户提到具体标签名但不确定是否存在：仍按字面输出 tag 条件，并在 warnings 提示核实标签是否存在
- 一段话画像/客户偏好语义（如「对美白感兴趣」）：无语义检索维度，只能降级为 tag/purchase 匹配并写入 warnings 说明降级
- name：给分群起一个 30 字内的中文名`;

/**
 * 自然语言客户分群编译（PRD F11）：NL → 筛选 DSL。
 * LLM 只产配置不执行——产出过 CustomerSegmentCompileOutputSchema 硬校验
 * （校验-修复循环 ≤3 次），人数预览由调用方走 segment-query 执行器。
 * 范式与 pipeline_assistant 逐行同构（chatJson + zod 回喂）。
 */
@Injectable()
export class SegmentCompileService {
  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly industryContext: IndustryContextService,
  ) {}

  async compile(naturalQuery: string): Promise<CustomerSegmentCompileOutput> {
    const llm = await this.agentResolver.resolve('customer_segment');
    if (!llm.enabled) {
      throw new Error(
        'AI 分群编译场景未启用（管理后台「Agent 配置」新增 customer_segment 并启用）',
      );
    }
    if (!this.llmClient.isConfigured({ apiUrl: llm.apiUrl, apiKey: llm.apiKey })) {
      throw new Error('LLM 未配置（平台参数 LLM_API_URL/LLM_API_KEY）');
    }

    // 用量埋点：一次编译 = 一个 traceId，校验-修复循环各行以 props.attempt 区分
    const trace = {
      traceId: randomUUID(),
      sceneKey: 'customer_segment' as const,
      llmConfigId: llm.llmConfigId,
    };

    const messages = buildCompileMessages(
      naturalQuery,
      this.industryContext.getSection(),
      llm.personaPrompt,
    );

    // 校验-修复循环：1 次生成 + ≤2 轮 zod 错误回喂
    let lastIssues = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await this.llmClient.chatJson({
        messages,
        model: llm.model,
        temperature: 0.2,
        maxTokens: 1500,
        timeoutMs: 30_000,
        apiUrl: llm.apiUrl,
        apiKey: llm.apiKey,
        thinkingParam: llm.thinkingParam,
        trace: { ...trace, props: { attempt: attempt + 1 } },
      });
      const parsed = safeParseJsonObject(stripCodeFence(raw));
      const r = CustomerSegmentCompileOutputSchema.safeParse(parsed);
      if (r.success) {
        return r.data;
      }
      lastIssues = r.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('；');
      messages.push({ role: 'assistant', content: raw });
      messages.push({
        role: 'user',
        content: `你的输出未通过结构校验：${lastIssues}。请重新输出完整 JSON（{"name": "...", "spec": {"conditions": [...]}, "warnings": [...], "assumptions": [...]}），不要解释，不要输出 JSON 以外的内容。`,
      });
    }
    throw new Error(`AI 连续 3 次未生成合法筛选条件，请调整描述后重试（最后错误：${lastIssues}）`);
  }
}

/** system prompt 组装（纯函数导出供测试） */
export function buildCompileMessages(
  naturalQuery: string,
  industrySection: string,
  personaPrompt?: string,
): Array<{ role: string; content: string }> {
  const system = `你是「客户分群」的配置助手。根据运营的自然语言描述，把目标客群编译为结构化筛选条件（JSON DSL）。

## 筛选条件类型全集（封闭集，只能用这些 type）
${DIMENSION_TABLE}

## 结构不变式（硬约束，违反即校验失败）
${INVARIANTS}

## 假设与降级规则（数据查不到就明说，绝不编造条件）
${ASSUMPTION_RULES}
${industrySection ? `\n${industrySection}\n` : ''}
${personaPrompt ? `## 人设（优先遵守）\n${personaPrompt}\n` : ''}
## 输出契约
只输出一个 JSON 对象：{"name": "分群名", "spec": {"conditions": [条件数组]}, "warnings": ["数据缺口/降级说明，最多5条"], "assumptions": ["默认假设，最多5条"]}。不要输出任何其他内容。`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: naturalQuery },
  ];
}

/** 剥离 LLM 输出的 markdown 代码围栏（```json ... ```；pipeline-assistant 同款） */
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

export type { CustomerSegmentSpec };
