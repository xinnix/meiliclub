import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import {
  ASSIST_BRIEF_MARK,
  ASSIST_TALK_MARK,
  CopilotContext,
  CopilotLlmService,
  IntentAnalysis,
} from './copilot-llm.service';
import { SidebarProfileService } from './sidebar-profile.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { UserServiceProfileService } from '../../service-desk/services/user-service-profile.service';

export type CopilotEvent =
  | { type: 'strategy'; strategy: string; delta: string }
  /** 合并生成（/sidebar/assist）给销售看的判断半 */
  | { type: 'brief'; delta: string }
  /** 合并生成把读数回传给界面：意图行与推荐档位随本次点击刷新；pushHint 驱动建议推送条目 */
  | {
      type: 'intent';
      category: string;
      psychology: IntentPsychology;
      generationId: string;
      pushHint?: IntentAnalysis['pushHint'] | null;
    }
  | { type: 'error'; strategy?: string; message: string }
  | { type: 'stage'; stage: 'retrieving' | 'thinking' }
  | {
      type: 'done';
      generationId: string;
      references: { title: string; url: string }[];
    };

/** 心理读数三维（与 shared CopilotIntentAnalysis 同形，assist 事件透传用） */
export type IntentPsychology = IntentAnalysis['psychology'];

/**
 * 合并流分段器：把一次流式输出按行首标记切成「给销售判断」与「给客户话术」两路 delta。
 *
 * 协议外输出（模型没按标记出）整体落 talk —— 等价于旧单策略语义，brief 缺失由前端
 * 用规则文案兜，不产生半截销售面板。标记可能被拆在两个 delta 里，故结尾最多扣住
 * mark.length-1 个字符不发（防「【话」这半截标记涌进销售面板）。
 */
export function createAssistSplitter() {
  let buf = '';
  let part: 'unknown' | 'brief' | 'talk' = 'unknown';
  let briefChars = 0;
  let talkChars = 0;

  /** s 结尾中「可能是 mark 前缀」的最长长度 */
  const markPrefixHold = (s: string, mark: string): number => {
    const max = Math.min(mark.length - 1, s.length);
    for (let n = max; n > 0; n--) {
      if (mark.startsWith(s.slice(s.length - n))) return n;
    }
    return 0;
  };

  const emit = (p: 'brief' | 'talk', delta: string) => {
    if (p === 'brief') briefChars += delta.length;
    else talkChars += delta.length;
    return { part: p, delta };
  };

  const push = (chunk: string): { part: 'brief' | 'talk'; delta: string }[] => {
    const out: { part: 'brief' | 'talk'; delta: string }[] = [];
    buf += chunk;

    if (part === 'unknown') {
      const lead = buf.replace(/^[\s\u3000]+/, '');
      if (!lead) {
        buf = '';
        return out;
      }
      // 前缀还不能定性（【/【判/【话）：等下一片再判
      if (
        lead.length < ASSIST_BRIEF_MARK.length &&
        (ASSIST_BRIEF_MARK.startsWith(lead) || ASSIST_TALK_MARK.startsWith(lead))
      ) {
        return out;
      }
      if (lead.startsWith(ASSIST_BRIEF_MARK)) {
        part = 'brief';
        buf = lead.slice(ASSIST_BRIEF_MARK.length);
      } else {
        // 不按协议出标记 ⇒ 全文当话术（旧语义），brief 给前端留规文案降级位
        part = 'talk';
        buf = lead;
      }
    }

    if (part === 'brief') {
      const idx = buf.indexOf(ASSIST_TALK_MARK);
      if (idx >= 0) {
        if (idx > 0) out.push(emit('brief', buf.slice(0, idx)));
        buf = buf.slice(idx + ASSIST_TALK_MARK.length);
        part = 'talk';
        if (buf) out.push(emit('talk', buf));
        buf = '';
        return out;
      }
      const hold = markPrefixHold(buf, ASSIST_TALK_MARK);
      const safe = buf.slice(0, buf.length - hold);
      if (safe) out.push(emit('brief', safe));
      buf = buf.slice(safe.length);
      return out;
    }

    if (buf) {
      out.push(emit('talk', buf));
      buf = '';
    }
    return out;
  };

  /** 流收尾：把拖着的尾巴按当前段刷出（unknown 当 talk） */
  const flush = () => {
    const out: { part: 'brief' | 'talk'; delta: string }[] = [];
    if (buf) {
      out.push(emit(part === 'talk' ? 'talk' : part === 'brief' ? 'brief' : 'talk', buf));
      buf = '';
    }
    return out;
  };

  return {
    push,
    flush,
    get briefChars() {
      return briefChars;
    },
    get talkChars() {
      return talkChars;
    },
  };
}

/** 策略白名单（controller 校验与 SendEventService 归因同源引用）；AUTO = 打法由模型自主决定 */
export const COPILOT_STRATEGIES = ['A_RATIONAL', 'B_EMOTIONAL', 'C_UPSELL', 'AUTO'] as const;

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
    gear?: string,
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
        gear,
      )) {
        yield { type: 'strategy', strategy, delta };
      }
    } catch (err: any) {
      this.logger.warn(`策略 ${strategy} 生成失败: ${err.message}`);
      yield { type: 'error', strategy, message: err?.message || '生成失败' };
    }
    yield { type: 'done', generationId, references: this.pickReferences(knowledgeHits) };
  }

  /**
   * 合并生成（一个按钮跑完）：读数 → 【给销售的判断】+【给客户的话术】两路 delta。
   *
   * 与旧双调用链的区分：/intent 后 /strategy 需要销售看见两个在途状态；本方法把
   * 它们焊成一个动作——读数（含粘贴）先跑，拿到 generationId 后一次流式出两半。
   * 粘贴对话只在 analyzeIntent 里资产化（与 streamStrategyOnce 同一原则：不重复落库），
   * 但必须作为最高优先级上下文再挂回 ctx——否则生成那一步看不到刚贴的对话。
   */
  async *streamAssist(
    externalUserId: string,
    member: { userId: string; corpId: string },
    strategy: string,
    signal?: AbortSignal,
    opts?: { pastedConversation?: string },
  ): AsyncGenerator<CopilotEvent> {
    const pastedConversation = opts?.pastedConversation?.trim() || undefined;

    // ① 读数：粘贴⇒ force 重算（意图必须基于最新对话）；未粘贴命中 120s 缓存则不烧调用
    const { analysis, generationId } = await this.analyzeIntent(externalUserId, member, {
      pastedConversation,
    });
    yield {
      type: 'intent',
      category: analysis.category,
      psychology: analysis.psychology,
      generationId,
      pushHint: analysis.pushHint ?? null,
    };

    // ② 上下文（不传 pastedConversation：已由 intent 路径落库，避免重复资产化）
    const { ctx, contactId } = await this.prepare(externalUserId, member, undefined, generationId);
    if (pastedConversation) ctx.pastedConversation = pastedConversation;

    yield { type: 'stage', stage: 'retrieving' };
    const knowledgeHits = await this.knowledge
      .retrieve(this.buildRetrievalQuery(ctx))
      .catch(() => []);
    const knowledgeText = this.knowledge.formatForPrompt(knowledgeHits) || undefined;
    yield { type: 'stage', stage: 'thinking' };

    const splitter = createAssistSplitter();
    let upstreamFailed = false;
    const forward = (segs: { part: 'brief' | 'talk'; delta: string }[]): CopilotEvent[] => {
      const evts: CopilotEvent[] = [];
      for (const s of segs) {
        evts.push(
          s.part === 'brief'
            ? { type: 'brief', delta: s.delta }
            : { type: 'strategy', strategy, delta: s.delta },
        );
      }
      return evts;
    };

    try {
      for await (const delta of this.llm.streamAssist(
        strategy,
        ctx,
        this.describeIntentRead(analysis),
        signal,
        knowledgeText,
        { traceId: generationId, refType: 'contact', refId: contactId ?? undefined },
      )) {
        for (const evt of forward(splitter.push(delta))) yield evt;
      }
      for (const evt of forward(splitter.flush())) yield evt;
    } catch (err: any) {
      this.logger.warn(`合并生成失败: ${err.message}`);
      upstreamFailed = true;
      yield { type: 'error', strategy, message: err?.message || '生成失败' };
    }

    // 话术半一字未出（模型只出了判断）：显式报错，不留空白面板
    // 上游已经报过错就不再补一条——否则真实原因（超时/鉴权）会被这句泛化文案盖掉
    if (!splitter.talkChars && !upstreamFailed) {
      yield { type: 'error', strategy, message: '话术没出来，再点一次试试' };
    }

    yield { type: 'done', generationId, references: this.pickReferences(knowledgeHits) };
  }

  /** 读数行人话：类别中文 + 三维数值，供 assist prompt 校准用（不进入客户可见正文） */
  private describeIntentRead(analysis: IntentAnalysis): string {
    const label = INTENT_LABELS[analysis.category] ?? analysis.category;
    const p = analysis.psychology;
    return `意图：${label}；焦虑 ${p.anxiety.toFixed(1)}、价格敏感 ${p.priceSensitivity.toFixed(1)}、信任 ${p.trust.toFixed(1)}`;
  }

  /** 参考标注：只认本轮命中条目的非空 sourceUrl（服务端权威，防编造标题/链接），上限与 KF/mall 对齐 */
  private pickReferences(hits: Awaited<ReturnType<KnowledgeService['retrieve']>>) {
    return hits
      .filter((h) => h.sourceUrl)
      .map((h) => ({ title: h.title, url: h.sourceUrl as string }))
      .slice(0, 2);
  }

  /** 检索 query：粘贴对话优先（尾 500 字），否则取最近会话（recentMessages 是新→旧，取头部才是「最近」） */
  private buildRetrievalQuery(ctx: CopilotContext): string {
    if (ctx.pastedConversation) return ctx.pastedConversation.slice(-500);
    const recent = (ctx.recentMessages ?? [])
      .slice(0, 4)
      .reverse()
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
