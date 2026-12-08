import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type {
  ContentCarouselOutput,
  ContentCopyOutput,
  ContentStyleSnapshot,
  ContentStyleTextConfig,
  ContentTaskChannel,
  ContentTaskDispatchStaffScope,
  ContentTopicSuggestion,
  CreateContentTaskPayload,
  SendContentToMomentInput,
  UpdateContentTaskPayload,
  XhsCardPage,
} from '@meiliclub/shared';
import {
  CONTENT_TASK_CHANNELS,
  DEFAULT_VISUAL_THEME,
  parseContentCarouselOutput,
  parseContentCopyOutput,
  parseContentStyleSnapshot,
  parseContentStyleTextConfig,
  parseContentTopicsOutput,
  parseXhsVisualTheme,
} from '@meiliclub/shared';
import { BusinessException } from '../../../core/exceptions';
import { PrismaService } from '../../../prisma/prisma.service';
import { resolveServerUrl } from '../../../shared/utils/file-url';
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
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import { XHS_CARDS_EXAMPLE, XHS_CARDS_GUIDE } from './xhs-cards-guide';

/** 状态机：生成 ≠ 下发（READY → DISTRIBUTING 仅运营手动触发，content:publish 单独授权） */
const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['GENERATING'],
  GENERATING: ['READY', 'FAILED'],
  READY: ['GENERATING', 'DISTRIBUTING', 'EXPORTED'], // EXPORTED = 公域物料派发（dispatch，P3）
  DISTRIBUTING: ['DISTRIBUTED', 'READY'], // READY = 关联草稿被删后自愈回退
  DISTRIBUTED: [],
  EXPORTED: [], // 终态：物料包已派发/导出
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

/** 篇幅/emoji 策略的 prompt 映射文案（rich 不突破正文 1000 字平台硬限） */
const LENGTH_POLICY_HINTS: Record<ContentStyleTextConfig['lengthPolicy'], string> = {
  concise: '更短：卡片文案在密度红线内尽量精简，正文 ≤500 字',
  standard: '默认（正文 ≤1000 字，卡片按密度红线常规密度）',
  rich: '饱满：卡片密度用满红线内上限，正文贴近 1000 字上限（平台硬限，不得超出）',
};
const EMOJI_DENSITY_HINTS: Record<ContentStyleTextConfig['emojiDensity'], string> = {
  none: '正文与卡片文案均不使用 emoji',
  low: 'emoji 只做导航，≤1/3 行（默认口径）',
  medium: '每节可用 1-2 个 emoji，行密度 ≤1/2',
};

/**
 * 风格模板 → prompt「本单文风指令」段（纯函数，单测直测；assertTransition 先例）。
 * 优先级声明内嵌段内：本段优先于人设与默认文风，但合规红线（禁「第一」等口径红线 +
 * 合规词表硬校验）始终最高优先，本段不得被理解为豁免。
 */
export function buildStyleSection(name: string, cfg: ContentStyleTextConfig): string {
  const lines = [`## 本单文风指令（风格模板：${name}）`];
  lines.push(`- 语气：${cfg.tone || '遵循上文默认文风'}`);
  if (cfg.audience) lines.push(`- 受众：${cfg.audience}`);
  lines.push(`- 篇幅：${LENGTH_POLICY_HINTS[cfg.lengthPolicy]}`);
  lines.push(`- emoji：${EMOJI_DENSITY_HINTS[cfg.emojiDensity]}`);
  if (cfg.structurePreference) lines.push(`- 结构偏好：${cfg.structurePreference}`);
  if (cfg.bannedElements.length) lines.push(`- 禁用元素：${cfg.bannedElements.join('、')}`);
  lines.push(
    '- 优先级：本段优先于上方「人设与语气」段与上文默认文风；上方「输出 JSON」示例仅示范字段格式、密度红线与标记约定，其文风不作为本单依据。',
    '- 合规不受本段影响：上方口径红线（全文严禁出现「第一」等）与合规词表校验始终最高优先，本段不得被理解为豁免。',
  );
  return lines.join('\n');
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

/** 递归收集对象/数组里的全部字符串（卡片组 fields 合规检查用） */
function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    if (value.trim()) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
}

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
    private readonly wecomApi: WecomApiService,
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
        styleTemplateId: data.styleTemplateId ?? null,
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

    // CAS 抢占进 GENERATING（双击/并发只一次生效）；compliance 一并清空，
    // 避免上一次失败的拦截记录残留（与本次 failReason 叠加出双 Alert）
    const claimed = await this.prisma.contentTask.updateMany({
      where: { id, status: { in: ['DRAFT', 'READY', 'FAILED'] }, deletedAt: null },
      data: {
        status: 'GENERATING',
        failReason: null,
        compliance: Prisma.DbNull,
        updatedById: adminId,
      },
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
      // chatJson 出口已兜底提取夹带文字/围栏，但模型偶发仍产出畸形 JSON（2026-10-21
      // 实测 position 414 语法错）——调用+解析整体重试一次，两次都失败才落 FAILED
      let output: ContentCopyOutput | null = null;
      let parseError: unknown = new Error('生成结果为空');
      for (let attempt = 0; attempt < 2 && !output; attempt++) {
        const content = await this.llmClient.chatJson({
          messages: [
            {
              role: 'system',
              content: this.withPersona(
                this.withIndustry(
                  this.buildCopyPrompt(task, productText, knowledgeText, assetText),
                ),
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
        try {
          output = parseContentCopyOutput(JSON.parse(content));
        } catch (e) {
          parseError = e;
        }
      }
      if (!output) throw parseError;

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
        .update({
          where: { id },
          data: { status: 'FAILED', failReason: reason, compliance: Prisma.DbNull },
        })
        .catch(() => undefined);
      this.logger.warn(`内容文案生成失败(${id}): ${reason}`);
      throw new BusinessException({
        message: '文案生成失败，请重试或直接手写',
        errorCode: 'CONTENT_COPY_GENERATE_FAILED',
      });
    }
  }

  // ============================================
  // 卡片组生成（sceneKey content_carousel，P3:CAROUSEL 分化）
  // xhs-cards 管线系统化：LLM 按 prompt 资产产 ContentCarouselOutput，
  // 渲染/合成在 admin 前端（fillCardsHtml + 截图，见 ROADMAP 决策 6），产物图经
  // attachGeneratedAssets 回填 generatedAssetIds。
  // ============================================

  /**
   * 生成小红书卡片组物料：DRAFT/READY/FAILED → GENERATING →（LLM + 合规）→ READY | FAILED。
   * 复用 generateCopy 骨架（CAS 抢占 / 调用+解析重试一次 / 合规拦截落 FAILED）；
   * 出参大（4-7 页 fields JSON），maxTokens 与超时放宽。
   */
  async generateCarousel(id: string, adminId?: string) {
    const task = await this.findTask(id);

    const resolved = await this.agentResolver.resolve('content_carousel');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new BusinessException({
        message: 'LLM 未配置，请先在平台参数或 AI 配置中心接入',
        errorCode: 'LLM_NOT_CONFIGURED',
      });
    }

    const claimed = await this.prisma.contentTask.updateMany({
      where: { id, status: { in: ['DRAFT', 'READY', 'FAILED'] }, deletedAt: null },
      data: {
        status: 'GENERATING',
        failReason: null,
        compliance: Prisma.DbNull,
        updatedById: adminId,
      },
    });
    if (claimed.count === 0) {
      throw new BusinessException({
        message: '任务状态已变化，请刷新后重试',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }

    try {
      const style = await this.resolveStyleSnapshot(task.styleTemplateId);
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
      let output: ContentCarouselOutput | null = null;
      let parseError: unknown = new Error('生成结果为空');
      for (let attempt = 0; attempt < 2 && !output; attempt++) {
        const content = await this.llmClient.chatJson({
          messages: [
            {
              role: 'system',
              content: this.withTemplateStyle(
                this.withPersona(
                  this.withIndustry(
                    this.buildCarouselPrompt(productText, knowledgeText, assetText),
                  ),
                  persona,
                ),
                style.styleSection,
              ),
            },
            { role: 'user', content: `主题/目的：${task.brief}` },
          ],
          model: resolved.model,
          thinkingParam: resolved.thinkingParam,
          temperature: resolved.temperature ?? 0.8,
          maxTokens: 8000, // 4-7 页 fields JSON 体积大，小了截断致解析失败
          timeoutMs: 120_000,
          apiUrl: resolved.apiUrl,
          apiKey: resolved.apiKey,
          trace: {
            sceneKey: 'content_carousel',
            llmConfigId: resolved.llmConfigId,
            refType: 'content_task',
            refId: id,
          },
        });
        try {
          output = parseContentCarouselOutput(JSON.parse(content));
        } catch (e) {
          parseError = e;
        }
      }
      if (!output) throw parseError;

      const hitWords = this.checkCarouselCompliance(output);
      const complianceRecord = {
        ok: hitWords.length === 0,
        ...(hitWords.length ? { words: hitWords } : {}),
        checkedAt: new Date().toISOString(),
      };
      if (hitWords.length > 0) {
        await this.prisma.contentTask.update({
          where: { id },
          data: {
            status: 'FAILED',
            output,
            compliance: complianceRecord,
            styleSnapshot: style.snapshot as unknown as Prisma.InputJsonValue,
            failReason: `合规拦截：命中禁用词「${hitWords.join('、')}」，请调整主题后重新生成（词表可在平台参数 → 客服与合规维护）`,
          },
        });
        throw new BusinessException({
          message: `卡片组未通过合规校验，命中禁用词：${hitWords.join('、')}`,
          errorCode: 'CONTENT_COMPLIANCE_BLOCKED',
        });
      }

      return this.prisma.contentTask.update({
        where: { id },
        data: {
          status: 'READY',
          output,
          compliance: complianceRecord,
          styleSnapshot: style.snapshot as unknown as Prisma.InputJsonValue,
          failReason: null,
        },
      });
    } catch (err: any) {
      if (err instanceof BusinessException && err.errorCode === 'CONTENT_COMPLIANCE_BLOCKED') {
        throw err;
      }
      const reason = String(err?.message ?? err).slice(0, 500);
      await this.prisma.contentTask
        .update({
          where: { id },
          data: { status: 'FAILED', failReason: reason, compliance: Prisma.DbNull },
        })
        .catch(() => undefined);
      this.logger.warn(`卡片组生成失败(${id}): ${reason}`);
      throw new BusinessException({
        message: '卡片组生成失败，请重试或调整主题',
        errorCode: 'CONTENT_CAROUSEL_GENERATE_FAILED',
      });
    }
  }

  /**
   * 单页重写（预览溢出/文案不满意时的修复循环）：只重写指定页 fields，
   * 整组上下文随 prompt 保持论证链一致；产物过合规后原位替换。
   */
  async regenerateCarouselPage(
    id: string,
    pageIndex: number,
    instruction?: string,
    adminId?: string,
  ) {
    const task = await this.findTask(id);
    if (task.status !== 'READY') {
      throw new BusinessException({
        message: '仅「待分发」状态可重写单页',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }
    const output = parseContentCarouselOutput(task.output ?? null);
    if (!output || !output.pages[pageIndex]) {
      throw new BusinessException({
        message: '卡片组产物不存在或页码无效，请先生成卡片组',
        errorCode: 'CONTENT_TASK_VARIANT_MISSING',
      });
    }

    const resolved = await this.agentResolver.resolve('content_carousel');
    if (!resolved.apiUrl || !resolved.apiKey) {
      throw new BusinessException({
        message: 'LLM 未配置，请先在平台参数或 AI 配置中心接入',
        errorCode: 'LLM_NOT_CONFIGURED',
      });
    }

    const page = output.pages[pageIndex];
    const others = output.pages
      .map((p, i) => (i === pageIndex ? null : `${i + 1}. ${p.prototype}`))
      .filter(Boolean)
      .join('，');
    // 生成时快照的文风段：单页重写保持整组文风一致（无快照的存量任务不拼，行为不变）
    const snapshot = parseContentStyleSnapshot(task.styleSnapshot ?? null);
    const styleSection = snapshot
      ? buildStyleSection(snapshot.templateName ?? '风格模板', snapshot.textConfig)
      : undefined;
    const content = await this.llmClient.chatJson({
      messages: [
        {
          role: 'system',
          content: `你是小红书卡片组文案修复助手。整组卡片共 ${output.pages.length} 页（${others}），请只重写第 ${pageIndex + 1} 页（原型 ${page.prototype}）。保持文本标记约定（[[高亮]]、\\n 分行、"主文|注脚"）与密度红线。
${instruction ? `\n## 修复要求（运营指定）\n${instruction}` : '\n## 修复要求\n降低本页文案密度，确保不溢出画布（优先删句，不压缩必要信息）'}

## 输出 JSON（只返回该页对象，不要其他内容）
{"prototype":"${page.prototype}","fields":{...按原字段名输出全部文案}}${styleSection ? `\n\n${styleSection}` : ''}`,
        },
        { role: 'user', content: `当前页面内容：\n${JSON.stringify(page, null, 2)}` },
      ],
      model: resolved.model,
      thinkingParam: resolved.thinkingParam,
      temperature: resolved.temperature ?? 0.7,
      maxTokens: 3000,
      timeoutMs: 60_000,
      apiUrl: resolved.apiUrl,
      apiKey: resolved.apiKey,
      trace: {
        sceneKey: 'content_carousel',
        llmConfigId: resolved.llmConfigId,
        refType: 'content_task',
        refId: id,
      },
    });

    // 宽容解析：{prototype,fields} 或裸 fields 均收；原型沿用原页
    let fields: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(content);
      fields = (parsed?.fields ?? parsed) as Record<string, unknown>;
      if (typeof fields !== 'object' || fields === null || Object.keys(fields).length === 0) {
        fields = null;
      }
    } catch {
      /* 落入下方统一报错 */
    }
    if (!fields) {
      throw new BusinessException({
        message: '单页重写解析失败，请重试',
        errorCode: 'CONTENT_CAROUSEL_GENERATE_FAILED',
      });
    }

    const nextPage: XhsCardPage = { prototype: page.prototype, fields };
    const hitWords = this.checkCarouselCompliance({
      ...output,
      pages: output.pages.map((p, i) => (i === pageIndex ? nextPage : p)),
    });
    if (hitWords.length > 0) {
      throw new BusinessException({
        message: `重写结果命中禁用词：${hitWords.join('、')}，请重试`,
        errorCode: 'CONTENT_COMPLIANCE_BLOCKED',
      });
    }

    const pages = output.pages.map((p, i) => (i === pageIndex ? nextPage : p));
    const updated = await this.prisma.contentTask.update({
      where: { id },
      data: { output: { ...output, pages }, updatedById: adminId },
    });
    return { ...updated, page: nextPage, pageIndex };
  }

  /** 合成图片回填（admin 前端截图上传后调用）：READY 态覆盖写 generatedAssetIds */
  async attachGeneratedAssets(id: string, assetIds: string[], adminId?: string) {
    if (!assetIds.length) {
      throw new BusinessException({
        message: '缺少合成图片',
        errorCode: 'CONTENT_ASSET_MISSING',
      });
    }
    const assets = await this.prisma.contentAsset.findMany({
      where: { id: { in: assetIds }, type: 'IMAGE', deletedAt: null },
      select: { id: true },
    });
    if (assets.length !== assetIds.length) {
      throw new BusinessException({
        message: '存在无效或非图片素材，请重新上传合成',
        errorCode: 'CONTENT_ASSET_MISSING',
      });
    }
    const claimed = await this.prisma.contentTask.updateMany({
      where: { id, status: 'READY', deletedAt: null },
      data: { generatedAssetIds: assetIds, updatedById: adminId },
    });
    if (claimed.count === 0) {
      throw new BusinessException({
        message: '任务状态已变化（仅「待分发」可回填合成图），请刷新后重试',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }
    return this.findTask(id);
  }

  /**
   * 公域物料派发（P3）：READY → EXPORTED + assigneeId，并发企微应用消息通知责任发布人。
   * 派发 ≠ 发布：销售在物料页保存图片/复制文案后于平台手动发布（P1 红线内人工操作）。
   * assigneeId 语义统一为「内容任务责任发布人」：朋友圈场景解析为发表成员（resolveAssigneeReceiver），
   * 公域场景即负责发布的销售；通知失败/企微未配置不回滚派发（物料页本身可见）。
   */
  async dispatch(id: string, assigneeId: string, adminId?: string) {
    const task = await this.findTask(id);
    if (task.channel === 'WECOM_MOMENT') {
      throw new BusinessException({
        message: '企微朋友圈通道请使用「转朋友圈草稿」，不走物料派发',
        errorCode: 'CONTENT_TASK_CHANNEL_MISMATCH',
      });
    }
    if (task.status !== 'READY') {
      throw new BusinessException({
        message: '仅「待分发」状态可派发',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }
    const employee = await this.prisma.employee
      .findUnique({ where: { id: assigneeId }, select: { id: true, wecomUserid: true } })
      .catch(() => null);
    if (!employee) {
      throw new BusinessException({
        message: '负责成员不存在，请重新选择',
        errorCode: 'CONTENT_ASSIGNEE_NOT_FOUND',
      });
    }

    const claimed = await this.prisma.contentTask.updateMany({
      where: { id, status: 'READY', deletedAt: null },
      data: { status: 'EXPORTED', assigneeId, updatedById: adminId },
    });
    if (claimed.count === 0) {
      throw new BusinessException({
        message: '任务状态已变化，请刷新后重试',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }

    if (employee.wecomUserid) {
      await this.notifyAssignee(id, task, employee.wecomUserid).catch((err) => {
        this.logger.warn(`派发通知发送失败(${id}): ${String(err?.message ?? err).slice(0, 200)}`);
      });
    }
    this.logger.log(`公域物料已派发: ${id} → assignee=${assigneeId}（销售手动发布）`);
    return this.findTask(id);
  }

  /** 企微应用消息通知责任发布人（自建应用未配置时静默跳过，同 kf-escalation 先例） */
  private async notifyAssignee(
    id: string,
    task: { title: string; output: unknown },
    touser: string,
  ) {
    const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
    const secret = this.settings.get('WX_WORK_SECRET') ?? '';
    if (!corpId || !secret) return;
    const serverUrl = resolveServerUrl(this.settings);
    const output = (task.output ?? null) as { titleOptions?: string[] } | null;
    const mainTitle = output?.titleOptions?.[0]?.trim() || task.title;
    // text 消息上限 2048 字节：链接被截断就打不开，超长时砍主推标题行
    let text = `📋 小红书物料已派给你\n《${mainTitle}》\n图片按序保存、文案一键复制：\n${serverUrl}/sidebar/#/materials/${id}`;
    if (Buffer.byteLength(text, 'utf8') > 2000) {
      text = `📋 小红书物料已派给你\n图片按序保存、文案一键复制：\n${serverUrl}/sidebar/#/materials/${id}`;
    }
    await this.wecomApi.sendMessage(await this.wecomApi.getAccessToken(corpId, secret), {
      touser,
      msgtype: 'text',
      agentid: Number(this.settings.get('WX_WORK_AGENT_ID') ?? '0'),
      text: { content: text },
    });
  }

  /**
   * 员工端派发（M5-M1）：READY 态写范围标记 + staffDispatchedAt，不改状态机
   * （与企微链路并存互不干扰；员工端可见性 = 有标记 + 会话范围匹配）。
   * 范围三类各一值可组合（经销商含下级辖区 / 门店 / 指定员工），至少一项（shared refine）；
   * dealerPath 服务端按 dealer 字典 parentExternalId 链解析，不由客户端传。
   * 重复派发覆盖上次范围（拍平列语义；未选的类型清空）。
   */
  async dispatchToStaff(id: string, scope: ContentTaskDispatchStaffScope, adminId?: string) {
    await this.findTask(id);
    if (!(await this.isReady(id))) {
      throw new BusinessException({
        message: '仅「待分发」状态可派发到员工端，请刷新后重试',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }

    const data: Prisma.ContentTaskUncheckedUpdateManyInput = {
      staffDispatchedAt: new Date(),
      updatedById: adminId,
      // 覆盖语义：先清全部范围列，再写本次选中项
      staffDealerExternalId: null,
      staffDealerPath: Prisma.DbNull,
      staffStoreId: null,
      staffAccountId: null,
    };
    if (scope.dealerExternalId !== undefined) {
      const dealer = await this.prisma.dealer.findUnique({
        where: { externalId: scope.dealerExternalId },
        select: { externalId: true, parentExternalId: true, isActive: true },
      });
      if (!dealer || !dealer.isActive) {
        throw new BusinessException({
          message: '经销商不存在或已停用，请重新选择',
          errorCode: 'CONTENT_DISPATCH_TARGET_NOT_FOUND',
        });
      }
      data.staffDealerExternalId = dealer.externalId;
      data.staffDealerPath = await this.buildDealerPath(dealer.parentExternalId);
    }
    if (scope.storeExternalId !== undefined) {
      const store = await this.prisma.store.findFirst({
        where: { externalId: scope.storeExternalId, deletedAt: null },
        select: { externalId: true },
      });
      if (!store?.externalId) {
        throw new BusinessException({
          message: '门店不存在或未同步一物一码目录，请重新选择',
          errorCode: 'CONTENT_DISPATCH_TARGET_NOT_FOUND',
        });
      }
      data.staffStoreId = store.externalId;
    }
    if (scope.staffAccountId !== undefined) {
      const staff = await this.prisma.staffAccount.findUnique({
        where: { id: scope.staffAccountId },
        select: { id: true, isActive: true },
      });
      if (!staff || !staff.isActive) {
        throw new BusinessException({
          message: '员工不存在或已停用，请重新选择',
          errorCode: 'CONTENT_DISPATCH_TARGET_NOT_FOUND',
        });
      }
      data.staffAccountId = staff.id;
    }

    const claimed = await this.prisma.contentTask.updateMany({
      where: { id, status: 'READY', deletedAt: null },
      data,
    });
    if (claimed.count === 0) {
      throw new BusinessException({
        message: '任务状态已变化（仅「待分发」可派发），请刷新后重试',
        errorCode: 'CONTENT_TASK_LOCKED',
      });
    }
    this.logger.log(`员工端已派发: ${id} → ${JSON.stringify(scope)}`);
    return this.findTask(id);
  }

  /** dealer 上级链（不含本级；parentExternalId 逐级上溯，10 层上限防御数据环） */
  private async buildDealerPath(parentExternalId: number | null): Promise<number[]> {
    const path: number[] = [];
    let cur = parentExternalId;
    while (cur !== null && path.length < 10) {
      path.push(cur);
      const parent = await this.prisma.dealer.findUnique({
        where: { externalId: cur },
        select: { parentExternalId: true },
      });
      cur = parent?.parentExternalId ?? null;
    }
    return path;
  }

  /**
   * 派发效果视图（M5-M1）：按任务聚合回执（派发数/已成稿/已发布 + 每人明细）。
   * 派发数 = 按员工端范围矩阵反向命中的在册员工数（receipt 只在首次访问后才存在，
   * 用在册员工计数才反映真实触达；HQ 员工恒全量可见一并计入）。
   */
  async getStaffDispatch(id: string) {
    const task = await this.findTask(id);
    const dispatched =
      task.staffDispatchedAt != null &&
      (task.staffDealerExternalId != null ||
        task.staffStoreId != null ||
        task.staffAccountId != null);
    if (!dispatched) {
      return {
        dispatched: false,
        scope: null,
        dispatchedAt: null,
        stats: { dispatched: 0, remixed: 0, published: 0 },
        receipts: [],
      };
    }

    const receiverWhere: Prisma.StaffAccountWhereInput = {
      isActive: true,
      OR: [
        { scope: 'HQ' }, // HQ 员工全量可见（员工端范围矩阵）
        ...(task.staffAccountId ? [{ id: task.staffAccountId }] : []),
        ...(task.staffStoreId
          ? [{ scope: { in: ['STORE', 'SELF'] }, dealerId: task.staffStoreId }]
          : []),
        ...(task.staffDealerExternalId
          ? [
              {
                scope: 'DEALER',
                OR: [
                  { dealerId: task.staffDealerExternalId },
                  { dealerPath: { array_contains: task.staffDealerExternalId } },
                ],
              },
            ]
          : []),
      ],
    };

    const [receiverCount, receipts] = await Promise.all([
      this.prisma.staffAccount.count({ where: receiverWhere }),
      this.prisma.staffContentReceipt.findMany({
        where: { contentTaskId: id },
        include: { staffAccount: { select: { name: true, scope: true, dealerName: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    return {
      dispatched: true,
      scope: {
        dealerExternalId: task.staffDealerExternalId,
        storeId: task.staffStoreId,
        staffAccountId: task.staffAccountId,
      },
      dispatchedAt: task.staffDispatchedAt,
      stats: {
        dispatched: receiverCount,
        remixed: receipts.filter((r) => r.status === 'REMIXED').length,
        published: receipts.filter((r) => r.status === 'PUBLISHED').length,
      },
      receipts: receipts.map((r) => ({
        id: r.id,
        staffAccountId: r.staffAccountId,
        staffName: r.staffAccount?.name ?? null,
        staffScope: r.staffAccount?.scope ?? null,
        dealerName: r.staffAccount?.dealerName ?? null,
        status: r.status,
        publishedPlatforms: Array.isArray(r.publishedPlatforms)
          ? (r.publishedPlatforms as string[])
          : [],
        publishedAt: r.publishedAt,
        createdAt: r.createdAt,
      })),
    };
  }

  /** READY 预检（与 CAS 同口径：仅 READY + 未删可派发） */
  private async isReady(id: string): Promise<boolean> {
    const row = await this.prisma.contentTask.findFirst({
      where: { id, status: 'READY', deletedAt: null },
      select: { id: true },
    });
    return !!row;
  }

  /** 卡片组合规：标题/正文/标签/全部页面文本拼接查禁用词，返回命中词 */
  private checkCarouselCompliance(output: ContentCarouselOutput): string[] {
    if (!this.contentComplianceEnabled()) return [];
    const texts: string[] = [...output.titleOptions, output.body, ...output.hashtags];
    for (const page of output.pages) {
      collectStrings(page.fields, texts);
    }
    const result: ComplianceCheckResult = this.compliance.checkWords(texts.join('\n'));
    return result.ok === false ? result.words : [];
  }

  private buildCarouselPrompt(
    productText: string,
    knowledgeText: string,
    assetText: string,
  ): string {
    return `你是私域运营的小红书内容物料助手，为商家生产一组可直接发布的小红书图文卡片物料。

${XHS_CARDS_GUIDE}

## 输出 JSON（只返回 JSON，不要其他内容；严格按示例形状，pages 4-7 张，首张 cover、末张 lab）
${XHS_CARDS_EXAMPLE}

## 商品资料
${productText}

## 参考资料（知识库检索）
${knowledgeText}

## 选用素材（生成时可参考其内容方向）
${assetText}`;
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

  /** 任务级风格段（全 prompt 末位，任务级显式选择覆盖场景级人设）；无模板原样返回（零回归） */
  private withTemplateStyle(basePrompt: string, section?: string): string {
    return section ? `${basePrompt}\n\n${section}` : basePrompt;
  }

  /**
   * 解析任务所选风格模板 → prompt 文风段 + 生成快照。
   * 未选 / 模板已删或停用（ARCHIVED）→ 默认基线快照（templateId null、CLASSIC_BLUE）、
   * styleSection 为 undefined（prompt 与现状逐字节一致）；命中 → 渲染文风段 + 快照落库，
   * 模板后续编辑/停用不影响历史任务（重渲染与单页重写读快照）。
   */
  private async resolveStyleSnapshot(
    templateId?: string | null,
  ): Promise<{ styleSection?: string; snapshot: ContentStyleSnapshot }> {
    const template = templateId
      ? await this.prisma.contentStyleTemplate
          .findFirst({ where: { id: templateId, deletedAt: null, status: 'ACTIVE' } })
          .catch(() => null)
      : null;
    if (!template) {
      return {
        snapshot: {
          templateId: null,
          templateName: null,
          visualTheme: DEFAULT_VISUAL_THEME,
          textConfig: parseContentStyleTextConfig({}),
          snapshottedAt: new Date().toISOString(),
        },
      };
    }
    const textConfig = parseContentStyleTextConfig(template.textConfig);
    return {
      styleSection: buildStyleSection(template.name, textConfig),
      snapshot: {
        templateId: template.id,
        templateName: template.name,
        visualTheme: parseXhsVisualTheme(template.visualTheme),
        textConfig,
        snapshottedAt: new Date().toISOString(),
      },
    };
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
