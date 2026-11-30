import { Injectable, Logger } from '@nestjs/common';
import type { KfHandoffSummary, KfRouteIntent } from '@meiliclub/shared';
import { parseKfHandoffSummary, KF_TARGET_REASON_LABELS } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { RedisService } from '../../../shared/services/redis.service';
import { WechatKfApiService } from './kf-api.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
import { CopilotTaskService } from '../../task/services/copilot-task.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { extractJsonPayload } from '../../../shared/services/llm-json';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';

/**
 * 升级转接路由（客服升级专员服务）
 * AI 识别到升级场景时，按规则优先级选最匹配顾问并指定 servicer_userid 转接：
 *   ① 客户归属销售（Contact.ownerEmployeeId）→ ② 会话意图匹配 Employee 技能标签 → ③ 默认配置人
 *   → ④ 兜底：该客服账号在线接待人员（servicer_list status=0，2026-11-20 补候选链与接待列表脱节）
 * 全链不可接待 → 转待接入池（state=2），活码仍指向默认人兜底。
 * 转接成功后异步接力（dispatchHandoff）：LLM 交接摘要 → ESCALATION 任务派单 → 企微应用消息通知。
 */

/** 意图 → 技能关键词（封闭枚举 + 与 EmployeeForm skills tooltip 文案强一致；扩意图再扩此表） */
const INTENT_SKILL_KEYWORDS: Partial<Record<KfRouteIntent, string>> = {
  AFTERSALE: '售后',
};

/** 交接摘要只需最近上下文窗口 */
const HANDOFF_HISTORY = 12;

/** UTF-8 安全字节截断（textcard title≤128B / description≤512B，企微超限整条拒绝）：逐字符回退留出省略号位置 */
function truncateUtf8Bytes(s: string, maxBytes: number): string {
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  let out = s;
  while (out.length > 1 && Buffer.byteLength(`${out}…`, 'utf8') > maxBytes) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

/** 候选顾问（选人流水线中间态，servicerUserid 即企微 userid） */
interface EscalationCandidate {
  reason: 'OWNER' | 'SKILLS' | 'DEFAULT';
  servicerUserid: string;
  employee: { id: string; name: string; wecomUserid: string } | null;
}

export interface EscalationTarget {
  servicerUserid: string | null; // trans 用；POOL 回落为 null
  memberUserid: string; // 活码指向（POOL/默认回落 = 默认人）
  employee: { id: string; name: string; wecomUserid: string } | null; // 任务派单依据
  reason: 'OWNER' | 'SKILLS' | 'DEFAULT' | 'SERVICER' | 'POOL';
  poolFallback: boolean; // true = 转待接入池（trans(2)）
  /**
   * 分流模式（advisor-assignment-plan §3.6）：NOTIFY=知会顾问不转接待（AI 继续服务）；
   * RETAIN=排队前挽留（无具体顾问可转，首次不进池、话术挽留，24h 内再次升级才真转）；TRANSFER=真转接待
   */
  mode: 'NOTIFY' | 'TRANSFER' | 'RETAIN';
}

export interface EscalationTransferResult {
  target: EscalationTarget;
  transOk: boolean; // NOTIFY 分支恒 false（未执行 trans）
  transState: number; // 实际落到的 service_state（3 人工 / 2 待接入池；NOTIFY=1 保持 AI 接待）
  /** 转接响应的 msg_code（官方事件响应通道：会话初次变更为 2/3 时返回，转接话术必须凭它走 send_msg_on_event，普通 send_msg 在 2/3 状态被拒）；NOTIFY 分支无 */
  transCode?: string;
}

/** 升级交接上下文（escalateAndReply 组装，异步派发用） */
export interface EscalationHandoffContext {
  openKfId: string;
  externalUserId: string;
  sessionId: string;
  sessionResetAt: Date | null;
  contactId: string;
  recentMessages: { role: 'user' | 'assistant'; content: string }[];
  routeIntent: KfRouteIntent;
  escalationReason: string;
  intentLevel?: string;
  target: EscalationTarget;
  transOk: boolean;
  transState: number;
}

/** 排队前挽留的 Redis 标记 TTL（同一会话 24h 内再次升级即真转排队） */
const POOL_RETAIN_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class KfEscalationRouterService {
  private readonly logger = new Logger(KfEscalationRouterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly kfApiService: WechatKfApiService,
    private readonly wecomApiService: WecomApiService,
    private readonly taskService: CopilotTaskService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
    private readonly contactMemory: ContactMemoryService,
    private readonly redis: RedisService,
  ) {}

  /**
   * 选人 + 分流（同步链路，自身不 throw——TRANSFER 任何失败降级待接入池）。
   * 分流（advisor-assignment-plan §3.6 按目标分）：首位候选是归属顾问（OWNER）→ NOTIFY
   * 知会模式（不调 trans、service_state 保持、AI 继续服务，只返回目标供调用方派单知会）；
   * SKILLS/DEFAULT/POOL 无归属承诺 → TRANSFER 真转接待。例外：调用方显式 forceTransfer
   * （合规拦截红线保守）或售后意图强制（KF_AFTERSALE_TRANSFER=true）时永远 TRANSFER。
   * TRANSFER 转接失败不阻断回复话术发送（话术由调用方 WechatKfService 负责）。
   */
  async transferToHuman(
    openKfId: string,
    externalUserId: string,
    contactId: string,
    routeIntent: KfRouteIntent,
    opts?: { forceTransfer?: boolean; sessionId?: string },
  ): Promise<EscalationTransferResult> {
    const candidates = await this.buildCandidates(contactId, routeIntent);

    const aftersaleForceTransfer =
      routeIntent === 'AFTERSALE' && this.settings.get('KF_AFTERSALE_TRANSFER') === 'true';
    const head = candidates[0];
    if (!opts?.forceTransfer && !aftersaleForceTransfer && head?.reason === 'OWNER') {
      // 知会模式不做接待状态过滤：顾问是销售，不在 KF 接待列表很正常（真转反而常因
      // 「不在接待」落空）。目标即 OWNER 候选，员工信息完备（任务派单依据）。
      const target: EscalationTarget = {
        servicerUserid: head.servicerUserid,
        memberUserid: head.servicerUserid,
        employee: head.employee,
        reason: head.reason,
        poolFallback: false,
        mode: 'NOTIFY',
      };
      this.logger.log(
        `升级知会路由（不转接待）: externalUserId=${externalUserId}, reason=${target.reason}, servicer=${target.servicerUserid}`,
      );
      return { target, transOk: false, transState: 1, transCode: undefined };
    }

    // 接待状态过滤：service_state/trans 指定接待人要求对方「正在接待」；
    // 企微 servicer_list 的 status 语义为 0=接待中 / 1=停止接待（与「接待人员状态变更事件」
    // 的 1/2 取值不同，勿混用）；
    // list 拉取失败 → 跳过过滤按序盲转首个候选（trans 错误兜底），空列表 → 视为均不可接待
    let servicers: Array<{ userid: string; status: number }> | null = null;
    try {
      servicers = await this.kfApiService.getKfServicerList(openKfId);
    } catch (err: any) {
      this.logger.warn(`接待人员列表拉取失败，跳过状态过滤盲转: ${err?.message}`);
    }
    const isReceiving = (userid: string): boolean =>
      servicers === null || servicers.some((s) => s.userid === userid && s.status === 0);

    const picked = candidates.find((c) => isReceiving(c.servicerUserid));
    // 候选链全灭 → 从该客服账号在线接待人员兜底选人（servicer_list status=0 即「接待中」开关开）。
    // 此前候选链与企微接待人员列表脱节：Employee 未绑定/DEFAULT 未配置时，企微上接待人员再空闲
    // 也永远「无人可转」，一律落池挽留排队（2026-11-20 生产反馈「客服空闲却被排队」）。
    // servicer_list 拉取失败（null）不兜底——该态 isReceiving 恒真、已盲转首个候选，不会走到这里。
    const fallbackServicer = picked ? null : (servicers?.find((s) => s.status === 0) ?? null);
    let target: EscalationTarget = picked
      ? {
          servicerUserid: picked.servicerUserid,
          memberUserid: picked.servicerUserid,
          employee: picked.employee,
          reason: picked.reason,
          poolFallback: false,
          mode: 'TRANSFER',
        }
      : fallbackServicer
        ? {
            servicerUserid: fallbackServicer.userid,
            memberUserid: fallbackServicer.userid,
            employee: null, // 接待人员未必在 Employee 表，任务无主全员可见（同 POOL 口径）
            reason: 'SERVICER',
            poolFallback: false,
            mode: 'TRANSFER',
          }
        : {
            servicerUserid: null,
            memberUserid: this.kfApiService.humanServicerUserid,
            employee: null,
            reason: 'POOL',
            poolFallback: true,
            mode: 'TRANSFER',
          };

    // 排队前挽留（RETAIN）：无具体顾问可转（全部不在线）且非强制场景时，首次不进待接入池——
    // 话术挽留客户让 AI 继续服务，24h 内同一会话再次升级才真转排队。合规拦截/售后强制/
    // 开关关闭（显式 false）/Redis 异常时不挽留，一律按原链路真转。
    if (
      target.poolFallback &&
      !opts?.forceTransfer &&
      !aftersaleForceTransfer &&
      opts?.sessionId &&
      this.settings.get('KF_POOL_RETAIN_ENABLED') !== 'false'
    ) {
      const retained = await this.redis.setIfAbsent(
        `kf:pool:retain:${opts.sessionId}`,
        '1',
        POOL_RETAIN_TTL_MS,
      );
      if (retained) {
        this.logger.log(
          `排队前挽留（不进待接入池）: externalUserId=${externalUserId}, 会话 24h 内再次升级将真转排队`,
        );
        return { target: { ...target, mode: 'RETAIN' }, transOk: false, transState: 1 };
      }
    }

    // 执行转接：POOL → trans(2)；指定人失败 → 降级 trans(2)；再失败仅记日志。
    // 成功的 trans 响应带 msg_code（事件响应消息凭证），原样返回给调用方发转接话术
    let transOk = false;
    let transState = target.poolFallback ? 2 : 3;
    let transCode: string | undefined;
    try {
      if (target.poolFallback) {
        const res = await this.kfApiService.transKfServiceState(openKfId, externalUserId, 2);
        transCode = res?.msg_code;
        transOk = true;
      } else {
        try {
          const res = await this.kfApiService.transKfServiceState(
            openKfId,
            externalUserId,
            3,
            target.servicerUserid ?? undefined,
          );
          transCode = res?.msg_code;
          transOk = true;
        } catch (err: any) {
          this.logger.warn(
            `指定顾问转接失败（${target.servicerUserid}），降级待接入池: ${err?.message}`,
          );
          const res = await this.kfApiService.transKfServiceState(openKfId, externalUserId, 2);
          transCode = res?.msg_code;
          transOk = true;
          transState = 2;
          target = { ...target, servicerUserid: null, reason: 'POOL' };
        }
      }
    } catch (err: any) {
      this.logger.warn(`转接状态变更失败（继续发回复话术）: ${err?.message}`);
    }

    this.logger.log(
      `升级转接路由（TRANSFER）: externalUserId=${externalUserId}, reason=${target.reason}, servicer=${target.servicerUserid ?? 'pool'}, transState=${transOk ? transState : 'fail'}${transCode ? ', hasCode' : ''}`,
    );
    // best-effort 回写企微接待状态（管理端列表对齐展示）
    if (transOk) {
      await this.prisma.conversationSession
        .updateMany({
          where: { sessionKey: `${openKfId}:${externalUserId}` },
          data: { kfServiceState: transState },
        })
        .catch(() => undefined);
    }
    return { target, transOk, transState, transCode };
  }

  /**
   * 异步接力（转接成功后 fire-and-forget，整体不 throw——交接任一步失败不影响接待主链路）：
   * ① LLM 交接摘要（失败降级无摘要）→ ② ESCALATION 任务派单给目标顾问（幂等）→ ③ 企微应用消息通知
   */
  async dispatchHandoff(ctx: EscalationHandoffContext): Promise<void> {
    try {
      const summary = await this.generateHandoffSummary(ctx);

      await this.taskService.createTask({
        contactId: ctx.contactId,
        taskType: 'ESCALATION',
        sourceType: 'KF_ESCALATION',
        // 幂等键：会话 + 本轮（resetAt）；会话 TTL 过期开启新轮 → 可再生成新交接任务
        sourceId: `${ctx.sessionId}:${ctx.sessionResetAt?.getTime() ?? 0}`,
        title: ctx.target.mode === 'NOTIFY' ? 'AI 顾问知会' : 'AI 转人工交接',
        triggerAt: new Date(),
        assigneeId: ctx.target.employee?.id ?? null,
        payload: {
          // 分流模式（advisor-assignment-plan §3.6）：NOTIFY=知会跟进（未转接待）/ TRANSFER=转人工交接
          mode: ctx.target.mode,
          routeIntent: ctx.routeIntent,
          escalationReason: ctx.escalationReason,
          targetReason: ctx.target.reason,
          transState: ctx.transState,
          sessionKey: `${ctx.openKfId}:${ctx.externalUserId}`,
          ...(summary ? { summary } : {}),
        },
      });

      // 通知条件：TRANSFER 指定人转接成功（state=3），或 NOTIFY 知会模式（未转接待但必须告知顾问）
      const shouldNotify = ctx.target.mode === 'NOTIFY' || (ctx.transOk && ctx.transState === 3);
      if (shouldNotify && ctx.target.servicerUserid) {
        await this.notifyServicer(ctx, summary);
      }
    } catch (err: any) {
      this.logger.warn(`升级交接派发失败（不影响接待主链路）: ${err?.message}`);
    }
  }

  /** 候选链：归属销售 → 技能匹配（按意图关键词）→ 默认配置人 */
  private async buildCandidates(
    contactId: string,
    routeIntent: KfRouteIntent,
  ): Promise<EscalationCandidate[]> {
    const candidates: EscalationCandidate[] = [];
    const contact = await this.prisma.contact
      .findUnique({
        where: { id: contactId },
        select: {
          ownerEmployeeId: true,
          metadata: true,
          owner: { select: { id: true, name: true, wecomUserid: true, isActive: true } },
        },
      })
      .catch(() => null);

    // L1 归属销售优先（isActive 才有效）。
    // 客户已删除好友（friend_lost 标记）不走归属承诺：好友关系已解除，知会/转接原顾问是错误
    // 路由，回落 SKILLS/DEFAULT/POOL。回流（再加好友）由 add 事件清 lostExternalAt，自动恢复。
    const lostExternalAt = (contact?.metadata as Record<string, any> | null)?.lostExternalAt;
    if (contact?.owner && contact.owner.isActive && !lostExternalAt) {
      candidates.push({
        reason: 'OWNER',
        servicerUserid: contact.owner.wecomUserid,
        employee: {
          id: contact.owner.id,
          name: contact.owner.name,
          wecomUserid: contact.owner.wecomUserid,
        },
      });
    } else if (contact?.owner && contact.owner.isActive && lostExternalAt) {
      this.logger.log(
        `客户已删除好友（lostExternalAt=${lostExternalAt}），跳过归属顾问路由: contactId=${contactId}`,
      );
    }

    // L2 会话意图匹配技能标签（UNKNOWN/CONSULT 等无关键词 → 跳过）
    const keyword = INTENT_SKILL_KEYWORDS[routeIntent];
    if (keyword) {
      const employees = await this.prisma.employee
        .findMany({
          where: { isActive: true },
          orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, name: true, wecomUserid: true, skills: true },
        })
        .catch(() => []);
      for (const e of employees) {
        if (e.id === contact?.ownerEmployeeId) continue; // 归属销售已在 L1
        if (!this.parseSkills(e.skills).includes(keyword)) continue;
        candidates.push({
          reason: 'SKILLS',
          servicerUserid: e.wecomUserid,
          employee: { id: e.id, name: e.name, wecomUserid: e.wecomUserid },
        });
      }
    }

    // L4 默认配置人（WX_WORK_CONTACT_CARD_USERID）；在 Employee 表则任务可派单，否则无主全员可见
    const defaultUserid = this.kfApiService.humanServicerUserid;
    if (defaultUserid && !candidates.some((c) => c.servicerUserid === defaultUserid)) {
      const emp = await this.prisma.employee
        .findUnique({
          where: { wecomUserid: defaultUserid },
          select: { id: true, name: true, wecomUserid: true },
        })
        .catch(() => null);
      candidates.push({
        reason: 'DEFAULT',
        servicerUserid: defaultUserid,
        employee: emp ?? null,
      });
    }
    return candidates;
  }

  /** 交接摘要（kf_handoff 场景 LLM）；LLM 未配置/失败 → null（任务照建，通知不含摘要段） */
  private async generateHandoffSummary(
    ctx: EscalationHandoffContext,
  ): Promise<KfHandoffSummary | null> {
    try {
      const resolved = await this.agentResolver.resolve('kf_handoff');
      if (!resolved.apiUrl || !resolved.apiKey) return null;

      const contact = await this.prisma.contact
        .findUnique({
          where: { id: ctx.contactId },
          select: {
            tags: true,
            profileSummary: true,
            memories: {
              where: { status: { in: ['ACTIVE', 'NEEDS_REVIEW'] } },
              orderBy: { updatedAt: 'desc' },
            },
          },
        })
        .catch(() => null);
      const tagNames = Array.isArray(contact?.tags)
        ? (contact!.tags as Array<{ name?: string }>)
            .map((t) => t?.name)
            .filter((n): n is string => Boolean(n))
        : [];
      // 记忆卡行（结构化长期记忆）：交接摘要的 keyMemory 有了结构化依据
      const memorySection = this.contactMemory.formatForPrompt(contact?.memories ?? []);

      const content = await this.llmClient.chatJson({
        messages: [
          { role: 'system', content: this.buildHandoffPrompt(resolved.personaPrompt) },
          {
            role: 'user',
            content: JSON.stringify({
              messages: ctx.recentMessages.slice(-HANDOFF_HISTORY),
              tags: tagNames,
              // 客户画像段落（customer_profile 场景产物）：空则不传字段
              ...(contact?.profileSummary ? { profile: contact.profileSummary } : {}),
              // 结构化记忆卡（ContactMemory 渲染产物）：空则不传字段
              ...(memorySection ? { memories: memorySection } : {}),
              intentLevel: ctx.intentLevel ?? null,
              routeIntent: ctx.routeIntent,
              escalationReason: ctx.escalationReason,
            }),
          },
        ],
        model: resolved.model,
        temperature: resolved.temperature ?? 0.3,
        // 五字段 JSON 摘要在 500 tokens 下会被截断（JSON.parse 抛 Unterminated string），放宽到 1024
        maxTokens: 1024,
        timeoutMs: 15_000,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        thinkingParam: resolved.thinkingParam,
        // 用量归因：轮内终末调用，traceId 由 trace 服务自动补 uuid，refId 指向客户
        trace: {
          sceneKey: 'kf_handoff',
          llmConfigId: resolved.llmConfigId,
          refType: 'contact',
          refId: ctx.contactId,
        },
      });
      return parseKfHandoffSummary(JSON.parse(extractJsonPayload(content)));
    } catch (err: any) {
      this.logger.warn(`交接摘要生成失败（降级无摘要交接）: ${err?.message}`);
      return null;
    }
  }

  /** 交接摘要 prompt 骨架（协议层）+ personaPrompt 业务补充（对齐 kf_intent 模式） */
  buildHandoffPrompt(personaPrompt: string | undefined): string {
    let prompt = `你是微信客服的交接摘要助手。AI 客服与客户的会话即将转接给人工顾问，请根据输入生成一份「一眼可读」的交接摘要，帮助顾问无需翻聊天记录即可接手。

## 输入说明
- messages: 最近的对话记录（role=user 为客户，role=assistant 为 AI 客服）
- tags: 客户画像标签
- profile: 客户画像摘要（可选：历史偏好/禁忌/消费习惯的自然语言描述）
- intentLevel / routeIntent / escalationReason: 客户意向度、路由意图与升级原因

## 输出格式
只返回一个 JSON 对象，不要输出任何其他内容：
{ "customerDemand": "...", "aiAnswered": "...", "emotion": "...", "keyMemory": [], "suggestedAction": "..." }

字段说明：
- customerDemand: 客户核心诉求（一句话）
- aiAnswered: AI 已答复/已处理的内容（一句话，没有则空串）
- emotion: 客户情绪（如 着急/不满/平静，一词即可）
- keyMemory: 关键记忆条目数组（历史购买、偏好、提及的订单号等，最多 5 条，没有则空数组）
- suggestedAction: 建议顾问优先做的动作（一句话）`;

    if (personaPrompt?.trim()) {
      prompt += `\n\n## 业务补充说明（运营配置）\n${personaPrompt.trim()}`;
    }
    return prompt;
  }

  /** 转接分类展示标签：SKILLS 按意图关键词细化（如售后专员），其余走 shared 通用映射 */
  private buildNotifyCategory(ctx: EscalationHandoffContext): string {
    if (ctx.target.reason === 'SKILLS') {
      const kw = INTENT_SKILL_KEYWORDS[ctx.routeIntent];
      if (kw) return `${kw}专员`;
    }
    return KF_TARGET_REASON_LABELS[ctx.target.reason] ?? '客服';
  }

  /** 企微应用消息通知目标顾问（KF_ESCALATION_NOTIFY_ENABLED=false 关闭；失败静默）。
   *  SIDEBAR_EXTERNAL_URL 已配置 → textcard 卡片（title 带分类，点击跳交接深链页）；未配置 → 纯文本降级 */
  private async notifyServicer(
    ctx: EscalationHandoffContext,
    summary: KfHandoffSummary | null,
  ): Promise<void> {
    try {
      if (this.settings.get('KF_ESCALATION_NOTIFY_ENABLED') === 'false') return;
      const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
      const secret = this.settings.get('WX_WORK_SECRET') ?? '';
      if (!corpId || !secret) return; // 自建应用未配置，跳过通知

      const contact = await this.prisma.contact
        .findUnique({ where: { id: ctx.contactId }, select: { nickname: true } })
        .catch(() => null);
      const nickname = contact?.nickname || '微信客户';

      const sidebarUrl = this.settings.get('SIDEBAR_EXTERNAL_URL')?.trim();
      const template = this.settings.get('KF_ESCALATION_NOTIFY_TEMPLATE')?.trim();
      const category = this.buildNotifyCategory(ctx);
      // 占位符统一填充（{{nickname}}/{{reason}}/{{summary}} 保留 + {{category}} 新增），卡片/文本两路径共用
      const fill = (s: string) =>
        s
          .replaceAll('{{nickname}}', nickname)
          .replaceAll('{{reason}}', ctx.escalationReason)
          .replaceAll('{{summary}}', summary?.customerDemand || '（未生成）')
          .replaceAll('{{category}}', category);

      const agentid = Number(this.settings.get('WX_WORK_AGENT_ID') ?? '0');
      // 知会模式（未转接待）与转接待的通知文案区分：知会=跟进语义，转接=接管语义
      const isNotify = ctx.target.mode === 'NOTIFY';
      const titlePrefix = isNotify ? 'AI知会' : 'AI转人工';
      const titleVerb = isNotify ? '需您跟进' : '转接给您';
      if (sidebarUrl) {
        await this.wecomApiService.sendMessage(
          await this.wecomApiService.getAccessToken(corpId, secret),
          {
            touser: ctx.target.servicerUserid,
            msgtype: 'textcard',
            agentid,
            textcard: {
              title: truncateUtf8Bytes(
                `【${titlePrefix}·${category}】${nickname}${titleVerb}`,
                128,
              ),
              description: truncateUtf8Bytes(
                fill(
                  template ?? '升级原因：{{reason}}\n诉求：{{summary}}\n请在「查看交接」中接手处理',
                ),
                512,
              ),
              // auto=1：交接页鉴权完成后自动调 openEnterpriseChat（点卡片一步到聊天；失败由页内手动按钮兜底）
              url: `${sidebarUrl}#/handoff?externalUserId=${encodeURIComponent(ctx.externalUserId)}&auto=1`,
              btntxt: '查看交接',
            },
          },
        );
        this.logger.log(
          `升级通知已发送（textcard）: target=${ctx.target.servicerUserid}, category=${category}`,
        );
        return;
      }

      let content: string;
      if (template) {
        content = fill(template);
      } else {
        const lines = [
          isNotify
            ? `【顾问知会】客户 ${nickname} 需要您跟进（AI 继续接待中，请主动联系客户）`
            : `【AI 转人工】客户 ${nickname} 已转接给您`,
          `升级原因：${ctx.escalationReason}`,
        ];
        if (summary?.customerDemand) lines.push(`诉求摘要：${summary.customerDemand}`);
        lines.push('请在企微侧边栏「跟进」查看完整交接上下文');
        content = lines.join('\n');
      }

      await this.wecomApiService.sendMessage(
        await this.wecomApiService.getAccessToken(corpId, secret),
        {
          touser: ctx.target.servicerUserid,
          msgtype: 'text',
          agentid,
          text: { content },
        },
      );
      this.logger.log(`升级通知已发送: target=${ctx.target.servicerUserid}`);
    } catch (err: any) {
      // 目标顾问可能不在自建应用可见范围，静默降级
      this.logger.warn(`升级通知发送失败（target=${ctx.target.servicerUserid}）: ${err?.message}`);
    }
  }

  /** skills 逗号分隔容错解析（兼容中英文逗号/顿号/分号/空白） */
  private parseSkills(raw: string | null | undefined): string[] {
    if (!raw) return [];
    return raw
      .split(/[,，、;；\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
}
