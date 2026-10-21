import { Injectable, Logger } from '@nestjs/common';
import type {
  ContentTaskChannel,
  ContentTopicSuggestion,
  CreateContentTaskPayload,
  SendContentToMomentInput,
  UpdateContentTaskPayload,
} from '@wesale/shared';
import {
  CONTENT_TASK_CHANNELS,
  parseContentCopyOutput,
  parseContentTopicsOutput,
} from '@wesale/shared';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { IndustryContextService } from '../../../shared/services/industry-context.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import {
  KfComplianceService,
  type ComplianceCheckResult,
} from '../../conversation/services/kf-compliance.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { MomentDraftService } from '../../moment/services/moment-draft.service';
import { SettingsService } from '../../settings/settings.service';

/** 状态机：生成 ≠ 下发（READY → DISTRIBUTING 仅运营手动触发，content:publish 单独授权） */
const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['GENERATING'],
  GENERATING: ['READY', 'FAILED'],
  READY: ['GENERATING', 'DISTRIBUTING'],
  DISTRIBUTING: ['DISTRIBUTED', 'READY'], // READY = 关联草稿被删后自愈回退
  DISTRIBUTED: [],
  EXPORTED: [], // P3 物料包导出接线
  FAILED: ['GENERATING'],
};

/**
 * 状态迁移合法性（纯函数，单测直测）。
 * 注意：运行时约束不在调用点逐个走本表，而是各迁移点用 CAS where（status: 期望前态）+ 预检实现；
 * 本表是状态机的文档/测试单源——新增迁移路径时两处同步维护。
 */
export function assertTransition(from: string, to: string): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

/** 可编辑（表单字段）状态：生成中/已分发锁定 */
const EDITABLE_STATUSES = ['DRAFT', 'READY', 'FAILED'];

/** 频率上限解析：非法/非正数回退默认 3（闸门开着就不能因配置错误静默不限量），附告警原因 */
function parseFreqLimit(raw: string | undefined): { value: number; warned?: string } {
  if (raw === undefined || raw === '') return { value: 3 };
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return { value: 3, warned: raw };
  return { value: Math.floor(n) };
}

/** 选题聚合的记忆类型（HISTORY 不参与选题：历史交易≠内容关注点） */
const TOPIC_MEMORY_TYPES = ['TABOO', 'PREFERENCE', 'CYCLE', 'CONTEXT', 'AUTHORIZATION'] as const;

/** 转草稿配图上限（企微 add_moment_task 图片 ≤9） */
const MOMENT_IMAGE_LIMIT = 9;

/**
 * 内容任务（F10 P2）：状态机 + 文案生成（content_copy）+ 记忆驱动选题（content_topics）
 * + 分发闸门四项 + 转朋友圈草稿。
 *
 * 红线（PRD F10 / N3④）：
 * - 生成 ≠ 下发：本服务只回填 output 与创建 MomentDraft 草稿；add_moment_task 下发
 *   与成员确认发表复用 moment 模块既有链路，系统内不存在生成即下发路径；
 * - 公域通道（XIAOHONGSHU/DOUYIN/GENERIC）禁止注入 ContactMemory（vision §2.2），
 *   唯一记忆消费点是 generateTopics，入口按 channel 硬拒（负向测试覆盖）；
 * - AI 标识：产物契约带 aiGenerated + disclaimer（沿用 mall 助手 F9 口径），转草稿前校验。
 */
@Injectable()
export class ContentTaskService {
  private readonly logger = new Logger(ContentTaskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentResolver: AgentResolverService,
    private readonly knowledgeService: KnowledgeService,
    private readonly industryContext: IndustryContextService,
    private readonly llmClient: LlmClientService,
    private readonly settings: SettingsService,
    private readonly compliance: KfComplianceService,
    private readonly momentDraftService: MomentDraftService,
  ) {}

  // ============================================
  // CRUD
  // ============================================

  async create(data: CreateContentTaskPayload, adminId?: string) {
    return this.prisma.contentTask.create({
      data: {
        title: data.title,
        channel: data.channel,
        contentType: data.contentType ?? 'COPY',
        brief: data.brief,
        productId: data.productId ?? null,
        assetIds: data.assetIds ?? [],
        assigneeId: data.assigneeId ?? null,
        sourceType: data.sourceType ?? null,
        sourceId: data.sourceId ?? null,
        createdById: adminId,
        updatedById: adminId,
      },
    });
  }

  async update(id: string, data: UpdateContentTaskPayload, adminId?: string) {
    const task = await this.findTask(id);
    if (!EDITABLE_STATUSES.includes(task.status)) {
      throw new BusinessException({
        message: '该任务正在生成或已分发，不可编辑',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }
    return this.prisma.contentTask.update({
      where: { id },
      data: { ...data, updatedById: adminId },
    });
  }

  async remove(id: string, adminId?: string) {
    await this.findTask(id);
    return this.prisma.contentTask.update({
      where: { id },
      data: { deletedAt: new Date(), updatedById: adminId },
    });
  }

  // ============================================
  // 文案生成（sceneKey content_copy）
  // ============================================

  /**
   * 生成物料文案：DRAFT/READY/FAILED → GENERATING →（LLM + 合规）→ READY | FAILED。
   * LLM 未配置在改状态前快速失败；生成失败/合规拦截落 FAILED + 可读 failReason（产物仍存，
   * 供运营查看命中词后调整主题重试）。
   */
  async generateCopy(id: string, adminId?: string) {
    const task = await this.findTask(id);

    const resolved = await this.agentResolver.resolve('content_copy');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new BusinessException({
        message: 'LLM 未配置，请先在平台参数或 AI 配置中心接入',
        errorCode: 'LLM_NOT_CONFIGURED',
      });
    }

    // CAS 抢占进 GENERATING（双击/并发只一次生效）
    const claimed = await this.prisma.contentTask.updateMany({
      where: { id, status: { in: ['DRAFT', 'READY', 'FAILED'] }, deletedAt: null },
      data: { status: 'GENERATING', failReason: null, updatedById: adminId },
    });
    if (claimed.count === 0) {
      throw new BusinessException({
        message: '任务状态已变化，请刷新后重试',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }

    try {
      // 商品与知识库检索：任一失败降级为空，不阻塞生成（同 moment-llm 先例）
      const product = task.productId
        ? await this.prisma.product.findUnique({ where: { id: task.productId } }).catch(() => null)
        : null;
      const hits = await this.knowledgeService.retrieve(task.brief, 3).catch(() => []);
      const assetLines = await this.resolveAssetLines(task.assetIds);

      const productText = product
        ? `商品：${product.name}${product.description ? `\n介绍：${String(product.description).slice(0, 300)}` : ''}`
        : '（未关联商品，仅按主题撰写）';
      const knowledgeText = hits.length
        ? this.knowledgeService.formatForPrompt(hits)
        : '（无检索结果）';
      const assetText = assetLines.length
        ? assetLines.map((a) => `- ${a}`).join('\n')
        : '（未选用素材）';

      const persona =
        resolved.personaPrompt ?? this.personaFallbackFor(task.channel as ContentTaskChannel);
      const content = await this.llmClient.chatJson({
        messages: [
          {
            role: 'system',
            content: this.withPersona(
              this.withIndustry(this.buildCopyPrompt(task, productText, knowledgeText, assetText)),
              persona,
            ),
          },
          { role: 'user', content: `主题/目的：${task.brief}` },
        ],
        model: resolved.model,
        thinkingParam: resolved.thinkingParam,
        temperature: resolved.temperature ?? 0.8,
        maxTokens: 2000, // 推理型模型思考也耗 token，过小会导致 content 为空
        timeoutMs: 30_000,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        trace: {
          sceneKey: 'content_copy',
          llmConfigId: resolved.llmConfigId,
          refType: 'content_task',
          refId: id,
        },
      });

      const output = parseContentCopyOutput(JSON.parse(content));
      if (!output) throw new Error('生成结果为空');

      // 闸门 3：广告法合规——产物进 READY 前校验（词表与 KF 合规共用，开关独立）
      const complianceResult: ComplianceCheckResult = this.contentComplianceEnabled()
        ? this.compliance.checkWords([...output.variants, ...output.hashtags].join('\n'))
        : { ok: true };
      // strictNullChecks=false 下判别联合不做真值守窄，用 ok === false 显式判别（对齐 conversation-engine 先例）
      const hitWords = complianceResult.ok === false ? complianceResult.words : [];
      const complianceRecord = {
        ok: complianceResult.ok,
        ...(hitWords.length ? { words: hitWords } : {}),
        checkedAt: new Date().toISOString(),
      };

      if (hitWords.length > 0) {
        // GENERATING → FAILED（合法迁移）；产物留存供运营查看命中词
        await this.prisma.contentTask.update({
          where: { id },
          data: {
            status: 'FAILED',
            output,
            compliance: complianceRecord,
            failReason: `合规拦截：命中禁用词「${hitWords.join('、')}」，请调整主题后重新生成（词表可在平台参数 → 客服与合规维护）`,
          },
        });
        throw new BusinessException({
          message: `文案未通过合规校验，命中禁用词：${hitWords.join('、')}`,
          errorCode: 'CONTENT_COMPLIANCE_BLOCKED',
        });
      }

      return this.prisma.contentTask.update({
        where: { id },
        data: { status: 'READY', output, compliance: complianceRecord, failReason: null },
      });
    } catch (err: any) {
      if (err instanceof BusinessException && err.errorCode === 'CONTENT_COMPLIANCE_BLOCKED') {
        throw err; // 合规拦截已落库，原样上抛
      }
      const reason = String(err?.message ?? err).slice(0, 500);
      await this.prisma.contentTask
        .update({ where: { id }, data: { status: 'FAILED', failReason: reason } })
        .catch(() => undefined);
      this.logger.warn(`内容文案生成失败(${id}): ${reason}`);
      throw new BusinessException({
        message: '文案生成失败，请重试或直接手写',
        errorCode: 'CONTENT_COPY_GENERATE_FAILED',
      });
    }
  }

  // ============================================
  // 记忆驱动选题（sceneKey content_topics，仅私域）
  // ============================================

  /**
   * 聚合 ContactMemory（ACTIVE/NEEDS_REVIEW）产出「客户群体高频关注点」选题。
   * 红线级硬隔离：公域通道一律拒绝（只允许 WECOM_MOMENT）——公域物料禁止注入客户记忆；
   * 聚合产物只含群体级关注点 + 记忆短 ID 证据，不含个体可识别信息；空记忆返回空数组不炸。
   */
  async generateTopics(channel: ContentTaskChannel): Promise<ContentTopicSuggestion[]> {
    if (!CONTENT_TASK_CHANNELS[channel]?.private) {
      throw new BusinessException({
        message: '记忆驱动选题仅支持企微朋友圈通道：公域物料禁止使用客户记忆（红线）',
        errorCode: 'CONTENT_MEMORY_CHANNEL_FORBIDDEN',
      });
    }

    const resolved = await this.agentResolver.resolve('content_topics');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new BusinessException({
        message: 'LLM 未配置，请先在平台参数或 AI 配置中心接入',
        errorCode: 'LLM_NOT_CONFIGURED',
      });
    }

    const memories = await this.prisma.contactMemory.findMany({
      where: { status: { in: ['ACTIVE', 'NEEDS_REVIEW'] }, type: { in: [...TOPIC_MEMORY_TYPES] } },
      select: { id: true, type: true, subject: true, content: true },
      orderBy: { updatedAt: 'desc' },
      take: 300,
    });
    const groups = this.aggregateMemoryGroups(memories);
    if (groups.length === 0) return []; // 空记忆不炸，UI 提示先跑画像

    const persona =
      resolved.personaPrompt ?? this.personaFallbackFor(channel as ContentTaskChannel);
    const content = await this.llmClient.chatJson({
      messages: [
        {
          role: 'system',
          content: this.withPersona(this.withIndustry(this.buildTopicsPrompt(groups)), persona),
        },
        { role: 'user', content: '请基于以上客户群体记忆聚合产出本期内容选题' },
      ],
      model: resolved.model,
      thinkingParam: resolved.thinkingParam,
      temperature: resolved.temperature ?? 0.7,
      maxTokens: 1500,
      timeoutMs: 30_000,
      apiUrl: resolved.apiUrl,
      apiKey: resolved.apiKey,
      trace: { sceneKey: 'content_topics', llmConfigId: resolved.llmConfigId },
    });
    // 出参解析失败（含 thinking 模型吃满 maxTokens 致 content 为空的已知坑）按无选题处理，不冒 500
    try {
      return parseContentTopicsOutput(JSON.parse(content));
    } catch {
      this.logger.warn('选题出参解析失败（content_topics），按无选题返回');
      return [];
    }
  }

  /** 按类型+主题聚合（近 300 条取前 12 组，每组至多 3 条样本；附短 ID 证据供 LLM 引用） */
  private aggregateMemoryGroups(
    memories: Array<{ id: string; type: string; subject: string; content: string }>,
  ): Array<{
    type: string;
    subject: string;
    count: number;
    samples: string[];
    evidence: string[];
  }> {
    const map = new Map<
      string,
      { type: string; subject: string; count: number; samples: string[]; evidence: string[] }
    >();
    for (const m of memories) {
      const key = `${m.type}|${m.subject}`;
      const group = map.get(key) ?? {
        type: m.type,
        subject: m.subject,
        count: 0,
        samples: [],
        evidence: [],
      };
      group.count++;
      if (group.samples.length < 3 && !group.samples.includes(m.content)) {
        group.samples.push(m.content);
      }
      const shortId = m.id.slice(-6);
      if (!group.evidence.includes(shortId)) group.evidence.push(shortId);
      map.set(key, group);
    }
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 12);
  }

  // ============================================
  // 分发闸门 + 转朋友圈草稿（生成 ≠ 下发的分界）
  // ============================================

  /**
   * READY → DISTRIBUTING：按选中版本创建 MomentDraft 草稿（DRAFT，不下发企微）。
   * 闸门四项：① 成员手动确认（后续 add_moment_task 天然人工确认，此处不代劳）；
   * ② 频率/时段（CONTENT_MOMENT_GATE_ENABLED，默认关闭 = 宽松，开启后按上限拦截）；
   * ③ 广告法合规（对所选版本再校验）；④ AI 标识（output.aiGenerated 下发链校验）。
   */
  async sendToMoment(id: string, input: SendContentToMomentInput, adminId?: string) {
    const task = await this.findTask(id);
    if (task.channel !== 'WECOM_MOMENT') {
      throw new BusinessException({
        message: '仅企微朋友圈通道可转草稿；公域通道请使用物料包导出（P3）',
        errorCode: 'CONTENT_TASK_CHANNEL_MISMATCH',
      });
    }
    if (task.status !== 'READY') {
      throw new BusinessException({
        message: '仅「待分发」状态可转朋友圈草稿',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }

    // 产物经 shared 契约宽容解析（.catch 收敛）；AI 标识看原始落库值（parse 恒置 true，不能作校验依据）
    const rawOutput = (task.output ?? null) as Record<string, unknown> | null;
    const output = parseContentCopyOutput(rawOutput);
    const variant = output?.variants?.[input.variantIndex ?? 0]?.trim();
    if (!variant) {
      throw new BusinessException({
        message: '所选文案版本不存在，请重新生成或更换版本',
        errorCode: 'CONTENT_TASK_VARIANT_MISSING',
      });
    }
    if (Buffer.byteLength(variant, 'utf8') > 4000) {
      throw new BusinessException({
        message: '该版本超出企微 4000 字节上限（中文每字占 3 字节），请精简后重试',
        errorCode: 'CONTENT_TASK_VARIANT_TOO_LONG',
      });
    }

    // 闸门 ④：AI 生成标识必须存在（沿用 mall 助手口径，生成链构造，此处校验）
    if (rawOutput?.aiGenerated !== true || typeof rawOutput.disclaimer !== 'string') {
      throw new BusinessException({
        message: '产物缺少 AI 生成标识，请重新生成',
        errorCode: 'CONTENT_AI_LABEL_MISSING',
      });
    }

    // 闸门 ③：合规对所选版本再校验（运营可能在多版本间挑选）
    if (this.contentComplianceEnabled()) {
      const result: ComplianceCheckResult = this.compliance.checkWords(
        [variant, ...output.hashtags].join('\n'),
      );
      if (result.ok === false) {
        throw new BusinessException({
          message: `该版本命中禁用词：${result.words.join('、')}，请更换版本或调整后重试`,
          errorCode: 'CONTENT_COMPLIANCE_BLOCKED',
        });
      }
    }

    // 闸门 ②：频率/时段（默认关闭 = 宽松；开启后按 AUTHORIZATION 群体化上限拦截）
    await this.assertMomentGate();

    const images = await this.resolveMomentImages(input.imageIds ?? task.assetIds);
    const receiverUserids =
      input.receiverUserids ?? (await this.resolveAssigneeReceiver(task.assigneeId));

    // 先 CAS READY → DISTRIBUTING 占位（并发双击/多运营只有一方成功，败者不会重复建草稿）
    const claimed = await this.prisma.contentTask.updateMany({
      where: { id, status: 'READY', deletedAt: null },
      data: { status: 'DISTRIBUTING', updatedById: adminId },
    });
    if (claimed.count === 0) {
      throw new BusinessException({
        message: '任务状态已变化，请刷新后重试',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }

    // 生成阶段只创建草稿（MomentDraftService 负责图片剥域），不调 add_moment_task（红线）
    let draft: Awaited<ReturnType<MomentDraftService['createDraft']>>;
    try {
      draft = await this.momentDraftService.createDraft(
        {
          title: task.title.slice(0, 50),
          content: variant,
          images,
          purpose: task.brief,
          productId: task.productId ?? undefined,
          receiverUserids,
        },
        adminId,
      );
    } catch (err) {
      // 建草稿失败自愈回 READY（清占位，允许重试；publishRef 未写，sync 亦可兜底）
      await this.prisma.contentTask
        .updateMany({
          where: { id, status: 'DISTRIBUTING' },
          data: { status: 'READY', updatedById: adminId },
        })
        .catch(() => undefined);
      throw err;
    }

    // 回填分发回执
    await this.prisma.contentTask.updateMany({
      where: { id, status: 'DISTRIBUTING' },
      data: { publishRef: { momentDraftId: draft.id }, updatedById: adminId },
    });

    this.logger.log(`内容任务已转朋友圈草稿: ${id} → draft=${draft.id}（待运营手动下发）`);
    return draft;
  }

  /**
   * 拉取关联草稿状态推进任务：TASK_CREATED → DISTRIBUTED（回填 momentId）；
   * 草稿被删 → 自愈回 READY（清回执，允许重转）；其余状态不动（草稿侧可重发/等确认）。
   */
  async syncDistribution(id: string) {
    const task = await this.findTask(id);
    if (task.status !== 'DISTRIBUTING') return task;
    const ref = (task.publishRef ?? {}) as { momentDraftId?: string };
    if (!ref.momentDraftId) {
      // 占位后建草稿链路中断的残留（进程崩溃等）：无回执可查，自愈回 READY 允许重转
      return this.prisma.contentTask.update({
        where: { id },
        data: { status: 'READY', publishRef: null },
      });
    }

    const draft = await this.prisma.momentDraft.findUnique({ where: { id: ref.momentDraftId } });
    if (!draft || draft.deletedAt) {
      return this.prisma.contentTask.update({
        where: { id },
        data: { status: 'READY', publishRef: null },
      });
    }
    if (draft.status === 'TASK_CREATED') {
      return this.prisma.contentTask.update({
        where: { id },
        data: {
          status: 'DISTRIBUTED',
          publishRef: { momentDraftId: draft.id, momentId: draft.momentId },
        },
      });
    }
    return task;
  }

  /**
   * 分发回执（P2.5）：任务 → 关联朋友圈草稿的成员发表回执与互动数据。
   * 拉模式零耦合（同 syncDistribution）：moment 模块拥有数据，content 只读快照；
   * 采纳率 = publishDone / publishTotal（红线10：互动数据仅运营观察，不进考核）
   */
  async getDistribution(id: string) {
    const task = await this.findTask(id);
    const ref = (task.publishRef ?? {}) as { momentDraftId?: string };
    if (!ref.momentDraftId) return { taskStatus: task.status, draft: null };
    const draft = await this.prisma.momentDraft.findUnique({
      where: { id: ref.momentDraftId },
      select: {
        id: true,
        status: true,
        momentId: true,
        publishStatus: true,
        interactions: true,
        publishSyncedAt: true,
        interactionsSyncedAt: true,
        deletedAt: true,
      },
    });
    if (!draft || draft.deletedAt) return { taskStatus: task.status, draft: null };
    const receipt = Array.isArray(draft.publishStatus)
      ? (draft.publishStatus as Array<{ userid: string; published: boolean }>)
      : [];
    return {
      taskStatus: task.status,
      draft: {
        id: draft.id,
        status: draft.status,
        momentId: draft.momentId,
        publishTotal: receipt.length,
        publishDone: receipt.filter((r) => r.published).length,
        publishSyncedAt: draft.publishSyncedAt,
        interactions: (draft.interactions ?? null) as {
          likeCount?: number;
          commentCount?: number;
        } | null,
        interactionsSyncedAt: draft.interactionsSyncedAt,
      },
    };
  }

  /** 闸门 ②：频率/时段（AUTHORIZATION「可联系时段/频率上限」的群体化落地；默认关闭 = 宽松可关） */
  private async assertMomentGate() {
    if (this.settings.get('CONTENT_MOMENT_GATE_ENABLED') !== 'true') return;

    const window = this.settings.get('CONTENT_MOMENT_ALLOWED_HOURS') ?? '09:00-21:00';
    const now = new Date();
    if (!this.inAllowedHours(now, window)) {
      throw new BusinessException({
        message: `当前不在允许分发时段（${window}），请调整时段或关闭闸门（平台参数 → 内容助手）`,
        errorCode: 'CONTENT_MOMENT_GATE_TIME',
      });
    }

    const freqLimit = parseFreqLimit(this.settings.get('CONTENT_MOMENT_FREQ_DAILY'));
    if (freqLimit.warned) {
      this.logger.warn(`CONTENT_MOMENT_FREQ_DAILY 配置非法（${freqLimit.warned}），已回退默认 3`);
    }
    {
      const since = new Date(now.getTime() - 24 * 3600 * 1000);
      const recent = await this.prisma.momentDraft.count({
        where: {
          status: { in: ['SUBMITTING', 'SUBMITTED', 'TASK_CREATED'] },
          createdAt: { gte: since },
          deletedAt: null,
        },
      });
      if (recent >= freqLimit.value) {
        throw new BusinessException({
          message: `近 24 小时已创建 ${recent} 条朋友圈发表任务，达到上限 ${freqLimit.value}（对应客户记忆 AUTHORIZATION 频率约束；可在平台参数调整或关闭闸门）`,
          errorCode: 'CONTENT_MOMENT_GATE_FREQ',
        });
      }
    }
  }

  /** HH:mm-HH:mm 时段判断（本地时区；格式或数值非法视为全时段放行 + 告警，避免配置错误堵死链路） */
  private inAllowedHours(now: Date, window: string): boolean {
    const m = window.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    const valid =
      m && Number(m[1]) < 24 && Number(m[3]) < 24 && Number(m[2]) < 60 && Number(m[4]) < 60;
    if (!valid) {
      if (window)
        this.logger.warn(`CONTENT_MOMENT_ALLOWED_HOURS 配置非法（${window}），时段闸门放行`);
      return true;
    }
    const minutes = now.getHours() * 60 + now.getMinutes();
    const start = Number(m[1]) * 60 + Number(m[2]);
    const end = Number(m[3]) * 60 + Number(m[4]);
    return start <= minutes && minutes <= end;
  }

  private contentComplianceEnabled(): boolean {
    return this.settings.get('CONTENT_COMPLIANCE_ENABLED') !== 'false';
  }

  // ============================================
  // 上下文组装辅助
  // ============================================

  private async findTask(id: string) {
    const task = await this.prisma.contentTask.findFirst({ where: { id, deletedAt: null } });
    if (!task) {
      throw new BusinessException({
        message: '内容任务不存在',
        errorCode: 'CONTENT_TASK_NOT_FOUND',
      });
    }
    return task;
  }

  /** 选用素材 → prompt 行（图片附 URL 供生成参考；caption 为空用类型占位） */
  private async resolveAssetLines(assetIds: string[]): Promise<string[]> {
    if (!assetIds.length) return [];
    const assets = await this.prisma.contentAsset
      .findMany({
        where: { id: { in: assetIds }, deletedAt: null },
        select: { type: true, caption: true, assetUrl: true },
      })
      .catch((): Array<{ type: string; caption: string | null; assetUrl: string }> => []);
    const typeLabel: Record<string, string> = { IMAGE: '图片', VIDEO: '视频', DOC: '文档' };
    return assets.map(
      (a) => `${typeLabel[a.type] ?? a.type}「${a.caption || '未命名'}」 ${a.assetUrl}`,
    );
  }

  private async resolveMomentImages(imageIds: string[]): Promise<string[]> {
    if (!imageIds.length) return [];
    const assets = await this.prisma.contentAsset.findMany({
      where: { id: { in: imageIds }, type: 'IMAGE', deletedAt: null },
      select: { assetUrl: true },
    });
    return assets.map((a) => a.assetUrl).slice(0, MOMENT_IMAGE_LIMIT);
  }

  /**
   * 派单员工 → 发表成员（wecomUserid）；未派单 = 应用可见范围全员（空数组）。
   * 派了单但员工未绑企微 userid：抛可读错误（静默回退全员与派单意图相反）。
   */
  private async resolveAssigneeReceiver(assigneeId: string | null): Promise<string[]> {
    if (!assigneeId) return [];
    const employee = await this.prisma.employee
      .findUnique({ where: { id: assigneeId }, select: { wecomUserid: true } })
      .catch(() => null);
    if (!employee?.wecomUserid) {
      throw new BusinessException({
        message: '负责成员未绑定企微账号（缺少 wecomUserid），请先在成员管理绑定或改选发表成员',
        errorCode: 'CONTENT_ASSIGNEE_NOT_BOUND',
      });
    }
    return [employee.wecomUserid];
  }

  /** 人设缺省段：通道差异提示（运营在 AI 配置中心配 personaPrompt 后覆盖） */
  private personaFallbackFor(channel: ContentTaskChannel): string | undefined {
    if (CONTENT_TASK_CHANNELS[channel]?.private) return undefined;
    return '物料将发布至公域平台：只使用商家自有信息与知识库资料，严禁出现任何客户个人信息或对话细节。';
  }

  private withIndustry(basePrompt: string): string {
    const section = this.industryContext.getSection();
    return section ? `${basePrompt}\n\n${section}` : basePrompt;
  }

  private withPersona(basePrompt: string, persona?: string): string {
    return persona
      ? `${basePrompt}\n\n## 人设与语气（运营配置，优先遵守）\n${persona}`
      : basePrompt;
  }

  private buildCopyPrompt(
    task: { channel: string; contentType: string },
    productText: string,
    knowledgeText: string,
    assetText: string,
  ): string {
    const channelHint =
      task.channel === 'WECOM_MOMENT'
        ? '内容将发到微信朋友圈（客户在朋友圈刷到，员工人设），3-6 行、建议 200 字内、可适量 emoji 与 #话题标签'
        : `内容将用于公域平台物料（${task.channel}），面向潜在大众用户：只基于商品与知识库资料撰写，严禁编造客户故事或引用任何客户个人信息`;
    const typeHint =
      task.contentType === 'SCRIPT'
        ? 'variants 里每版是一段口播脚本（含开头钩子与行动引导，300 字内）'
        : task.contentType === 'CAROUSEL'
          ? 'variants 里每版是轮播图逐页文案（用「第1页：…」分行标注，共 4-6 页）'
          : 'variants 里每版是 3-6 行的文案';

    return `你是私域运营的内容物料助手，为商家生产营销物料文案。

## 输出要求
- ${channelHint}
- ${typeHint}
- 每版提炼 1-3 个话题标签（hashtags，不带 # 号）
- 只基于下方商品、资料与素材写卖点，不编造功效、价格、资质与限时信息
- 不主动出现「优惠券」「折扣」等促销承诺，除非主题中明确给出
- 物料经运营挑选修改后人工分发，你只产出内容建议

## 输出 JSON（只返回 JSON，不要其他内容）
{"variants":["版本1","版本2","版本3"],"hashtags":["话题1","话题2"],"imageHint":"配图建议一句话（可省略）"}

## 商品资料
${productText}

## 参考资料（知识库检索）
${knowledgeText}

## 选用素材（生成时可参考其内容方向）
${assetText}`;
  }

  private buildTopicsPrompt(
    groups: Array<{
      type: string;
      subject: string;
      count: number;
      samples: string[];
      evidence: string[];
    }>,
  ): string {
    const typeLabel: Record<string, string> = {
      TABOO: '禁忌',
      PREFERENCE: '偏好',
      CYCLE: '周期',
      CONTEXT: '场景',
      AUTHORIZATION: '授权与联系意愿',
    };
    const groupText = groups
      .map((g) => {
        const samples = g.samples.map((s) => `  · ${s.slice(0, 120)}`).join('\n');
        return `- [${typeLabel[g.type] ?? g.type}] ${g.subject}（${g.count} 位客户涉及，证据 ${g.evidence.join(',')}）\n${samples}`;
      })
      .join('\n');

    return `你是私域内容策划助手。以下是商家客户群体的结构化记忆聚合（群体级，已脱敏为关注点统计）。请据此产出 3-5 个适合发朋友圈的「答疑型/价值型」内容选题——用内容回应客户群体最关心的点，而非推销。

## 要求
- 选题必须来源于下方群体关注点，角度面向该群体共同疑问
- angle 一句话说明切入角度（如「用对比清单回应成分安全顾虑」）
- evidence 从对应分组的证据短 ID 中选取（1-3 个）
- 忽略与内容无关的条目（如纯交易事项）；「授权与联系意愿」类只用于把握发布节奏，不作为选题本身
- 只输出群体级关注点，禁止出现任何可识别到个人的信息

## 输出 JSON（只返回 JSON，不要其他内容）
{"topics":[{"topic":"选题标题","angle":"切入角度","evidence":["abc123"]}]}

## 客户群体记忆聚合
${groupText}`;
  }
}
