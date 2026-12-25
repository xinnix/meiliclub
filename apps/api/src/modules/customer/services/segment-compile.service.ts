import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  CustomerSegmentCompileOutputSchema,
  collectSegmentConditions,
  TAG_VOCAB_COMPILE_MAX_WORDS,
  TAG_VOCAB_PROMPT_MAX_CHARS,
  type CustomerSegmentCompileOutput,
  type CustomerSegmentSpec,
} from '@meiliclub/shared';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { IndustryContextService } from '../../../shared/services/industry-context.service';
import { TagDefService } from '../../tag-def/services/tag-def.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { buildSegmentWarnings } from './segment-warnings';

/**
 * 筛选维度白名单表（shared SegmentConditionSchema 文字化；改动两处同步）。
 * 每维注明数据源与限制——这是防幻觉的核心：LLM 只能输出表内 type，
 * 数据缺口（年龄/生日无数据源、抖音订单仅核销子集）显式指示写入 warnings。
 */
const DIMENSION_TABLE = `| type | 字段 | 说明与数据源限制 |
|---|---|---|
| keyword | keyword(1-50字) | 昵称/手机号模糊匹配（含归并后的小程序昵称/手机） |
| tag | names(1-10个), match('any'\\|'all'默认any), sources(可选 CHANNEL/LIVECODE/BEHAVIOR/MANUAL) | 客户语义标签，按标签名字面匹配；可用标签以下方【可用标签词表】为准，names 优先从中选 |
| purchase | productKeyword(1-50字,可选) / category(1-50字,可选) 至少其一或不限商品, withinDays(1-365,可选), minCount(默认1), maxCount(1-99,可选=至多N单，新客/首购语义), minOrderFen(可选=单笔金额下限分), exclude(默认false=买过), orderSources(可选订单来源数组), storeIds(可选门店id数组) | 全渠道站内订单（已支付口径）：KF 单按 contact_id、小程序/门店/兑换单按 OneID 归并后的 user_id 归人；商品名按订单明细（order_items）匹配，旧单回退冗余首商品；品类兼容文本与分类名；不限商品时 = 任意已支付订单。仅覆盖站内订单——抖音等公域订单仅已核销子集，客户提到抖音购买时写入 warnings |
| paidAmount | minFen/maxFen(分,至少其一) | 全渠道累计消费（订单聚合口径：已支付订单 Σ(实付-退款)，含 KF+小程序+门店，未消费按 0 计）；「累计消费超过 N 元」用此维度 |
| totalPaidFen | min/max(至少其一) | 小程序账号累计消费（User.totalPaidFen，仅已归并账号有值，未归并按 0 计）；与 paidAmount 不同，仅代表小程序账号侧累计 |
| lastActiveWithin | days(1-365), negate(默认false) | 最近活跃时间（合并企微 Contact.lastActiveAt 与小程序 User.lastLoginAt）；negate=true 表示超过 N 天未活跃（沉默客户） |
| gender | value('MALE'\\|'FEMALE'\\|'UNKNOWN') | 企微档案性别，存量数据多数为 UNKNOWN（0），筛选 FEMALE/MALE 结果可能偏少 |
| pointsBalance | min/max(至少其一) | 归并小程序账号后的积分余额；未归并客户按 0 计 |
| intentLevel | values(UNKNOWN/LOW/MEDIUM/HIGH/CLOSING 数组) | 销售标注的意向度快照（会衰减，仅供参考） |
| ownerEmployeeId | employeeId(1个) | 按归属销售筛选 |
| mergeStatus | values(MERGED/CONTACT_ONLY 数组) | OneID 归并状态：MERGED=已归并小程序账号，CONTACT_ONLY=仅企微/KF 侧 |
| storeBinding | bound(true/false), storeIds(可选门店id数组), staffIds(可选美容师id数组) | 门店/美容师绑定（仅已归并小程序账号可命中；未绑定看 bound=false） |
| utm | field('source'\\|'medium'\\|'campaign'\\|'content'), values(1-20个) | 渠道归因字段精确匹配 |
| createdAt | from/to(ISO时间,至少其一) | 客户建档时间区间 |
| coupon | state('HELD'\\|'UNUSED'\\|'REDEEMED'), templateIds(可选), withinDays(可选) | 优惠券持有/未使用/已核销 |
| memberLevel | levelIds(1-50个) | 会员等级（仅已归并小程序账号） |`;

/** 结构不变式（shared superRefine 文字化） */
const INVARIANTS = `- conditions 数组 1-8 条，全部为 AND 语义（无 OR/嵌套；「或」关系用数组字段表达，如 tag.names + match:'any'）
- 同一 type 至多出现 1 次
- paidAmount/pointsBalance/totalPaidFen 必须给 min/max 至少其一
- purchase 的 exclude=true 时禁止给 maxCount（未购买者无单数可言）`;

/** 假设与降级规则（编译时确定性行为，防 LLM 编造维度） */
const ASSUMPTION_RULES = `- 模糊时间词（近期/最近/这个月）：「近期购买」默认 withinDays=30，其他模糊时间同理取 30 并写入 assumptions
- 「买过/购买过」默认已支付口径（exclude=false）；「没买过」用 exclude=true
- 「累计消费/消费金额」一律用 paidAmount（全渠道订单聚合口径）；totalPaidFen 仅用于明确限定「小程序账号侧累计消费」的表述，勿混用
- 生命周期内「近期」等模糊时间词按 30 天处理并写入 assumptions
- 客户提到年龄/生日：无任何数据源，禁止输出任何条件，写入 warnings（如「暂不支持按年龄筛选：无年龄数据」）
- 客户提到性别：用 gender 条件（提醒自己：存量性别多为 UNKNOWN）
- 客户提到抖音/公域平台购买：不支持，写入 warnings
- 标签名优先从【可用标签词表】选；词表外的标签名仍可输出，但必须写入 warnings 提示核实（如「标签「X」不在词表，请核实」）
- 一段话画像/客户偏好语义（如「对美白感兴趣」）：无语义检索维度，优先映射【生命周期语义映射表】或 purchase 行为维度，都不适用才降级 tag 并写入 warnings 说明降级
- name：给分群起一个 30 字内的中文名`;

/** 生命周期语义映射（命中这些运营说法时禁止输出 tag 条件——生命周期标签不落库，tag 字面匹配恒为 0 人且不报错） */
const LIFECYCLE_RULES = `## 生命周期语义映射表（命中这些说法时一律编译为行为维度，禁止输出 tag 条件）
| 运营说法 | 编译为 |
|---|---|
| 沉睡客户/流失（N天没买） | purchase{exclude:true, withinDays:90, minCount:1}（客户给了 N 就用 N） |
| 复购客户/常客 | purchase{minCount:2} |
| 新客/首购/只买过一次 | purchase{minCount:1, maxCount:1}（提「近期」加 withinDays:30） |
| 高客单价/大单客户（单笔≥¥100） | purchase{minOrderFen:10000}（客户给了金额就换算分） |
| 偏好X品类的人 | purchase{category:X, minCount:2} |
| 近N天活跃/沉默（没聊天） | lastActiveWithin{days:N, negate:是否沉默} |`;

/**
 * 自然语言客户分群编译（PRD F11）：NL → 筛选 DSL。
 * LLM 只产配置不执行——产出过 CustomerSegmentCompileOutputSchema 硬校验
 * （校验-修复循环 ≤3 次），人数预览由调用方走 segment-query 执行器。
 * 范式：chatJson + zod 回喂校验-修复循环。
 */
@Injectable()
export class SegmentCompileService {
  constructor(
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly industryContext: IndustryContextService,
    private readonly tagVocab: TagDefService,
    private readonly prisma: PrismaService,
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

    // 受控词表注入 + 事后校验（词表失败降级为空表：编译退回旧行为，不阻塞分群）
    let vocab: string[] = [];
    try {
      vocab = await this.tagVocab.listActiveForPrompt(
        TAG_VOCAB_COMPILE_MAX_WORDS,
        TAG_VOCAB_PROMPT_MAX_CHARS,
      );
    } catch {
      vocab = [];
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
      vocab,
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
        // 词表事后校验：tag names ∉ 词表 → 追加 warning（不拒绝结果，提示核实）
        const vocabSet = new Set(vocab);
        const offVocab = new Set<string>();
        for (const c of collectSegmentConditions(r.data.spec)) {
          if (c.type !== 'tag') continue;
          for (const n of c.names) {
            if (
              !vocabSet.has(n) &&
              !offVocab.has(n) &&
              r.data.warnings.length + offVocab.size < 5
            ) {
              offVocab.add(`标签「${n}」不在词表，请核实或先在客户标签页收录`);
            }
          }
        }
        // 数据质量 warning（性别存量未回填等）前置，避免被词表提示挤掉
        const qualityWarnings = await buildSegmentWarnings(this.prisma, r.data.spec);
        return {
          ...r.data,
          warnings: [...qualityWarnings, ...r.data.warnings, ...offVocab].slice(0, 5),
        };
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

/** system prompt 组装（纯函数导出供测试；vocab=ACTIVE 标签词表，注入受控枚举防字面猜词） */
export function buildCompileMessages(
  naturalQuery: string,
  industrySection: string,
  personaPrompt?: string,
  vocab: string[] = [],
): Array<{ role: string; content: string }> {
  const system = `你是「客户分群」的配置助手。根据运营的自然语言描述，把目标客群编译为结构化筛选条件（JSON DSL）。

## 筛选条件类型全集（封闭集，只能用这些 type）
${DIMENSION_TABLE}

## 结构不变式（硬约束，违反即校验失败）
${INVARIANTS}

## 假设与降级规则（数据查不到就明说，绝不编造条件）
${ASSUMPTION_RULES}

${LIFECYCLE_RULES}
${industrySection ? `\n${industrySection}\n` : ''}
${personaPrompt ? `## 人设（优先遵守）\n${personaPrompt}\n` : ''}${vocab.length ? `## 可用标签词表（tag 条件的 names 优先从中选；词表外标签名须写入 warnings 提示核实）\n${vocab.join('、')}\n` : ''}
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
