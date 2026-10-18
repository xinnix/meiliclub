import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { CopilotContext, CopilotLlmService } from './copilot-llm.service';
import { SidebarProfileService } from './sidebar-profile.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';

export type CopilotEvent =
  | {
      type: 'intent';
      category: string;
      psychology: { anxiety: number; priceSensitivity: number; trust: number };
    }
  | { type: 'strategy'; strategy: string; delta: string }
  | { type: 'error'; strategy?: string; message: string }
  | {
      type: 'done';
      generationId: string;
      references: { title: string; url: string }[];
    };

const STRATEGIES = ['A_RATIONAL', 'B_EMOTIONAL', 'C_UPSELL'];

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
  ) {}

  /**
   * 编排：组装上下文 → 意图分类 → 3 策略并行流式 → 事件流
   * SSE 事件多路复用（type + strategy 标签），controller 逐事件 write
   */
  async *generateStream(
    externalUserId: string,
    member: { userId: string; corpId: string },
    signal?: AbortSignal,
    pastedConversation?: string,
  ): AsyncGenerator<CopilotEvent> {
    const { ctx, generationId, pastedId, contactId } = await this.prepare(
      externalUserId,
      member,
      pastedConversation,
    );

    // 1. 意图分类与知识检索并行（检索耗时藏在意图分类里，保 TTFT）
    const [analysis, knowledgeHits] = await Promise.all([
      // 用量埋点：一次侧边栏生成 = 一个 traceId（复用 generationId），意图分类 + 3 策略共享
      this.llm.classifyIntent(ctx, {
        traceId: generationId,
        refType: 'contact',
        refId: contactId ?? undefined,
      }),
      this.knowledge.retrieve(this.buildRetrievalQuery(ctx)).catch(() => []),
    ]);
    const knowledgeText = this.knowledge.formatForPrompt(knowledgeHits) || undefined;
    yield { type: 'intent', category: analysis.category, psychology: analysis.psychology };

    // 1.5 粘贴对话资产化：回填意图 + 意图自动写入客户标签（身份标签闭环）
    if (pastedId && contactId) {
      await this.finalizePasted(pastedId, contactId, analysis.category);
      // 粘贴对话资产化后异步刷新客户画像（fire-and-forget，不阻断 SSE 生成；服务内部节流）
      void this.customerProfileService
        .scheduleUpdate({ contactId, trigger: 'pasted_conversation' })
        .catch((err: any) => this.logger.warn(`画像更新失败(粘贴): ${err?.message}`));
    }

    // 2. 3 策略并行流：用队列把并行 producer 汇聚到单一 generator
    const queue: CopilotEvent[] = [];
    let waiter: (() => void) | null = null;
    let active = STRATEGIES.length;
    const emit = (e: CopilotEvent) => {
      queue.push(e);
      waiter?.();
      waiter = null;
    };

    for (const strategy of STRATEGIES) {
      void (async () => {
        try {
          for await (const delta of this.llm.streamStrategy(strategy, ctx, signal, knowledgeText, {
            traceId: generationId,
            refType: 'contact',
            refId: contactId ?? undefined,
          })) {
            emit({ type: 'strategy', strategy, delta });
          }
        } catch (err: any) {
          this.logger.warn(`策略 ${strategy} 生成失败: ${err.message}`);
          emit({ type: 'error', strategy, message: err?.message || '生成失败' });
        } finally {
          active -= 1;
          emit({ type: '__finished' } as unknown as CopilotEvent);
        }
      })();
    }

    while (active > 0 || queue.length > 0) {
      if (queue.length === 0) {
        await new Promise<void>((resolve) => {
          waiter = resolve;
        });
        continue;
      }
      const event = queue.shift()!;
      if ((event as any).type === '__finished') continue;
      yield event;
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
   */
  private async prepare(
    externalUserId: string,
    member: { userId: string; corpId: string },
    pastedConversation?: string,
  ): Promise<{
    ctx: CopilotContext;
    generationId: string;
    pastedId?: string;
    contactId?: string;
  }> {
    const profile = await this.profileService.getProfile(externalUserId, member);
    // 结构化记忆卡行（复用 getProfile 已建立的 Contact；失败降级为空，不阻断生成）
    const memoryLines = await this.contactMemory
      .listInjectable(profile.contact.id)
      .then((rows) => this.contactMemory.formatForPrompt(rows) || undefined)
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

    const generationId = `gen_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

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

    return { ctx, generationId, pastedId, contactId: profile.contact.id };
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
