import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { CopilotContext, CopilotLlmService, IntentAnalysis } from './copilot-llm.service';
import { SidebarProfileService } from './sidebar-profile.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { UserServiceProfileService } from '../../service-desk/services/user-service-profile.service';

export type CopilotEvent =
  | { type: 'strategy'; strategy: string; delta: string }
  | { type: 'error'; strategy?: string; message: string }
  | { type: 'stage'; stage: 'retrieving' | 'thinking' }
  | {
      type: 'done';
      generationId: string;
      references: { title: string; url: string }[];
    };

/** 策略白名单（controller 校验与 SendEventService 归因同源引用） */
export const COPILOT_STRATEGIES = ['A_RATIONAL', 'B_EMOTIONAL', 'C_UPSELL'] as const;

/** 意图分析节流：同一客户+成员短时间内不重复跑 LLM（RedisService.set 以毫秒计） */
const INTENT_THROTTLE_MS = 120_000;

const INTENT_LABELS: Record<string, string> = {
  USAGE_CONSULTATION: '使用咨询',
  OBJECTION_PRICE: '价格异议',
  SAFETY_CONCERN: '安全顾虑',
  COMPLAINT: '投诉',
};

@Injectable()
export class CopilotGenerateService {
  private readonly logger = new Logger(CopilotGenerateService.name);

  constructor(
    private readonly llm: CopilotLlmService,
    private readonly profileService: SidebarProfileService,
    private readonly prisma: PrismaService,
    private readonly knowledge: KnowledgeService,
    private readonly customerProfileService: CustomerProfileService,
    private readonly contactMemory: ContactMemoryService,
    private readonly userServiceProfile: UserServiceProfileService,
    private readonly redis: RedisService,
  ) {}

  /**
   * 意图分析（非流式，独立于策略生成）：同一客户+成员 120s Redis 节流。
   * 粘贴对话（或 force）⇒ 跳过读缓存并覆写——上下文已变，旧意图必须作废。
   * generationId 在此铸造，strategy 端点回传做归因锚点（SendEvent 采纳率链路）。
   */
  async analyzeIntent(
    externalUserId: string,
    member: { userId: string; corpId: string },
    opts?: { pastedConversation?: string; force?: boolean },
  ): Promise<{ analysis: IntentAnalysis; generationId: string; cached: boolean }> {
    const pastedConversation = opts?.pastedConversation?.trim() || undefined;
    const force = Boolean(opts?.force) || Boolean(pastedConversation);
    const cacheKey = `sidebar:intent:${member.corpId}:${member.userId}:${externalUserId}`;
    if (!force) {
      const hit = await this.redis.get<{ analysis: IntentAnalysis; generationId: string }>(
        cacheKey,
      );
      if (hit) return { ...hit, cached: true };
    }

    const { ctx, generationId, pastedId, contactId } = await this.prepare(
      externalUserId,
      member,
      pastedConversation,
    );
    const analysis = await this.llm.classifyIntent(ctx, {
      traceId: generationId,
      refType: 'contact',
      refId: contactId ?? undefined,
    });

    // 粘贴对话资产化 + 意图回填/打标 + 画像刷新（原 analyze 流语义平移，现状保留）
    if (pastedId && contactId) {
      await this.finalizePasted(pastedId, contactId, analysis.category);
      void this.customerProfileService
        .scheduleUpdate({ contactId, trigger: 'pasted_conversation' })
        .catch((err: any) => this.logger.warn(`画像更新失败(粘贴): ${err?.message}`));
    }

    await this.redis.set(cacheKey, { analysis, generationId }, INTENT_THROTTLE_MS);
    return { analysis, generationId, cached: false };
  }

  /**
   * 单策略流式生成：事件序 stage×2（retrieving/thinking）→ strategy delta → done
   * （单策略失败发 error 后仍 done）。
   * generationId 由 /intent 铸造后回传（只做归因，不查库）；粘贴对话落库只发生在 intent 端点，
   * 此处不传 pastedConversation，避免重复资产化。
   * tone：理性↔感性滑杆 0-100（仅 A/B 策略有意义，透传 LLM 层注入风格倾向）
   */
  async *streamStrategyOnce(
    externalUserId: string,
    member: { userId: string; corpId: string },
    strategy: string,
    generationId: string,
    signal?: AbortSignal,
    tone?: number,
  ): AsyncGenerator<CopilotEvent> {
    const { ctx, contactId } = await this.prepare(externalUserId, member, undefined, generationId);
    yield { type: 'stage', stage: 'retrieving' };
    const knowledgeHits = await this.knowledge
      .retrieve(this.buildRetrievalQuery(ctx))
      .catch(() => []);
    const knowledgeText = this.knowledge.formatForPrompt(knowledgeHits) || undefined;
    yield { type: 'stage', stage: 'thinking' };
    try {
      for await (const delta of this.llm.streamStrategy(
        strategy,
        ctx,
        signal,
        knowledgeText,
        {
          traceId: generationId,
          refType: 'contact',
          refId: contactId ?? undefined,
        },
        tone,
      )) {
        yield { type: 'strategy', strategy, delta };
      }
    } catch (err: any) {
      this.logger.warn(`策略 ${strategy} 生成失败: ${err.message}`);
      yield { type: 'error', strategy, message: err?.message || '生成失败' };
    }
    yield { type: 'done', generationId, references: this.pickReferences(knowledgeHits) };
  }

  /** 参考标注：只认本轮命中条目的非空 sourceUrl（服务端权威，防编造标题/链接），上限与 KF/mall 对齐 */
  private pickReferences(hits: Awaited<ReturnType<KnowledgeService['retrieve']>>) {
    return hits
      .filter((h) => h.sourceUrl)
      .map((h) => ({ title: h.title, url: h.sourceUrl as string }))
      .slice(0, 2);
  }

  /** 检索 query：粘贴对话优先（尾 500 字），否则取最近会话消息拼接 */
  private buildRetrievalQuery(ctx: CopilotContext): string {
    if (ctx.pastedConversation) return ctx.pastedConversation.slice(-500);
    const recent = (ctx.recentMessages ?? [])
      .slice(-4)
      .map((m) => m.content)
      .join('\n');
    return recent.slice(-500);
  }

  /**
   * 组装生成上下文 + 生成 id（复用画像聚合的数据源）
   * 粘贴对话在此落库（资产化）：进"最近会话" + 供后期统一分析
   * generationId：strategy 端点回传复用（归因锚点）；不传则铸造新 id（intent 路径现状）
   */
  private async prepare(
    externalUserId: string,
    member: { userId: string; corpId: string },
    pastedConversation?: string,
    generationId?: string,
  ): Promise<{
    ctx: CopilotContext;
    generationId: string;
    pastedId?: string;
    contactId?: string;
  }> {
    const profile = await this.profileService.getProfile(externalUserId, member);
    // 结构化记忆卡行（复用 getProfile 已建立的 Contact；失败降级为空，不阻断生成）
    // 合并自声明偏好（经 contact.userId 桥接）；用户关闭 AI 个性化时源头返回 undefined
    const memoryRows = await this.contactMemory.listInjectable(profile.contact.id).catch(() => []);
    const memoryLines = await this.userServiceProfile
      .buildMemorySection(profile.contact.userId ?? null, { contactMemories: memoryRows })
      .catch(() => undefined);

    const ctx: CopilotContext = {
      contactNickname: profile.contact.nickname,
      intentLevel: profile.contact.intentLevel,
      tags: (profile.tags ?? []).map((t: any) => t.name),
      ordersSummary: this.buildOrdersSummary(profile.stats),
      recentMessages: (profile.recentMessages ?? []).map((m: any) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      })),
      pastedConversation: pastedConversation?.trim() || undefined,
      profileSummary: (profile.contact as any).profileSummary ?? undefined,
      memoryLines,
    };

    const gen = generationId ?? `gen_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

    let pastedId: string | undefined;
    if (ctx.pastedConversation) {
      try {
        const row = await this.prisma.pastedConversation.create({
          data: {
            memberUserId: member.userId,
            corpId: member.corpId,
            externalUserId,
            contactId: profile.contact.id,
            content: ctx.pastedConversation.slice(0, 5000),
            generationId,
          },
        });
        pastedId = row.id;
      } catch (err: any) {
        this.logger.warn(`粘贴对话落库失败: ${err.message}`);
      }
    }

    return { ctx, generationId: gen, pastedId, contactId: profile.contact.id };
  }

  /** 意图分类结果回填粘贴记录 + 意图标签自动写入 Contact.tags（去重，GENERAL 不打标） */
  private async finalizePasted(
    pastedId: string,
    contactId: string,
    category: string,
  ): Promise<void> {
    try {
      await this.prisma.pastedConversation.update({
        where: { id: pastedId },
        data: { intentCategory: category },
      });

      const label = INTENT_LABELS[category];
      if (!label) return;

      const contact = await this.prisma.contact.findUnique({
        where: { id: contactId },
        select: { tags: true },
      });
      const tags = Array.isArray(contact?.tags) ? (contact!.tags as any[]) : [];
      if (tags.some((t) => t.source === 'BEHAVIOR' && t.name === label)) return;

      await this.prisma.contact.update({
        where: { id: contactId },
        data: {
          tags: [...tags, { name: label, source: 'BEHAVIOR', at: new Date().toISOString() }] as any,
        },
      });
    } catch (err: any) {
      this.logger.warn(`粘贴对话意图回填/打标失败: ${err.message}`);
    }
  }

  /**
   * 更新客户画像（原「从对话生成用户标签」入口升级，vision §8：标签不是记忆）：
   * 粘贴对话已由 prepare 落库，强制重生成画像段落（force 绕过节流；锁定时返回 skippedReason）。
   * 标签副产品由画像服务写回 Contact.tags（BEHAVIOR 条目）。
   */
  async updateProfile(
    externalUserId: string,
    member: { userId: string; corpId: string },
    pastedConversation?: string,
  ): Promise<{
    summary: string | null;
    profileUpdatedAt: string | null;
    skippedReason: string | null;
  }> {
    const { contactId } = await this.prepare(externalUserId, member, pastedConversation);
    if (!contactId) throw new Error('未找到客户档案');

    const result = await this.customerProfileService.regenerate({
      contactId,
      trigger: 'manual',
    });

    const contact = await this.prisma.contact.findUnique({
      where: { id: contactId },
      select: { profileSummary: true, profileUpdatedAt: true },
    });
    return {
      summary: contact?.profileSummary ?? null,
      profileUpdatedAt: contact?.profileUpdatedAt?.toISOString() ?? null,
      skippedReason: result.skippedReason ?? null,
    };
  }

  private buildOrdersSummary(stats: any): string {
    if (!stats || stats.paidOrders === 0) return '暂无成交记录';
    const yuan = (stats.totalPaidAmountFen / 100).toFixed(0);
    return `已支付 ${stats.paidOrders} 单，累计约 ¥${yuan}`;
  }
}
