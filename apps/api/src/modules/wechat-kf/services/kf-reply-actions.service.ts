import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import * as path from 'path';
import type { KfRouteIntent } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { resolveServerUrl } from '../../../shared/utils/file-url';
import { getDefaultCardCoverUrl, resolveCardCoverUrl } from '../../../shared/utils/wecom-card';
import { SettingsService } from '../../settings/settings.service';
import { ContactWayService } from '../../wecom/services/contact-way.service';
import { WechatKfApiService } from './kf-api.service';
import { KfIntentResult } from './kf-intent.service';
import { KF_PACKAGE_ORDER_TOOL } from './kf-order.tools';
import { KfComplianceService } from './kf-compliance.service';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import {
  EscalationHandoffContext,
  EscalationTarget,
  KfEscalationRouterService,
} from './kf-escalation-router.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { OrderService } from '../../product/services/order.service';

/**
 * KF 出站动作层：接待流程各分支的对外副作用（发消息/落库/状态收敛）统一收敛于此。
 * 纯等价抽取自 WechatKfService（实现逐字节保留），
 * 保证「硬编码路径」与「配置管线」两种编排下的动作语义完全一致。
 */
@Injectable()
export class KfReplyActionsService {
  private readonly logger = new Logger(KfReplyActionsService.name);

  constructor(
    private readonly kfApiService: WechatKfApiService,
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly contactWayService: ContactWayService,
    private readonly escalationRouter: KfEscalationRouterService,
    private readonly orderService: OrderService,
    private readonly llmClient: LlmClientService,
    private readonly agentResolver: AgentResolverService,
    private readonly compliance: KfComplianceService,
  ) {}

  /**
   * 知识库参考合入主回复（单条下发）：LLM 回抄的 URL 只认本轮检索命中条目的 sourceUrl
   * （精确匹配，防编造）。排版：正文后空一行起「📎 参考来源」，每条参考独立成块
   * （标题一行、URL 一行），条目之间空一行——避免标题与正文/链接挤在一起难辨认；
   * 标题不可做成锚点文本（企微 text 只把裸 URL 转可点），故 URL 单独成行交给客户端识别。
   * LLM 未挑选或挑选被白名单拒绝时一律不附来源（A2-4：检索命中≠回复依据知识，
   * 工具查询等场景误附不相关来源反而伤信任——宁少附不误附）。拼接后超企微 text
   * 2048 字节上限则放弃参考保发送（宁丢参考不可发送失败）。
   */
  appendKnowledgeReferences(
    reply: string,
    hits: Awaited<ReturnType<KnowledgeService['retrieve']>>,
    references?: string[],
  ): string {
    if (hits.length === 0 || !reply) return reply;
    // 白名单 = 本轮命中的非空 sourceUrl → hit（标题取条目 title，服务端权威）
    const whitelist = new Map(
      hits.filter((h) => h.sourceUrl).map((h) => [h.sourceUrl as string, h]),
    );
    const picked = [...new Set(references ?? [])].filter((u) => whitelist.has(u)).slice(0, 2);
    if (picked.length === 0) return reply;
    const blocks = picked.map((url) => `《${whitelist.get(url)!.title}》\n${url}`);
    const merged = `${reply}\n\n📎 参考来源\n\n${blocks.join('\n\n')}`;
    // 企微客服 text content 上限 2048 字节（UTF-8），超限放弃参考保主回复送达
    if (Buffer.byteLength(merged, 'utf8') > 2048) return reply;
    return merged;
  }

  /**
   * F2 引导加企微：推送员工的「联系我」二维码图片（单会话一次，幂等）
   * 触发：AI 意图判断（要求人工 / 解决不了，escalateToHuman）或单会话轮次超阈值兜底
   * 客户长按识别二维码 → 添加企微成员（state 归因到该成员）
   *
   * 注：微信客服 send_msg 不支持 business_card 类型（40008），
   * 故采用 PRD F2 方案 B——活码二维码图片消息
   *
   * 已知缺陷（2026-10-19 查明，待修）：转接成功后 service_state=2/3，普通 send_msg 被拒
   * 95018（send msg session status invalid）；而事件响应通道 send_msg_on_event **仅支持
   * 文本/菜单**、code 亦仅可使用一次（官方文档 path/95122），图片无法借此补发——
   * 故「转人工」路径的二维码引导当前必然静默失败。修复方向：改用 kf/customer/upgrade_service
   * （升级服务）指定专员，不再依赖转接后发消息。轮次超阈值兜底路径未发生转接（state 仍为 1），
   * 普通 send_msg 可正常送达。
   */
  async maybeSendContactCard(
    openKfId: string,
    externalUserId: string,
    session: { id: string; contactId: string; turnCount: number; resetAt: Date | null },
    cardMemberUserid?: string,
  ): Promise<void> {
    try {
      // 幂等：本轮会话（resetAt 之后）已发过名片/二维码引导则跳过（宁少勿扰，PRD F2 单会话 ≤1 次）
      const sent = await this.prisma.conversationMessage.findFirst({
        where: {
          sessionId: session.id,
          origin: 'SERVICER',
          content: '已推送企微联系人二维码',
          sendTime: { gt: session.resetAt ?? new Date(0) },
        },
        select: { id: true },
      });
      if (sent) return;

      // 名片指向的企微成员（升级转接=目标顾问；缺省回落 WX_WORK_CONTACT_CARD_USERID；未配置则跳过引导）
      const cardUserid = cardMemberUserid || this.kfApiService.humanServicerUserid;
      if (!cardUserid) {
        this.logger.warn(
          '未配置 WX_WORK_CONTACT_CARD_USERID，跳过企微联系人引导（可在管理后台「系统设置 → 平台参数 → 企业微信」填写）',
        );
        return;
      }

      // 1. 取员工的「联系我」二维码（LiveCode 复用：按成员查活跃活码，无则创建）
      // scene 默认 2（二维码型）：客服引导必须发图片，scene=1 无 qr_code
      const { qrUrl, state } = await this.contactWayService.resolveForMember(cardUserid, {
        statePrefix: 'kf_',
        remark: '客服名片引导（自动创建）',
        scene: 2,
      });
      if (!qrUrl) {
        this.logger.warn(`客服引导活码无二维码（scene=2 不应发生）state=${state}`);
        return;
      }

      // 2. 下载二维码 → 企微临时素材（qpic CDN 偶发 200 空响应体，上传即 44001 empty
      // media data——实测出现过一次，空体重试一次下载）
      let qrRes = await fetch(qrUrl);
      if (!qrRes.ok) throw new Error(`二维码下载失败: HTTP ${qrRes.status}`);
      let buffer = Buffer.from(await qrRes.arrayBuffer());
      if (!buffer.length) {
        this.logger.warn('二维码下载得到空响应体，重试一次');
        qrRes = await fetch(qrUrl);
        if (!qrRes.ok) throw new Error(`二维码重试下载失败: HTTP ${qrRes.status}`);
        buffer = Buffer.from(await qrRes.arrayBuffer());
      }
      if (!buffer.length) throw new Error('二维码下载重试后仍为空，放弃本次引导');
      this.logger.log(
        `二维码下载完成: bytes=${buffer.length}, urlHead=${qrUrl.slice(0, 60)}, pngMagic=${buffer[0] === 0x89 && buffer[1] === 0x50}`,
      );
      const mediaId = await this.kfApiService.uploadKfTempImage(buffer, 'contact-qr.png');

      // 3. 发送图片消息（客户长按识别添加）
      await this.kfApiService.sendKfMessage({
        touser: externalUserId,
        open_kfid: openKfId,
        msgtype: 'image',
        image: { media_id: mediaId },
      });

      // 持久化引导动作（幂等标记 + 会话审计）
      await this.prisma.conversationMessage.create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          type: 'IMAGE',
          origin: 'SERVICER',
          content: '已推送企微联系人二维码',
          openKfId,
          externalUserId,
          sendTime: new Date(),
          internalNote: `引导添加企微成员: ${cardUserid} (state=${state})`,
        },
      });
      this.logger.log(
        `联系人二维码已发送: to=${externalUserId}, member=${cardUserid}, state=${state}`,
      );
    } catch (err: any) {
      this.logger.warn(`联系人二维码发送失败: ${err.message}`);
    }
  }

  /**
   * 升级收敛（advisor-assignment-plan §3.6 双模式）：
   * - NOTIFY 知会模式（目标为归属顾问）：话术普通 sendText + 二维码引导 + 升级服务 +
   *   落库（会话/联系人状态不动，AI 继续服务）→ 异步派单知会顾问
   * - TRANSFER 接管模式（合规/POOL/无归属候选）：转接待 → 凭 msg_code 发话术 → 幂等二维码
   *   引导 → 落库置 ESCALATED → 异步交接接力（摘要 → ESCALATION 任务 → 应用消息通知）
   * 触发方：前置意图路由（AFTERSALE/UNKNOWN）、生成层 escalateToHuman、合规拦截（forceTransfer）。
   */
  async escalateAndReply(
    openKfId: string,
    externalUserId: string,
    session: { id: string; contactId: string; turnCount: number; resetAt: Date | null },
    opts: {
      reply: string;
      reason: string;
      routeIntent: KfRouteIntent;
      confidence: number;
      aiIntentLevel?: string;
      recentMessages?: { role: 'user' | 'assistant'; content: string }[];
      intentLevel?: string;
      /** 合规拦截等必须真转接待的场景置 true（跳过知会分流，红线保守） */
      forceTransfer?: boolean;
    },
  ): Promise<void> {
    // 智能选人 + 分流（NOTIFY/RETAIN 不执行转接；TRANSFER 失败降级待接入池，不阻断回复发送）
    const { target, transOk, transState, transCode } = await this.escalationRouter.transferToHuman(
      openKfId,
      externalUserId,
      session.contactId,
      opts.routeIntent,
      { forceTransfer: opts.forceTransfer === true, sessionId: session.id },
    );

    // 知会模式：目标是有归属的专属顾问 → 不转接待，AI 继续服务
    if (target.mode === 'NOTIFY') {
      await this.notifyAdvisorAndReply(openKfId, externalUserId, session, opts, target);
      return;
    }

    // 排队前挽留：无具体顾问可转且首次触发 → 不进待接入池，话术挽留让 AI 继续服务
    //（24h 内同一会话再次升级 → router 直接真转，不走本分支）；状态不动、不派任务、不发码
    if (target.mode === 'RETAIN') {
      let reply =
        this.settings.get('KF_POOL_RETAIN_REPLY') ??
        '当前人工客服都在忙碌中，您可以先把问题告诉我，我会尽力帮您处理；如仍需人工客服，请再回复一次「转人工」，我马上为您排队。';
      // 活码引导（触点归一 B3）：解析到活码且引导句合规 → 挽留话术后附引导句，文本送达后
      // 追加 image 卡（RETAIN 由升级触发，此前必有客户消息，48h 窗口已开且 AI 接待态可达）
      let guideQrUrl: string | null = null;
      if (this.guideLivecodeEnabled) {
        guideQrUrl = await this.resolveGuideLiveCodeUrl(session.contactId).catch(() => null);
      }
      const guideText = guideQrUrl ? this.resolveGuideText() : null;
      if (guideQrUrl && guideText) reply = `${reply}\n${guideText}`;
      let textSent = false;
      try {
        await this.kfApiService.sendText(openKfId, externalUserId, reply);
        textSent = true;
      } catch (err: any) {
        this.logger.warn(`排队挽留话术发送失败（不阻断）: ${err.message}`);
      }
      if (textSent && guideQrUrl && guideText) {
        const sent = await this.sendGuideLivecodeImage(openKfId, externalUserId, guideQrUrl);
        if (sent) {
          await this.prisma.conversationMessage
            .create({
              data: {
                sessionId: session.id,
                role: 'assistant',
                type: 'IMAGE',
                origin: 'SERVICER',
                content: '已推送活码引导二维码',
                openKfId,
                externalUserId,
                sendTime: new Date(),
                routeIntent: opts.routeIntent,
                escalationReason: opts.reason,
                internalNote: 'retain_livecode_guide',
              },
            })
            .catch(() => undefined);
        }
      }
      this.logger.log(
        `排队挽留已回复: externalUserId=${externalUserId}, reason=${opts.reason}（24h 内再次升级将真转排队）`,
      );
      await this.prisma.conversationMessage.create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          type: 'TEXT',
          origin: 'SERVICER',
          content: reply,
          openKfId,
          externalUserId,
          sendTime: new Date(),
          routeIntent: opts.routeIntent,
          aiIntentLevel: opts.aiIntentLevel as any,
          aiConfidence: opts.confidence,
          escalationReason: opts.reason,
          internalNote: `排队挽留(未转接待): reason=POOL, mode=RETAIN`,
        },
      });
      // 会话/联系人状态不动（AI 继续服务），仅刷新活跃时间
      await this.prisma.conversationSession.update({
        where: { id: session.id },
        data: { lastActiveAt: new Date() },
      });
      return;
    }

    // 转接话术：转接后 service_state=2/3，普通 send_msg 被微信拒（session status invalid），
    // 必须凭转接响应的 code 走 send_msg_on_event；无 code（转接失败）时降级 sendText best-effort
    try {
      if (transCode) {
        await this.kfApiService.sendMsgOnEvent(transCode, opts.reply);
      } else {
        await this.kfApiService.sendText(openKfId, externalUserId, opts.reply);
      }
    } catch (err: any) {
      this.logger.warn(`转接话术发送失败（转接已完成，不阻断）: ${err.message}`);
    }
    // 升级服务：为客户指定专属服务专员（企微原生配置，非消息下发，故不受转接后
    // service_state=2/3 的 send_msg 限制）。失败不阻断转接；结果记入下方 internalNote
    // 便于真机排查（95021 = 该专员未在企微「微信客服 → 升级服务」中配置）
    let upgradeNote = 'skip';
    if (target.servicerUserid) {
      try {
        await this.kfApiService.upgradeService(
          openKfId,
          externalUserId,
          target.servicerUserid,
          this.settings.get('KF_UPGRADE_WORDING'),
        );
        upgradeNote = 'ok';
      } catch (err: any) {
        upgradeNote = `fail(${String(err?.message ?? err).slice(0, 60)})`;
        this.logger.warn(`升级服务设置失败（不阻断转接）: ${err?.message}`);
      }
    }
    this.logger.log(
      `已转人工: externalUserId=${externalUserId}, reason=${opts.reason}, servicer=${target.servicerUserid ?? 'pool'}`,
    );
    // 呼叫人工 → 推目标顾问的名片二维码引导添加企微（单会话一次；POOL 回落指向默认人）
    await this.maybeSendContactCard(openKfId, externalUserId, session, target.memberUserid);

    await this.prisma.conversationMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        type: 'TEXT',
        origin: 'SERVICER',
        content: opts.reply,
        openKfId,
        externalUserId,
        sendTime: new Date(),
        routeIntent: opts.routeIntent,
        aiIntentLevel: opts.aiIntentLevel as any,
        aiConfidence: opts.confidence,
        escalationReason: opts.reason,
        internalNote: `升级转接: reason=${target.reason}, servicer=${target.servicerUserid ?? 'pool'}, transOk=${transOk}, upgrade=${upgradeNote}`,
      },
    });

    await this.prisma.conversationSession.update({
      where: { id: session.id },
      data: {
        state: 'ESCALATED',
        lastActiveAt: new Date(),
        // 转接台账：仅在指定人转接成功时记录（POOL/失败留空，等 session_status_change 事件校准）
        servicerUserId: transOk && transState === 3 ? target.servicerUserid : null,
      },
    });
    await this.prisma.contact.update({
      where: { id: session.contactId },
      data: { status: 'ESCALATED' },
    });

    // 异步交接接力：摘要 → ESCALATION 任务 → 应用消息通知（fire-and-forget，不阻断主链路）
    const handoffCtx: EscalationHandoffContext = {
      openKfId,
      externalUserId,
      sessionId: session.id,
      sessionResetAt: session.resetAt,
      contactId: session.contactId,
      recentMessages: opts.recentMessages ?? [],
      routeIntent: opts.routeIntent,
      escalationReason: opts.reason,
      intentLevel: opts.intentLevel,
      target,
      transOk,
      transState,
    };
    void this.escalationRouter.dispatchHandoff(handoffCtx).catch((err: any) => {
      this.logger.warn(`升级交接派发异常: ${err?.message}`);
    });
  }

  /**
   * 知会模式（advisor-assignment-plan §3.6）：目标为归属顾问时不转接待——
   * 话术普通 sendText（state 仍为 AI 接待，无 95018 限制）→ 幂等二维码引导（可达）→
   * 升级服务照调 → 落库（会话/联系人状态不动，AI 继续全流程服务）→ 异步派单知会顾问
   * （ESCALATION 任务 payload.mode=NOTIFY + 企微应用消息；顾问经企微好友私聊联系客户）。
   */
  private async notifyAdvisorAndReply(
    openKfId: string,
    externalUserId: string,
    session: { id: string; contactId: string; turnCount: number; resetAt: Date | null },
    opts: {
      reply: string;
      reason: string;
      routeIntent: KfRouteIntent;
      confidence: number;
      aiIntentLevel?: string;
      recentMessages?: { role: 'user' | 'assistant'; content: string }[];
      intentLevel?: string;
    },
    target: EscalationTarget,
  ): Promise<void> {
    const advisorName = target.employee?.name ?? '专属顾问';
    const reply = (
      this.settings.get('KF_ADVISOR_NOTIFY_REPLY') ??
      `已为您通知专属顾问${advisorName}，TA 会尽快与您联系；您也可以长按下方二维码提前加上 TA，方便随时沟通~`
    ).replaceAll('{name}', advisorName);

    try {
      await this.kfApiService.sendText(openKfId, externalUserId, reply);
    } catch (err: any) {
      this.logger.warn(`知会话术发送失败（不阻断知会派单）: ${err.message}`);
    }
    // 二维码引导：本轮一次；此时 state 未变，普通通道必然可达（转接待路径的 95018 限制不适用）
    await this.maybeSendContactCard(openKfId, externalUserId, session, target.memberUserid);

    // 升级服务：为客户设置专属专员（与转接状态正交，客户侧获得顾问入口）；失败不阻断
    let upgradeNote = 'skip';
    if (target.servicerUserid) {
      try {
        await this.kfApiService.upgradeService(
          openKfId,
          externalUserId,
          target.servicerUserid,
          this.settings.get('KF_UPGRADE_WORDING'),
        );
        upgradeNote = 'ok';
      } catch (err: any) {
        upgradeNote = `fail(${String(err?.message ?? err).slice(0, 60)})`;
        this.logger.warn(`升级服务设置失败（不阻断知会）: ${err?.message}`);
      }
    }
    this.logger.log(
      `已知会专属顾问（未转接待）: externalUserId=${externalUserId}, reason=${opts.reason}, servicer=${target.servicerUserid ?? '-'}`,
    );

    await this.prisma.conversationMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        type: 'TEXT',
        origin: 'SERVICER',
        content: reply,
        openKfId,
        externalUserId,
        sendTime: new Date(),
        routeIntent: opts.routeIntent,
        aiIntentLevel: opts.aiIntentLevel as any,
        aiConfidence: opts.confidence,
        escalationReason: opts.reason,
        internalNote: `顾问知会(未转接待): reason=${target.reason}, servicer=${target.servicerUserid ?? '-'}, upgrade=${upgradeNote}, mode=NOTIFY`,
      },
    });

    // 会话状态不动（AI 继续服务，后续轮次自然走全流程），仅刷新活跃时间
    await this.prisma.conversationSession.update({
      where: { id: session.id },
      data: { lastActiveAt: new Date() },
    });

    // 异步交接接力（复用 TRANSFER 通道）：摘要 → ESCALATION 任务（payload.mode=NOTIFY）→ 通知顾问
    const handoffCtx: EscalationHandoffContext = {
      openKfId,
      externalUserId,
      sessionId: session.id,
      sessionResetAt: session.resetAt,
      contactId: session.contactId,
      recentMessages: opts.recentMessages ?? [],
      routeIntent: opts.routeIntent,
      escalationReason: opts.reason,
      intentLevel: opts.intentLevel,
      target,
      transOk: false,
      transState: 1,
    };
    void this.escalationRouter.dispatchHandoff(handoffCtx).catch((err: any) => {
      this.logger.warn(`顾问知会派发异常: ${err?.message}`);
    });
  }

  /** 无关话题：固定话术短路；会话状态/意向/轮次一律不动（闲聊不代表意向变化） */
  async replyOffTopic(
    openKfId: string,
    externalUserId: string,
    session: { id: string },
    route: KfIntentResult,
  ): Promise<void> {
    const reply =
      this.settings.get('KF_OFF_TOPIC_REPLY') ??
      '这个问题超出了我的服务范围，您可以问问我们的产品和使用方法哦～';
    await this.kfApiService.sendText(openKfId, externalUserId, reply);

    await this.prisma.conversationMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        type: 'TEXT',
        origin: 'SERVICER',
        content: reply,
        openKfId,
        externalUserId,
        sendTime: new Date(),
        routeIntent: 'OFF_TOPIC',
        aiConfidence: route.confidence,
      },
    });
    await this.prisma.conversationSession.update({
      where: { id: session.id },
      data: { lastActiveAt: new Date() },
    });
  }

  /**
   * 购买意向：先发一条产品简介（LLM 结合产品事实与对话语境生成；失败/合规不过
   * 降级平台参数 KF_PRODUCT_CARD_GUIDE 固定引导语）、后发小程序产品卡（商品详情页）。
   * 简介与卡片两条消息独立落库；卡片发送失败仅记日志——简介已送达，微信 send 故障时
   * 再调 LLM 兜底同样发不出。
   */
  async replyWithProductCard(
    openKfId: string,
    externalUserId: string,
    session: { id: string },
    route: KfIntentResult,
    recentMessages?: { role: 'user' | 'assistant'; content: string }[],
  ): Promise<void> {
    const product = route.product!;
    // 简介先行（draftProductIntro 任何失败返回 null，永不阻断发卡链路）
    const guide =
      (await this.draftProductIntro(product, recentMessages)) ??
      this.settings.get('KF_PRODUCT_CARD_GUIDE') ??
      '为您找到了匹配的商品，点击卡片即可查看详情～';
    await this.kfApiService.sendText(openKfId, externalUserId, guide);
    // 简介文本独立落库（客户实际收到 文本+卡 两条；hasSentProductCard 哨兵只认 MINIPROGRAM，不受影响）
    await this.prisma.conversationMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        type: 'TEXT',
        origin: 'SERVICER',
        content: guide,
        openKfId,
        externalUserId,
        sendTime: new Date(),
        routeIntent: 'SALES',
        aiConfidence: route.confidence,
      },
    });

    const appid = this.settings.get('MINIAPP_APPID') ?? '';
    const pagePath = `pages/product/detail?slug=${product.slug}`;
    if (appid) {
      try {
        const thumbMediaId = await this.resolveCardThumbMediaId();
        await this.kfApiService.sendMiniProgram(openKfId, externalUserId, {
          appid,
          title: `「${product.name}」点击查看详情`,
          thumbMediaId,
          pagePath,
        });
      } catch (err: any) {
        this.logger.error(`产品卡发送失败: ${err.message}`);
      }
    } else {
      this.logger.warn('缺少 MINIAPP_APPID 配置，跳过产品卡发送');
    }

    await this.prisma.conversationMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        type: 'MINIPROGRAM',
        origin: 'SERVICER',
        content: guide,
        openKfId,
        externalUserId,
        sendTime: new Date(),
        routeIntent: 'SALES',
        aiConfidence: route.confidence,
        recommendedProductId: product.slug,
        internalNote: `产品卡: ${pagePath}`,
      },
    });

    // 意图驱动的代码转移：不经 validateTransition（它约束的是 LLM 幻觉跳转，表内无
    // GREETING→PRODUCT_MATCH 边）；先例：router takeOver 直写 ESCALATED
    await this.prisma.conversationSession.update({
      where: { id: session.id },
      data: { state: 'PRODUCT_MATCH', lastActiveAt: new Date() },
    });
    this.logger.log(`产品卡已发送: slug=${product.slug}, to=${externalUserId}`);
  }

  /**
   * 产品简介文案（LLM 生成）：复用 kf_reception 场景 LLM 配置，结合产品事实与最近对话
   * 写 1~3 句推荐语；合规校验（绝对化用语黑名单）不过视为失败。任何一步失败/未配置
   * 返回 null，调用方降级固定引导语——简介挂掉绝不阻断发卡。
   */
  private async draftProductIntro(
    product: { name: string; slug: string },
    recentMessages?: { role: 'user' | 'assistant'; content: string }[],
  ): Promise<string | null> {
    try {
      const resolved = await this.agentResolver.resolve('kf_reception');
      if (!resolved.apiUrl || !resolved.apiKey) return null;

      const detail = await this.prisma.product.findUnique({
        where: { slug: product.slug },
        select: {
          name: true,
          category: true,
          shortDescription: true,
          description: true,
          features: true,
          priceFen: true,
          billingCycle: true,
          trialDays: true,
        },
      });
      if (!detail) return null;

      const intro = await this.llmClient.chat({
        systemPrompt: PRODUCT_INTRO_SYSTEM_PROMPT,
        userContent: buildIntroUserContent(detail, recentMessages),
        temperature: resolved.temperature ?? 0.7,
        maxTokens: 256,
        timeoutMs: 10_000,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        thinkingParam: resolved.thinkingParam,
        trace: {
          sceneKey: 'kf_reception',
          refType: 'kf_product_intro',
          refId: product.slug,
          llmConfigId: resolved.llmConfigId,
        },
      });

      const text = intro.trim();
      if (!text) return null;
      if (!this.compliance.check(text).ok) {
        this.logger.warn(`产品简介命中合规拦截，降级固定引导语: slug=${product.slug}`);
        return null;
      }
      // 保险截断（LLM 失控长输出；正常 1~3 句远小于此）
      return text.length > 600 ? text.slice(0, 600) : text;
    } catch (err: any) {
      this.logger.warn(`产品简介生成失败，降级固定引导语: slug=${product.slug}, ${err?.message}`);
      return null;
    }
  }

  /**
   * 产品卡防重：单轮会话（resetAt 后）已发过（SERVICER+MINIPROGRAM 消息为本分支独占哨兵）
   * 则落回生成全流程，购买信号交给对话推进（生成层 sendPaymentLink 订单卡）。
   */
  async hasSentProductCard(session: { id: string; resetAt: Date | null }): Promise<boolean> {
    const sent = await this.prisma.conversationMessage.findFirst({
      where: {
        sessionId: session.id,
        origin: 'SERVICER',
        type: 'MINIPROGRAM',
        sendTime: { gt: session.resetAt ?? new Date(0) },
      },
      select: { id: true },
    });
    return !!sent;
  }

  /**
   * 为已建订单发送小程序订单卡（标题多商品拼接）。失败 throw——订单已建，调用方决定降级。
   * 封面优先首商品主图（与标题取首商品名一致）；无图/不可公网加载回落本地默认封面。
   */
  async sendOrderCardForOrder(
    openKfId: string,
    externalUserId: string,
    order: {
      orderNo: string;
      product?: { name: string; coverImage?: string | null; images?: string[] } | null;
      items?: {
        product?: { name: string; coverImage?: string | null; images?: string[] } | null;
      }[];
    },
  ): Promise<void> {
    const appid = this.settings.get('MINIAPP_APPID') ?? '';
    if (!appid) throw new Error('缺少 MINIAPP_APPID 配置');

    // 多商品取首商品名 + 件数概要；单商品/存量单沿用原名
    const itemNames = (order.items ?? [])
      .map((i) => i.product?.name)
      .filter((n): n is string => !!n);
    const title =
      itemNames.length > 1
        ? `「${itemNames[0]}」等${itemNames.length}件商品，点击完成购买`
        : `「${order.product?.name ?? itemNames[0] ?? '商品'}」点击完成购买`;

    // 封面：首商品 cover_image（缺失回退 images[0]），resolveCardCoverUrl 做公网校验；
    // 回落形态（= 默认封面 URL）直接走本地默认封面路径，吃全局 media_id 缓存
    const serverUrl = resolveServerUrl(this.settings);
    const firstProduct = order.items?.[0]?.product ?? order.product;
    const resolvedCover = resolveCardCoverUrl(
      firstProduct?.coverImage ?? firstProduct?.images?.[0] ?? null,
      serverUrl,
    );
    const coverUrl =
      resolvedCover === getDefaultCardCoverUrl(serverUrl) ? undefined : resolvedCover;

    const thumbMediaId = await this.resolveCardThumbMediaId(coverUrl);
    await this.kfApiService.sendMiniProgram(openKfId, externalUserId, {
      appid,
      title,
      thumbMediaId,
      pagePath: `pages/order/confirm/index?orderNo=${order.orderNo}`,
    });

    this.logger.log(
      `订单卡片已发送: orderNo=${order.orderNo}, to=${externalUserId}, 封面=${coverUrl ?? '默认'}`,
    );
  }

  /**
   * 打包建单工具的发卡上移（S3：工具只做业务，通道只做投递）——硬编码路径与管线共用。
   * 按工具调用结果查单后发卡；发卡失败不吞单（订单已建，顾客可从订单列表找回），warn 留痕。
   */
  async sendCardForToolCall(
    openKfId: string,
    externalUserId: string,
    sessionId: string,
    call: { name: string; result: Record<string, unknown> },
  ): Promise<void> {
    if (call.name !== KF_PACKAGE_ORDER_TOOL) return;
    const orderNo = typeof call.result?.orderNo === 'string' ? call.result.orderNo : null;
    if (!orderNo) {
      this.logger.warn(`打包建单结果缺 orderNo，跳过发卡: to=${externalUserId}`);
      return;
    }
    const order = await this.prisma.order.findFirst({
      where: { orderNo, sessionId },
      include: {
        // 封面字段：发卡时优先首商品主图
        product: { select: { name: true, coverImage: true, images: true } },
        items: {
          include: { product: { select: { name: true, coverImage: true, images: true } } },
        },
      },
    });
    if (!order) {
      this.logger.warn(`打包建单未找到订单，跳过发卡: orderNo=${orderNo}, to=${externalUserId}`);
      return;
    }
    try {
      await this.sendOrderCardForOrder(openKfId, externalUserId, order);
    } catch (err: any) {
      this.logger.warn(`打包单卡片发送失败（不吞单）: orderNo=${orderNo}, ${err.message}`);
    }
  }

  /**
   * 逼单转化：为推荐商品创建 PENDING 订单并发送小程序卡片。
   * 顾客点卡片进小程序订单确认页完成 JSAPI 支付；
   * 建单或发卡失败时降级发文本兜底话术。
   */
  async sendOrderCard(
    openKfId: string,
    externalUserId: string,
    sessionId: string,
    items?: { slug: string; quantity?: number }[],
  ): Promise<void> {
    try {
      if (!items?.length) {
        await this.kfApiService.sendText(
          openKfId,
          externalUserId,
          '请回复您感兴趣的商品名称，我来为您下单～',
        );
        return;
      }

      // 1. 建单（PENDING，关联会话，归因 Contact）
      const contact = await this.prisma.contact.findUnique({ where: { openId: externalUserId } });
      if (!contact) throw new Error(`未找到访客档案: ${externalUserId}`);

      const order = await this.orderService.createOrder({
        contactId: contact.id,
        items: items.map((i) => ({ productId: i.slug, quantity: i.quantity ?? 1 })),
        sessionId,
      });

      // 2. 发小程序卡片（封面 media_id 缓存 2.5 天，media_id 本身 3 天有效）
      await this.sendOrderCardForOrder(openKfId, externalUserId, order);
    } catch (err: any) {
      this.logger.error(`订单卡片发送失败，降级发文本: ${err.message}`);
      try {
        await this.kfApiService.sendText(
          openKfId,
          externalUserId,
          '购买链接生成失败，请稍后重试或直接联系我们～',
        );
      } catch (sendErr: any) {
        this.logger.error(`降级文本发送也失败: ${sendErr.message}`);
      }
    }
  }

  /**
   * 小程序卡片封面 media_id（media/upload 通用接口，内部自动降级自建应用 token）。
   * 传 coverUrl 时下载商品图上传，按 URL 哈希独立缓存（media_id 3 天有效，缓存 2.5 天）；
   * 下载/上传失败回落本地默认封面（保证发卡不因封面挂掉）。
   */
  async resolveCardThumbMediaId(coverUrl?: string): Promise<string> {
    if (coverUrl) {
      const mediaId = await this.uploadCoverFromUrl(coverUrl);
      if (mediaId) return mediaId;
      this.logger.warn(`商品封面下载/上传失败，回落默认封面: ${coverUrl}`);
    }

    const cacheKey = 'kf:card:thumb_media_id';
    const CACHE_TTL_MS = 2.5 * 24 * 60 * 60 * 1000;

    try {
      const cached = await this.redisService.get<string>(cacheKey);
      if (cached) return cached;
    } catch {
      // Redis 不可用则每次重新上传（成本可接受）
    }

    const coverPath = path.resolve(process.cwd(), 'assets/default-card-cover.png');
    const mediaId = await this.kfApiService.uploadCardCover(coverPath);

    try {
      await this.redisService.set(cacheKey, mediaId, CACHE_TTL_MS);
    } catch {
      // 忽略缓存写入失败
    }
    return mediaId;
  }

  /** 远程封面下载→上传，按 URL 哈希缓存 media_id；任何失败返回 null 由调用方回落 */
  private async uploadCoverFromUrl(coverUrl: string): Promise<string | null> {
    const cacheKey = `kf:card:thumb_media_id:${createHash('sha1').update(coverUrl).digest('hex')}`;
    const CACHE_TTL_MS = 2.5 * 24 * 60 * 60 * 1000;

    try {
      const cached = await this.redisService.get<string>(cacheKey);
      if (cached) return cached;
    } catch {
      // Redis 不可用则重新上传
    }

    try {
      const res = await fetch(coverUrl);
      if (!res.ok) return null;
      const buffer = Buffer.from(await res.arrayBuffer());
      const mediaId = await this.kfApiService.uploadCardCoverBuffer(buffer);
      try {
        await this.redisService.set(cacheKey, mediaId, CACHE_TTL_MS);
      } catch {
        // 忽略缓存写入失败
      }
      return mediaId;
    } catch {
      return null;
    }
  }

  // ─── 活码引导（触点归一 B3：欢迎语/升级挽留话术带门店活码）────────────

  /** 内置默认引导句（平台参数 KF_GUIDE_LIVECODE_TEXT 可覆盖） */
  private static readonly DEFAULT_GUIDE_TEXT =
    '添加您的专属美容师企业微信，测肤报告解读、专属福利不遗漏哦～';

  /** 活码引导总开关（KF_GUIDE_LIVECODE_ENABLED，填 false 关闭；留空或其他值默认开启） */
  get guideLivecodeEnabled(): boolean {
    return this.settings.get('KF_GUIDE_LIVECODE_ENABLED') !== 'false';
  }

  /**
   * 引导句文案（内置默认 / 平台参数覆盖），发送前过合规红线（KF_COMPLIANCE 同一通道）：
   * 命中禁用词 → 返回 null，调用方降级为不带引导句的纯话术。
   */
  resolveGuideText(): string | null {
    const text =
      this.settings.get('KF_GUIDE_LIVECODE_TEXT') || KfReplyActionsService.DEFAULT_GUIDE_TEXT;
    return this.compliance.check(text).ok ? text : null;
  }

  /**
   * 活码来源解析（优先级递降，任何一步异常降级下一级，自身不 throw）：
   * ① Contact 归属销售（ownerEmployeeId）→ 其 Employee 配对门店（StoreStaff）→ 门店绑定
   *   的 ACTIVE LiveCode qrUrl（scene=2 二维码码图）
   * ② 全局默认活码（settings KF_GUIDE_LIVECODE_URL）
   * ③ null = 无活码，调用方只发文本（现行为），不发空卡
   */
  async resolveGuideLiveCodeUrl(contactId: string): Promise<string | null> {
    try {
      const contact = await this.prisma.contact.findUnique({
        where: { id: contactId },
        select: { ownerEmployeeId: true },
      });
      if (contact?.ownerEmployeeId) {
        const staff = await this.prisma.storeStaff.findFirst({
          where: {
            employeeId: contact.ownerEmployeeId,
            isActive: true,
            store: { deletedAt: null, liveCodeId: { not: null } },
          },
          orderBy: { updatedAt: 'desc' },
          select: { store: { select: { liveCodeId: true } } },
        });
        const liveCodeId = staff?.store?.liveCodeId;
        if (liveCodeId) {
          const liveCode = await this.prisma.liveCode.findFirst({
            where: { id: liveCodeId, status: 'ACTIVE', qrUrl: { not: null } },
            select: { qrUrl: true },
          });
          if (liveCode?.qrUrl) return liveCode.qrUrl;
        }
      }
    } catch (err: any) {
      this.logger.warn(`归属门店活码解析失败（降级全局默认）: ${err?.message}`);
    }
    const fallback = this.settings.get('KF_GUIDE_LIVECODE_URL')?.trim();
    return fallback || null;
  }

  /**
   * 发送活码图片消息（客户长按识别添加企微）。image 仅普通 send_msg 通道可达
   * （48h 内有客户交互；官方 path/95122：send_msg_on_event 仅支持文本/菜单），
   * 调用方须自行确认可达性。下载/上传/发送任何失败 → warn 收敛返回 false，不炸调用链。
   */
  async sendGuideLivecodeImage(
    openKfId: string,
    externalUserId: string,
    qrUrl: string,
  ): Promise<boolean> {
    try {
      const mediaId = await this.resolveGuideMediaId(qrUrl);
      await this.kfApiService.sendKfMessage({
        touser: externalUserId,
        open_kfid: openKfId,
        msgtype: 'image',
        image: { media_id: mediaId },
      });
      return true;
    } catch (err: any) {
      this.logger.warn(`活码引导图发送失败: ${err?.message}`);
      return false;
    }
  }

  /** 活码图下载 → 临时素材 media_id（按 URL 哈希缓存 2.5 天，media_id 本身 3 天有效） */
  private async resolveGuideMediaId(qrUrl: string): Promise<string> {
    const cacheKey = `kf:guide:livecode_media_id:${createHash('sha1').update(qrUrl).digest('hex')}`;
    const CACHE_TTL_MS = 2.5 * 24 * 60 * 60 * 1000;
    try {
      const cached = await this.redisService.get<string>(cacheKey);
      if (cached) return cached;
    } catch {
      // Redis 不可用则每次重新上传（成本可接受）
    }

    // 企微图床偶发 200 空响应体，空体重试一次（同 maybeSendContactCard 经验）
    let res = await fetch(qrUrl);
    if (!res.ok) throw new Error(`活码下载失败: HTTP ${res.status}`);
    let buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length) {
      res = await fetch(qrUrl);
      if (!res.ok) throw new Error(`活码重试下载失败: HTTP ${res.status}`);
      buffer = Buffer.from(await res.arrayBuffer());
    }
    if (!buffer.length) throw new Error('活码下载重试后仍为空');

    const mediaId = await this.kfApiService.uploadKfTempImage(buffer, 'guide-livecode.png');
    try {
      await this.redisService.set(cacheKey, mediaId, CACHE_TTL_MS);
    } catch {
      // 忽略缓存写入失败
    }
    return mediaId;
  }
}

// ─── 产品简介 prompt 与纯函数（单测锚点）──────────────────────────

const PRODUCT_INTRO_SYSTEM_PROMPT = [
  '你是商家客服，即将给顾客发送一个商品小程序卡片，请先写一条卡片前的产品推荐语（1~3 句）。',
  '要求：',
  '- 只使用给定产品事实，严禁编造功效、价格、优惠或承诺',
  '- 结合最近对话贴合顾客诉求，语气自然亲切，不生硬',
  '- 结尾自然引导顾客查看即将发送的商品卡片',
  '- 不使用绝对化用语（如「第一」「最」「国家级」），不做医疗功效宣称',
  '- 直接输出推荐语文本，不要任何解释、引号或前后缀',
].join('\n');

/** 简介出参形状（draftProductIntro 的 findUnique select 推断类型的结构子集，便于单测构造） */
interface ProductIntroFact {
  name: string;
  category: string | null;
  shortDescription: string | null;
  description: string | null;
  features: unknown;
  priceFen: number;
  billingCycle: string;
  trialDays: number | null;
}

/** 产品事实 + 最近对话 → 简介生成 userContent（对话只取末 6 条、每条截 200 字，控 token） */
function buildIntroUserContent(
  detail: ProductIntroFact,
  recentMessages?: { role: 'user' | 'assistant'; content: string }[],
): string {
  const features = readFeatures(detail.features);
  const facts = [
    `- 名称：${detail.name}`,
    detail.category ? `- 类目：${detail.category}` : null,
    detail.shortDescription ? `- 简介：${detail.shortDescription}` : null,
    features.length ? `- 卖点：${features.join('、')}` : null,
    detail.description ? `- 详情：${detail.description.slice(0, 300)}` : null,
    `- 价格：${formatProductPrice(detail)}`,
  ].filter((l): l is string => l != null);

  const history =
    recentMessages
      ?.slice(-6)
      .map((m) => `${m.role === 'user' ? '顾客' : '客服'}：${m.content.slice(0, 200)}`) ?? [];

  return [
    '## 产品事实（唯一信息来源，严禁编造）',
    ...facts,
    '',
    '## 最近对话（用于贴合语气，不要复述）',
    ...(history.length ? history : ['（无）']),
  ].join('\n');
}

/** 价格行：分转元去尾零；月/年订阅带周期后缀；试用天数非零附加 */
function formatProductPrice(
  detail: Pick<ProductIntroFact, 'priceFen' | 'billingCycle' | 'trialDays'>,
): string {
  const yuan = (detail.priceFen / 100).toFixed(2).replace(/\.00$/, '');
  const cycleSuffix =
    detail.billingCycle === 'MONTHLY' ? '/月' : detail.billingCycle === 'YEARLY' ? '/年' : '';
  let s = `¥${yuan}${cycleSuffix}`;
  if (detail.trialDays && detail.trialDays > 0) s += `，支持 ${detail.trialDays} 天试用`;
  return s;
}

/** features JsonValue 安全读 string[]（非字符串数组/脏元素静默丢弃） */
function readFeatures(features: unknown): string[] {
  if (!Array.isArray(features)) return [];
  return features.filter((f): f is string => typeof f === 'string' && !!f.trim());
}
