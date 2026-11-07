import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  CustomerProfileUpdate,
  parseCustomerProfileUpdate,
  PAID_LIKE_STATUSES,
} from '@wesale/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { SettingsService } from '../../settings/settings.service';
import { describeKfMessage } from '../../wechat-kf/services/kf-media-describe';

/** 触发来源（决定节流/开关语义：manual/admin = force 绕过节流与总开关，永不绕锁定） */
export type ProfileTrigger =
  | 'kf_message'
  | 'order_paid'
  | 'external_order_redeem'
  | 'pasted_conversation'
  | 'manual'
  | 'admin'
  | 'cron';

export interface ProfileUpdateRequest {
  /** contactId / externalUserId 至少一个；externalUserId 由服务端解析 Contact（身份不进 LLM 输入参数） */
  contactId?: string;
  externalUserId?: string;
  /** 订单触发时顺带传入省一次反查（OneID 另一条腿） */
  userId?: string | null;
  trigger: ProfileTrigger;
  /** manual/admin 绕过节流与总开关；永不绕过锁定（解锁是 admin 显式动作） */
  force?: boolean;
}

export interface ProfileUpdateResult {
  updated: boolean;
  skippedReason?:
    | 'disabled'
    | 'locked'
    | 'no_material'
    | 'claim_failed'
    | 'llm_failed'
    | 'contact_not_found';
  summary?: string;
}

interface TagItem {
  name: string;
  source: 'CHANNEL' | 'LIVECODE' | 'BEHAVIOR' | 'MANUAL';
  refId?: string;
  at: string;
}

const ORDER_SOURCE_LABEL: Record<string, string> = {
  KF_SESSION: '客服会话',
  MINIAPP: '小程序',
  ADMIN_MANUAL: '后台手工',
  POINTS_REDEEM: '积分兑换',
  COUPON_REDEEM: '兑换卡',
};

const ROUTE_INTENT_LABEL: Record<string, string> = {
  OFF_TOPIC: '闲聊',
  CONSULT: '咨询',
  SALES: '购买',
  AFTERSALE: '售后',
  UNKNOWN: '未知',
};

const INTENT_LEVEL_LABEL: Record<string, string> = {
  UNKNOWN: '未知',
  LOW: '低',
  MEDIUM: '中',
  HIGH: '高',
  CLOSING: '迫单',
};

/** BEHAVIOR 标签保留上限（防 Contact.tags Json 膨胀；MANUAL/LIVECODE 条目不受限） */
const BEHAVIOR_TAG_CAP = 12;

const SYSTEM_PROMPT = `你是电商私域商家的客户画像分析师。根据下方素材，为该客户撰写一段自然语言画像，并抽取结构化记忆条目，供销售顾问与 AI 客服作为长期记忆上下文使用。

## 写作要求
- 一段话 150-300 字，段内用分号或换行区分主题（喜好/消费习惯/禁忌/关注点），不用 Markdown 标题、不用序号列表
- 每个主题写成一个可独立展示的短句（以分号/句号收尾，单句硬上限 40 字，超了拆成两条），一句只说一个主题——销售界面按分号/句号拆成画像要点行逐条展示
- 同一主题的多个证据只挑最关键的一个数字/商品名写进短句，不罗列全部细节——把订单号、多个商品名、多个金额堆进一句是典型错误
- 禁忌类信息用明确词直述（过敏/不耐受/忌口/禁忌/孕期/哺乳期等），不用「可能不适合」这类含糊表述——界面靠这些词把禁忌识别置顶
- 按优先级覆盖：喜好（品类/场景/价格带）、消费习惯（周期/渠道/决策风格）、禁忌（过敏史/成分禁忌/沟通雷区）、关注点（异议/顾虑因素）
- 事件越近权重越大；「现有画像」中的结论未被新事件推翻才延续，被新证据推翻则以新事件为准改写
- 只写素材中有依据的结论，宁缺毋滥；商品名/金额/时间原样取自素材，禁止编造
- 用第三人称陈述句，可直接作为 prompt 上下文段落嵌入

## 记忆抽取要求（memories）
- 只从素材提取有明确依据的结构化事实，宁缺毋滥；每条必须能在素材中指出原句依据，excerpt 摘录该原句（≤120 字）
- type 取值：PREFERENCE(偏好)/TABOO(禁忌)/CYCLE(周期)/HISTORY(历史承诺与顾虑)/CONTEXT(场景)/AUTHORIZATION(授权偏好)
- subject 为 2-12 字主题词（如「过敏原」「香型偏好」「复购周期」）；**「现有结构化记忆」中已有的条目优先原样沿用其 subject**（同主题更新而非另立新词）
- confidence 自评：素材有明确原话 ≥0.8；多事件归纳/推测 0.5-0.7；纯猜测不写
- retractions 只列被新证据**明确推翻**的「现有结构化记忆」条目（写 reason），没有把握就不列；未列出的现有记忆一律视为继续有效

## 输出
只返回一个 JSON 对象，不要任何其他文字：
{"summary":"画像段落","tags":["标签1"],"memories":[{"type":"TABOO","subject":"过敏原","content":"对山椒素过敏，外用含辣产品会红肿","confidence":0.9,"excerpt":"我对辣椒过敏，上次用了就红肿"}],"retractions":[{"type":"PREFERENCE","subject":"香型","reason":"客户澄清已不用香水"}]}
- tags：从素材萃取的 2-6 字描述词（最多 8 个），无充分依据返回 []
- memories/retractions 无则返回 []；summary 缺失或空串视为失败`;

function buildProfileSystemPrompt(persona?: string): string {
  if (!persona?.trim()) return SYSTEM_PROMPT;
  return `${SYSTEM_PROMPT}\n\n## 人设与语气（运营配置，优先遵守）\n${persona.trim()}`;
}

/** 相对时间标注：时间衰减的载体（LLM 据此判断事件远近） */
function formatRelativeTime(date: Date, now: Date): string {
  const ms = Math.max(0, now.getTime() - date.getTime());
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} 个月前`;
  return `${Math.floor(months / 12)} 年前`;
}

/**
 * 客户画像段落化（记忆库雏形，vision §8：标签不是记忆）
 * 画像 = Contact.profileSummary 一段自然语言，随客户行为自动更新（越近权重越大）。
 * 更新 = 组装带相对时间的事件素材 + 旧画像 → LLM 全量重生成 → 覆盖写；
 * 节流用 DB 条件更新原子抢占（不用 Redis 锁）；LLM 失败回滚节流水位。
 * 独立 Module 单次声明（带 @Cron 的服务多模块重复 providers 会多实例多次触发）。
 */
@Injectable()
export class CustomerProfileService {
  private readonly logger = new Logger(CustomerProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly contactMemory: ContactMemoryService,
  ) {}

  /** 事件触发唯一入口（调用方一律 void ....catch()） */
  scheduleUpdate(req: ProfileUpdateRequest): Promise<ProfileUpdateResult> {
    return this.run(req);
  }

  /** 显式再生（侧边栏按钮 / admin 按钮 / Cron 兜底）：force = 绕过节流与总开关，锁定仍拦截 */
  regenerate(req: ProfileUpdateRequest): Promise<ProfileUpdateResult> {
    return this.run({ ...req, force: true });
  }

  /**
   * 批量刷新滞后画像（AgentTrigger PROFILE_REFRESH 复用入口，2026-10-12 外科抽取）。
   * 与事件驱动/Cron 兜底不双跑：stale 过滤（profileUpdatedAt 滞后）+ regenerate 内部
   * tryClaim 节流 + profileLockedAt 锁三重兜底，重叠执行只有一方真正更新。
   */
  async refreshStaleBatch(
    limit: number,
  ): Promise<{ scanned: number; refreshed: number; failed: number }> {
    const since = new Date(Date.now() - 7 * 86_400_000);
    // Prisma 不支持列间比较 → 走 lastActiveAt 索引取窗口后内存过滤
    const rows = await this.prisma.contact.findMany({
      where: { lastActiveAt: { gte: since }, status: { not: 'ARCHIVED' } },
      select: { id: true, lastActiveAt: true, profileUpdatedAt: true, metadata: true },
      orderBy: { lastActiveAt: 'desc' },
      take: 500,
    });
    const stale = rows
      .filter((r) => !(r.metadata as Record<string, unknown> | null)?.profileLockedAt)
      .filter((r) => !r.profileUpdatedAt || r.lastActiveAt > r.profileUpdatedAt)
      .slice(0, limit);
    let refreshed = 0;
    let failed = 0;
    for (const r of stale) {
      await this.regenerate({ contactId: r.id, trigger: 'cron' })
        .then(() => refreshed++)
        .catch((err: Error) => {
          failed++;
          this.logger.warn(`[customer-profile] 批量刷新失败 ${r.id}: ${err?.message}`);
        });
    }
    return { scanned: stale.length, refreshed, failed };
  }

  /** 每日低峰兜底：刷新「有变动但画像滞后」的活跃客户（事件触发覆盖不到的，如兑换单/离线期变动） */
  @Cron('30 4 * * *')
  async refreshStaleProfiles(): Promise<void> {
    if (this.settings.get('PROFILE_AUTO_UPDATE_ENABLED') === 'false') return;
    const limit = Number(this.settings.get('PROFILE_CRON_BATCH_LIMIT') ?? '50') || 50;
    const result = await this.refreshStaleBatch(limit);
    if (result.scanned) {
      this.logger.log(`[customer-profile] Cron 兜底刷新 ${result.scanned} 个客户画像`);
    }
  }

  private async run(req: ProfileUpdateRequest): Promise<ProfileUpdateResult> {
    const contact = await this.resolveContact(req);
    if (!contact) return { updated: false, skippedReason: 'contact_not_found' };
    // 锁定（metadata.profileLockedAt）优先级最高：人工修正不被自动化覆盖
    if ((contact.metadata as Record<string, unknown> | null)?.profileLockedAt) {
      return { updated: false, skippedReason: 'locked' };
    }
    if (!req.force && this.settings.get('PROFILE_AUTO_UPDATE_ENABLED') === 'false') {
      return { updated: false, skippedReason: 'disabled' };
    }
    const materials = await this.buildMaterials(contact);
    if (!materials) return { updated: false, skippedReason: 'no_material' };

    const oldUpdatedAt = contact.profileUpdatedAt;
    if (!(await this.tryClaim(contact.id, req.force === true))) {
      return { updated: false, skippedReason: 'claim_failed' };
    }
    const result = await this.callLlm(materials, contact.id);
    if (!result) {
      // LLM 失败回滚节流水位，防客户静默卡死一个周期
      await this.prisma.contact.updateMany({
        where: { id: contact.id },
        data: { profileUpdatedAt: oldUpdatedAt },
      });
      return { updated: false, skippedReason: 'llm_failed' };
    }
    await this.persist(contact.id, result, req.trigger);
    this.logger.log(
      `[customer-profile] ${req.trigger} 更新画像 contact=${contact.id} 标签:${result.tags.join('、') || '无'} 记忆:+${result.memories.length}/-${result.retractions.length}`,
    );
    return { updated: true, summary: result.summary };
  }

  private async resolveContact(req: ProfileUpdateRequest) {
    if (req.contactId) {
      return this.prisma.contact.findUnique({
        where: { id: req.contactId },
        include: { user: { select: { totalPaidFen: true, pointsBalance: true } } },
      });
    }
    if (req.externalUserId) {
      // externalUserId 与 openId 同体系（KF 回调 upsert 用 openId 键），先 unique 再回退
      const byExternal = await this.prisma.contact.findUnique({
        where: { externalUserId: req.externalUserId },
        include: { user: { select: { totalPaidFen: true, pointsBalance: true } } },
      });
      if (byExternal) return byExternal;
      return this.prisma.contact.findFirst({
        where: { openId: req.externalUserId },
        include: { user: { select: { totalPaidFen: true, pointsBalance: true } } },
      });
    }
    if (req.userId) {
      return this.prisma.contact.findFirst({
        where: { userId: req.userId },
        orderBy: { lastActiveAt: 'desc' },
        include: { user: { select: { totalPaidFen: true, pointsBalance: true } } },
      });
    }
    return null;
  }

  /** DB 条件更新原子抢占节流水位（并发触发只有一个能通过） */
  private async tryClaim(contactId: string, force: boolean): Promise<boolean> {
    const intervalMin =
      Number(this.settings.get('PROFILE_UPDATE_MIN_INTERVAL_MINUTES') ?? '60') || 60;
    const cutoff = new Date(Date.now() - intervalMin * 60_000);
    const r = await this.prisma.contact.updateMany({
      where: {
        id: contactId,
        ...(force
          ? {}
          : { OR: [{ profileUpdatedAt: null }, { profileUpdatedAt: { lt: cutoff } }] }),
      },
      data: { profileUpdatedAt: new Date() },
    });
    return r.count > 0;
  }

  /** 组装带相对时间的事件素材（时间衰减的载体）；无任何素材返回 null（不给纯新客烧 LLM） */
  private async buildMaterials(contact: {
    id: string;
    nickname: string | null;
    externalUserId: string | null;
    userId: string | null;
    utmSource: string | null;
    intentLevel: string;
    paidAmountFen: number | null;
    tags: unknown;
    profileSummary: string | null;
    profileUpdatedAt: Date | null;
    user: { totalPaidFen: number; pointsBalance: number } | null;
  }): Promise<string | null> {
    const now = new Date();
    const [kfMessages, pasted, orders, membershipLevels, existingMemories] = await Promise.all([
      contact.externalUserId
        ? this.prisma.conversationMessage.findMany({
            where: { externalUserId: contact.externalUserId, origin: { not: 'SYSTEM' } },
            orderBy: { createdAt: 'desc' },
            take: 50,
            select: { origin: true, type: true, content: true, routeIntent: true, createdAt: true },
          })
        : Promise.resolve([]),
      this.prisma.pastedConversation.findMany({
        where: {
          OR: [
            { contactId: contact.id },
            ...(contact.externalUserId ? [{ externalUserId: contact.externalUserId }] : []),
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { content: true, createdAt: true },
      }),
      this.prisma.order.findMany({
        where: {
          OR: [{ contactId: contact.id }, ...(contact.userId ? [{ userId: contact.userId }] : [])],
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          source: true,
          status: true,
          totalAmountFen: true,
          pointsCost: true,
          createdAt: true,
          product: { select: { name: true } },
          gift: { select: { name: true } },
        },
      }),
      contact.user
        ? this.prisma.membershipLevel.findMany({
            where: { isActive: true },
            orderBy: { minPaidAmountFen: 'desc' },
          })
        : Promise.resolve([]),
      this.contactMemory.listInjectable(contact.id),
    ]);

    if (!kfMessages.length && !pasted.length && !orders.length && !contact.profileSummary) {
      return null;
    }

    const sections: string[] = [];

    const memberLine = contact.user
      ? `会员：${membershipLevels.find((l) => l.minPaidAmountFen <= contact.user!.totalPaidFen)?.name ?? '无等级'}（累计消费 ¥${(contact.user.totalPaidFen / 100).toFixed(0)}，积分 ${contact.user.pointsBalance}）`
      : `企微侧累计消费：${contact.paidAmountFen ? `¥${(contact.paidAmountFen / 100).toFixed(0)}` : '无'}（未绑定小程序账号）`;
    sections.push(
      [
        '【客户基础】',
        `昵称：${contact.nickname ?? '未知'} ｜ 意向等级：${INTENT_LEVEL_LABEL[contact.intentLevel] ?? contact.intentLevel} ｜ 渠道：${contact.utmSource ?? '未知'}`,
        memberLine,
      ].join('\n'),
    );

    if (contact.profileSummary) {
      const at = contact.profileUpdatedAt
        ? `${formatRelativeTime(contact.profileUpdatedAt, now)}更新，`
        : '';
      sections.push(`【现有画像】（${at}未被新事件推翻的结论请保留）\n${contact.profileSummary}`);
    }

    if (existingMemories.length) {
      const lines = existingMemories.map(
        (m) =>
          `- [${m.type}] ${m.subject}：${m.content}${m.status === 'NEEDS_REVIEW' ? '（待确认）' : ''}`,
      );
      sections.push(
        `【现有结构化记忆】（未被推翻的条目请保留并沿用原 subject；被新证据推翻的写入 retractions）\n${lines.join('\n')}`,
      );
    }

    const tagItems = (Array.isArray(contact.tags) ? contact.tags : []) as TagItem[];
    if (tagItems.length) {
      sections.push(`【已有标签】${tagItems.map((t) => `${t.name}(${t.source})`).join('、')}`);
    }

    if (orders.length) {
      const lines = orders.map((o) => {
        const name = o.product?.name ?? o.gift?.name ?? '未知商品';
        const at = formatRelativeTime(o.createdAt, now);
        if (o.source === 'POINTS_REDEEM' || o.source === 'COUPON_REDEEM') {
          const cost = o.pointsCost ? `${o.pointsCost} 积分` : '0 元';
          return `- ${at}：${cost}兑换「${name}」（${ORDER_SOURCE_LABEL[o.source]}）`;
        }
        if ((PAID_LIKE_STATUSES as readonly string[]).includes(o.status)) {
          return `- ${at}：支付 ¥${(o.totalAmountFen / 100).toFixed(0)} 购买「${name}」（${ORDER_SOURCE_LABEL[o.source] ?? o.source}）`;
        }
        return `- ${at}：「${name}」订单（${ORDER_SOURCE_LABEL[o.source] ?? o.source}，状态 ${o.status}）`;
      });
      sections.push(`【购买记录】（新→旧）\n${lines.join('\n')}`);
    }

    if (kfMessages.length) {
      const lines = kfMessages.map((m) => {
        const role = m.origin === 'CUSTOMER' ? '客户' : '客服';
        const intent =
          m.origin === 'CUSTOMER' && m.routeIntent
            ? `｜${ROUTE_INTENT_LABEL[m.routeIntent] ?? m.routeIntent}`
            : '';
        // 媒体行经 describeKfMessage 投影为占位/转写：原始 {"media_id"} JSON 不再喂提取 LLM（潜伏 bug 修复）
        return `- ${formatRelativeTime(m.createdAt, now)}【${role}${intent}】：${describeKfMessage(m).slice(0, 200)}`;
      });
      sections.push(`【近期客服会话】（新→旧，方括号为 AI 路由意图）\n${lines.join('\n')}`);
    }

    if (pasted.length) {
      const lines = pasted.map(
        (p) => `- ${formatRelativeTime(p.createdAt, now)}：${p.content.slice(0, 800)}`,
      );
      sections.push(`【销售粘贴私聊】（新→旧）\n${lines.join('\n')}`);
    }

    return sections.join('\n\n');
  }

  private async callLlm(
    materials: string,
    contactId: string,
  ): Promise<CustomerProfileUpdate | null> {
    const resolved = await this.agentResolver.resolve('customer_profile');
    if (!resolved.enabled) return null;
    if (!this.llmClient.isConfigured({ apiUrl: resolved.apiUrl, apiKey: resolved.apiKey })) {
      return null;
    }
    try {
      const content = await this.llmClient.chatJson({
        messages: [
          { role: 'system', content: buildProfileSystemPrompt(resolved.personaPrompt) },
          { role: 'user', content: materials },
        ],
        model: resolved.model,
        temperature: resolved.temperature ?? 0.3,
        // DeepSeek thinking 默认开：思考也耗 completion token，素材长时可达 1-2k，过小导致 content 为空（copilot-llm 同款坑）；
        // 4000 = 原画像/标签出参 + memories(≤30 条)+retractions(≤10 条) 出参余量（该场景 seed 已关 thinking，completion 可预测）
        maxTokens: 4000,
        timeoutMs: 45_000,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        thinkingParam: resolved.thinkingParam,
        trace: {
          sceneKey: 'customer_profile',
          llmConfigId: resolved.llmConfigId,
          refType: 'contact',
          refId: contactId,
        },
      });
      return parseCustomerProfileUpdate(JSON.parse(content));
    } catch (err: unknown) {
      this.logger.warn(`[customer-profile] LLM 调用失败: ${(err as Error)?.message}`);
      return null;
    }
  }

  /** 覆盖写画像 + 标签副产品写回（BEHAVIOR 条目去重/刷新 at/截 12 条；失败仅 warn 不影响 summary）+ 记忆 diff 合并 */
  private async persist(
    contactId: string,
    result: CustomerProfileUpdate,
    trigger: ProfileTrigger,
  ): Promise<void> {
    let data: Record<string, unknown> = {
      profileSummary: result.summary,
      profileUpdatedAt: new Date(),
    };
    if (result.tags.length) {
      const contact = await this.prisma.contact.findUnique({
        where: { id: contactId },
        select: { tags: true },
      });
      const existing = (Array.isArray(contact?.tags) ? contact!.tags : []) as unknown as TagItem[];
      const now = new Date().toISOString();
      const behavior = new Map<string, TagItem>();
      const others: TagItem[] = [];
      for (const t of existing) {
        if (t?.source === 'BEHAVIOR') behavior.set(t.name, t);
        else others.push(t);
      }
      for (const name of result.tags) {
        behavior.set(name, { name, source: 'BEHAVIOR', at: now });
      }
      const mergedBehavior = [...behavior.values()]
        .sort((a, b) => (a.at < b.at ? 1 : -1))
        .slice(0, BEHAVIOR_TAG_CAP);
      data = { ...data, tags: [...others, ...mergedBehavior] };
    }
    await this.prisma.contact.update({ where: { id: contactId }, data });
    // 记忆合并是副产品语义：失败只 warn，不影响画像段落落库（对齐上方 tags 容错）
    await this.contactMemory.applyRunResult(contactId, result.memories, result.retractions, {
      trigger,
    });
  }
}
