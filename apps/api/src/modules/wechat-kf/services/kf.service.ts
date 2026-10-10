import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import * as path from 'path';
import type { KfRouteIntent } from '@wesale/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { SettingsService } from '../../settings/settings.service';
import { ContactWayService } from '../../wecom/services/contact-way.service';
import { WechatKfApiService } from './kf-api.service';
import { SalesLlmService } from './sales-llm.service';
import { KfIntentService, KfIntentResult } from './kf-intent.service';
import {
  EscalationHandoffContext,
  KfEscalationRouterService,
} from './kf-escalation-router.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { OrderService } from '../../product/services/order.service';
import { KfAgentService } from './kf-agent.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';

/** sync_msg 返回的单条消息 */
interface KfSyncMsg {
  msgid: string;
  open_kfid?: string;
  external_userid?: string;
  send_time: number;
  origin: number; // 3=客户 4=系统 5=接待人员
  servicer_userid?: string;
  msgtype: string;
  [key: string]: any; // 各消息类型的具体内容
}

/** sync_msg 返回结果 */
interface KfSyncResult {
  errcode: number;
  errmsg: string;
  next_cursor: string;
  has_more: number;
  msg_list: KfSyncMsg[];
}

/** KF 回调解析结果 */
export interface KfCallbackEvent {
  token: string;
  openKfId: string;
}

/** 预映射的消息行，用于批量插入 */
interface PreMappedMessage {
  kfMsgId: string;
  sessionKey: string;
  externalUserId?: string;
  role: 'user' | 'assistant';
  origin: string;
  type: string;
  content: string;
  sendTime: Date;
  servicerUserId?: string;
}

const ORIGIN_MAP: Record<number, 'CUSTOMER' | 'SYSTEM' | 'SERVICER'> = {
  3: 'CUSTOMER',
  4: 'SYSTEM',
  5: 'SERVICER',
};

const MSGTYPE_MAP: Record<string, string> = {
  text: 'TEXT',
  image: 'IMAGE',
  voice: 'VOICE',
  video: 'VIDEO',
  file: 'FILE',
  location: 'LOCATION',
  link: 'LINK_CARD',
  miniprogram: 'MINIPROGRAM',
  msgmenu: 'MENU',
  business_card: 'BUSINESS_CARD',
  event: 'EVENT',
};

@Injectable()
export class WechatKfService implements OnModuleDestroy {
  private readonly logger = new Logger(WechatKfService.name);
  private debounceTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly kfApiService: WechatKfApiService,
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly salesLlmService: SalesLlmService,
    private readonly orderService: OrderService,
    private readonly contactWayService: ContactWayService,
    private readonly knowledge: KnowledgeService,
    private readonly kfIntentService: KfIntentService,
    private readonly escalationRouter: KfEscalationRouterService,
    private readonly kfAgentService: KfAgentService,
    private readonly customerProfileService: CustomerProfileService,
  ) {}

  onModuleDestroy() {
    for (const [, timer] of this.debounceTimers) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
  }

  // ─── 公共方法（供 tRPC router 调用）────────────────────────────

  async sendText(openKfId: string, externalUserId: string, content: string): Promise<any> {
    try {
      const result = await this.kfApiService.sendText(openKfId, externalUserId, content);
      this.logger.log(`发送文本消息成功: to=${externalUserId}`);
      return result;
    } catch (error: any) {
      this.logger.error(`发送文本消息失败: to=${externalUserId}`, error);
      throw error;
    }
  }

  async sendLink(
    openKfId: string,
    externalUserId: string,
    link: { title: string; desc: string; url: string; thumb_url?: string },
  ): Promise<any> {
    try {
      const result = await this.kfApiService.sendLink(openKfId, externalUserId, link);
      this.logger.log(`发送链接消息成功: to=${externalUserId}, title=${link.title}`);
      return result;
    } catch (error: any) {
      this.logger.error(`发送链接消息失败: to=${externalUserId}`, error);
      throw error;
    }
  }

  parseKfCallback(xmlData: Record<string, string>): KfCallbackEvent | null {
    const event = xmlData.Event;
    if (event !== 'kf_msg_or_event') {
      return null;
    }

    const token = xmlData.Token || '';
    const openKfId = xmlData.open_kfid || xmlData.OpenKfId || '';

    if (!openKfId) {
      this.logger.warn(`KF 回调缺少 OpenKfId, 已知字段: ${Object.keys(xmlData).join(',')}`);
      return null;
    }

    return { token, openKfId };
  }

  // ─── 核心同步流程 ────────────────────────────────────────────

  async handleCallbackAndSync(callbackToken: string, openKfId: string): Promise<void> {
    // 分布式锁：防止同一 openKfId 并发同步
    let lockValue: string | null = null;
    const redisAvailable = this.redisService.isAvailable();

    if (redisAvailable) {
      try {
        lockValue = await this.redisService.acquireLock(`kf:sync:${openKfId}`, 30_000);
      } catch {
        this.logger.warn('获取分布式锁异常，跳过锁');
      }
      if (!lockValue) {
        this.logger.warn(`跳过同步，锁被占用: openKfId=${openKfId}`);
        return;
      }
    }

    try {
      const cursorRow = await this.prisma.kfSyncCursor.findUnique({ where: { openKfId } });
      let currentCursor = cursorRow?.cursor;
      let hasMore = true;

      while (hasMore) {
        const result: KfSyncResult = await this.kfApiService.syncKfMessage(
          openKfId,
          currentCursor,
          callbackToken,
          1000,
        );

        if (result.errcode !== 0) {
          this.logger.error(`sync_msg 失败: ${result.errmsg} (errcode: ${result.errcode})`);
          return;
        }

        if (result.msg_list?.length > 0) {
          this.logger.log(`sync_msg 返回 ${result.msg_list.length} 条消息`);
          const newMsgs = await this.batchPersistMessages(
            result.msg_list,
            openKfId,
            result.next_cursor,
          );

          // 仅对真正新增的客户文本消息入队防抖自动回复
          const customerMsgs = newMsgs.filter(
            (m) => m.origin === 3 && m.external_userid && m.msgtype === 'text',
          );
          for (const msg of customerMsgs) {
            const sessionKey = `${openKfId}:${msg.external_userid}`;
            const content = msg.text?.content || '';
            await this.enqueueForAutoReply(sessionKey, openKfId, msg.external_userid!, content);
          }

          // 会话转接台账：session_status_change 事件校准当前接待人（best-effort，不阻断同步）
          await this.syncServicerLedger(openKfId, newMsgs);

          // 进会话欢迎语：enter_session 事件补发能力介绍（best-effort，不阻断同步）
          await this.syncWelcomeOnEnterSession(openKfId, newMsgs);

          // 客户画像异步更新（fire-and-forget）：服务内部自带节流/锁定/开关，失败不阻断同步
          const profileExternalIds = [
            ...new Set(
              newMsgs
                .filter((m) => m.origin === 3 && m.external_userid)
                .map((m) => m.external_userid!),
            ),
          ];
          for (const uid of profileExternalIds) {
            void this.customerProfileService
              .scheduleUpdate({ externalUserId: uid, trigger: 'kf_message' })
              .catch((err: Error) => this.logger.warn(`客户画像更新失败: ${uid} ${err?.message}`));
          }
        } else if (result.next_cursor) {
          // 空批次也推进 cursor
          await this.prisma.kfSyncCursor.upsert({
            where: { openKfId },
            create: { openKfId, cursor: result.next_cursor },
            update: { cursor: result.next_cursor },
          });
        }

        currentCursor = result.next_cursor;
        hasMore = result.has_more === 1;
      }

      this.logger.log(`KF 消息同步完成: openKfId=${openKfId}`);
    } catch (error: any) {
      this.logger.error(`KF 消息同步异常: openKfId=${openKfId}`, error);
    } finally {
      if (lockValue) {
        try {
          await this.redisService.releaseLock(`kf:sync:${openKfId}`, lockValue);
        } catch {
          // 锁有 TTL 兜底，释放失败不阻塞
        }
      }
    }
  }

  // ─── 批量持久化（事务）─────────────────────────────────────

  /**
   * 会话转接台账：session_status_change 事件回写当前接待人。
   * 升级时 sync 侧（escalateAndReply）已先行写入，事件回写做校准修正（覆盖人工间再转接）；
   * 仅在 new_servicer_userid 非空时写（不揣测 change_type 全集语义），best-effort 不阻断同步循环。
   */
  private async syncServicerLedger(openKfId: string, newMsgs: KfSyncMsg[]): Promise<void> {
    for (const msg of newMsgs) {
      if (msg.msgtype !== 'event' || msg.event?.event_type !== 'session_status_change') continue;
      const servicer = msg.event.new_servicer_userid as string | undefined;
      if (!servicer || !msg.external_userid) continue;
      try {
        await this.prisma.conversationSession.updateMany({
          where: { sessionKey: `${openKfId}:${msg.external_userid}` },
          data: { servicerUserId: servicer },
        });
      } catch (err: any) {
        this.logger.warn(
          `转接台账回写失败: sessionKey=${openKfId}:${msg.external_userid}, ${err?.message}`,
        );
      }
    }
  }

  /**
   * 在单个事务内：批量 upsert Contact/Session + createMany Message + 更新 cursor
   * 返回真正新插入的 KfSyncMsg[]
   */
  private async batchPersistMessages(
    msgList: KfSyncMsg[],
    openKfId: string,
    nextCursor: string,
  ): Promise<KfSyncMsg[]> {
    return this.prisma.$transaction(async (tx) => {
      // 1. 预映射：收集唯一实体和消息行
      const uniqueUserIds = new Set<string>();
      const sessionKeyToUserMap = new Map<string, string>(); // sessionKey -> externalUserId
      const sessionKeyMaxTime = new Map<string, number>(); // sessionKey -> max send_time
      const preMapped: PreMappedMessage[] = [];

      for (const msg of msgList) {
        const externalUserId = msg.external_userid;
        const msgOpenKfId = msg.open_kfid || openKfId;

        if (!externalUserId) continue;

        const sessionKey = `${msgOpenKfId}:${externalUserId}`;
        uniqueUserIds.add(externalUserId);
        sessionKeyToUserMap.set(sessionKey, externalUserId);

        const prevMax = sessionKeyMaxTime.get(sessionKey) || 0;
        if (msg.send_time > prevMax) sessionKeyMaxTime.set(sessionKey, msg.send_time);

        preMapped.push({
          kfMsgId: msg.msgid,
          sessionKey,
          externalUserId,
          role: msg.origin === 5 ? 'assistant' : 'user',
          origin: ORIGIN_MAP[msg.origin] || 'CUSTOMER',
          type: MSGTYPE_MAP[msg.msgtype] || 'TEXT',
          content: this.extractContent(msg),
          sendTime: new Date(msg.send_time * 1000),
          servicerUserId: msg.servicer_userid,
        });
      }

      if (preMapped.length === 0) {
        // 仅有事件消息，只更新 cursor
        if (nextCursor) {
          await tx.kfSyncCursor.upsert({
            where: { openKfId },
            create: { openKfId, cursor: nextCursor },
            update: { cursor: nextCursor },
          });
        }
        return [];
      }

      // 2. 批量 upsert Contacts
      const contactMap = new Map<string, string>(); // openId -> contact.id
      for (const uid of uniqueUserIds) {
        const c = await tx.contact.upsert({
          where: { openId: uid },
          create: { openId: uid },
          update: { lastActiveAt: new Date() },
        });
        contactMap.set(uid, c.id);
      }

      // 3. 批量 upsert Sessions（turnCount 只随客户消息增长，见第 5 步）
      // 超过 KF_SESSION_TTL_MINUTES 未活跃的会话顺路重置为新一轮（状态/轮次归零，企微引导机会重新获得）
      const sessionTtlMs = Number(this.settings.get('KF_SESSION_TTL_MINUTES') ?? '720') * 60_000;
      const sessionMap = new Map<string, string>(); // sessionKey -> session.id
      for (const [sessionKey, uid] of sessionKeyToUserMap) {
        const contactId = contactMap.get(uid);
        if (!contactId) continue;
        const maxTime = sessionKeyMaxTime.get(sessionKey) || Date.now() / 1000;
        const lastActiveAt = new Date(maxTime * 1000);
        const existing = await tx.conversationSession.findUnique({ where: { sessionKey } });
        const expired = !!existing && Date.now() - existing.lastActiveAt.getTime() > sessionTtlMs;
        const s = existing
          ? await tx.conversationSession.update({
              where: { sessionKey },
              data: {
                lastActiveAt,
                ...(expired
                  ? { state: 'GREETING', intentLevel: 'UNKNOWN', turnCount: 0, resetAt: new Date() }
                  : {}),
              },
            })
          : await tx.conversationSession.create({
              data: {
                contactId,
                openKfId,
                sessionKey,
                lastActiveAt,
              },
            });
        sessionMap.set(sessionKey, s.id);
      }

      // 4. createMany Messages + skipDuplicates（利用 kfMsgId 唯一索引）
      const messageRows = preMapped
        .map((m) => {
          const sessionId = sessionMap.get(m.sessionKey);
          if (!sessionId) return null;
          return {
            sessionId,
            role: m.role,
            type: m.type as any,
            origin: m.origin as any,
            content: m.content,
            kfMsgId: m.kfMsgId,
            openKfId,
            externalUserId: m.externalUserId,
            servicerUserId: m.servicerUserId,
            sendTime: m.sendTime,
          };
        })
        .filter(Boolean) as any[];

      if (messageRows.length > 0) {
        await tx.conversationMessage.createMany({
          data: messageRows,
          skipDuplicates: true,
        });
      }

      // 5. 查回实际插入的消息，按 session 统计客户消息数更新 turnCount
      // （turnCount 语义 = 本轮客户消息条数，供「超阈值兜底引导企微」判定）
      const insertedMsgs = await tx.conversationMessage.findMany({
        where: { kfMsgId: { in: messageRows.map((m: any) => m.kfMsgId) } },
        select: { kfMsgId: true, sessionId: true, origin: true },
      });

      const newCountPerSession = new Map<string, number>();
      for (const msg of insertedMsgs) {
        if (msg.origin !== 'CUSTOMER') continue;
        newCountPerSession.set(msg.sessionId, (newCountPerSession.get(msg.sessionId) || 0) + 1);
      }
      for (const [sessionId, count] of newCountPerSession) {
        await tx.conversationSession.update({
          where: { id: sessionId },
          data: { turnCount: { increment: count } },
        });
      }

      // 6. 更新 cursor
      if (nextCursor) {
        await tx.kfSyncCursor.upsert({
          where: { openKfId },
          create: { openKfId, cursor: nextCursor },
          update: { cursor: nextCursor },
        });
      }

      // 7. 返回真正新插入的原始消息
      const insertedIds = new Set(insertedMsgs.map((m) => m.kfMsgId));
      const newSyncMsgs = msgList.filter((m) => insertedIds.has(m.msgid));
      this.logger.log(`批量持久化完成: ${msgList.length} 条中 ${newSyncMsgs.length} 条为新消息`);
      return newSyncMsgs;
    });
  }

  // ─── Redis 防抖自动回复 ────────────────────────────────────

  private async enqueueForAutoReply(
    sessionKey: string,
    openKfId: string,
    externalUserId: string,
    content: string,
  ): Promise<void> {
    const redisClient = this.redisService.getClient();
    if (!redisClient) {
      // Redis 不可用时降级为立即回复
      this.logger.warn('Redis 不可用，立即发送自动回复');
      await this.executeAutoReply(openKfId, externalUserId);
      return;
    }

    try {
      await redisClient.rpush(`kf:debounce:${sessionKey}`, content);
    } catch {
      this.logger.warn('Redis RPUSH 失败，降级为立即回复');
      await this.executeAutoReply(openKfId, externalUserId);
      return;
    }

    this.scheduleDebouncedAutoReply(sessionKey, openKfId, externalUserId);
  }

  private scheduleDebouncedAutoReply(
    sessionKey: string,
    openKfId: string,
    externalUserId: string,
  ): void {
    const debounceMs = Number(this.settings.get('KF_DEBOUNCE_MS') ?? '3000');

    // 重置已有 timer
    const existing = this.debounceTimers.get(sessionKey);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.debounceTimers.delete(sessionKey);
      this.flushAutoReply(sessionKey, openKfId, externalUserId).catch((err) =>
        this.logger.error(`防抖自动回复失败: sessionKey=${sessionKey}`, err),
      );
    }, debounceMs);

    this.debounceTimers.set(sessionKey, timer);
  }

  private async flushAutoReply(
    sessionKey: string,
    openKfId: string,
    externalUserId: string,
  ): Promise<void> {
    const redisClient = this.redisService.getClient();
    if (!redisClient) {
      this.logger.warn('Redis 不可用，跳过防抖刷新');
      return;
    }

    try {
      const results = await redisClient
        .multi()
        .lrange(`kf:debounce:${sessionKey}`, 0, -1)
        .del(`kf:debounce:${sessionKey}`)
        .exec();

      const contents: string[] = results?.[0]?.[1] || [];
      if (contents.length === 0) return;

      this.logger.log(`防抖刷新: sessionKey=${sessionKey}, ${contents.length} 条消息已合并`);
      await this.executeAutoReply(openKfId, externalUserId);
    } catch (error: any) {
      this.logger.error(`flushAutoReply 失败: sessionKey=${sessionKey}`, error);
    }
  }

  private async executeAutoReply(openKfId: string, externalUserId: string): Promise<void> {
    const sessionKey = `${openKfId}:${externalUserId}`;
    try {
      // 1. 检查企微服务状态
      const stateRes = await this.kfApiService.getKfServiceState(openKfId, externalUserId);
      const serviceState = stateRes.service_state;

      if (serviceState === 3) {
        // 人工接待中：顾问超时未响应则自动切回 AI（回收成功继续走下方 AI 流程），否则不打扰人工
        const reclaimed = await this.reclaimIfHumanIdle(openKfId, externalUserId, sessionKey);
        if (!reclaimed) {
          this.logger.log(`会话已人工接待，跳过自动回复: externalUserId=${externalUserId}`);
          return;
        }
      }

      if (serviceState === 0) {
        // 转智能助手失败不阻断回复（send_msg 独立于会话状态）
        try {
          await this.kfApiService.transKfServiceState(openKfId, externalUserId, 1);
          this.logger.log(`会话已转为智能助手: externalUserId=${externalUserId}`);
        } catch (err: any) {
          this.logger.warn(`转智能助手失败（不阻断回复）: ${err.message}`);
        }
      }

      // 2. 加载会话上下文（连带客户画像段落，注入 LLM 长期记忆）
      const session = await this.prisma.conversationSession.findUnique({
        where: { sessionKey },
        include: { contact: { select: { profileSummary: true } } },
      });
      if (!session) {
        this.logger.warn(`自动回复跳过: 未找到会话 sessionKey=${sessionKey}`);
        return;
      }

      const maxHistory = Number(this.settings.get('LLM_MAX_HISTORY_MESSAGES') ?? '20');
      const recentMessages = await this.prisma.conversationMessage.findMany({
        where: {
          sessionId: session.id,
          role: { in: ['user', 'assistant'] },
          type: 'TEXT',
        },
        orderBy: { sendTime: 'asc' },
        take: maxHistory,
        select: { role: true, content: true },
      });

      // 2.5 前置意图路由（KF_INTENT_ROUTING_ENABLED=false 时跳过分类，回退单次生成全流程）
      let route: KfIntentResult = { intent: 'CONSULT', confidence: 0 };
      if (this.settings.get('KF_INTENT_ROUTING_ENABLED') !== 'false') {
        route = await this.kfIntentService.classify(
          recentMessages as { role: 'user' | 'assistant'; content: string }[],
        );
        this.logger.log(
          `意图路由: intent=${route.intent}, confidence=${route.confidence}, to=${externalUserId}`,
        );
      }

      switch (route.intent) {
        // 无关话题：固定话术短路（不检索、不生成）
        case 'OFF_TOPIC':
          await this.replyOffTopic(openKfId, externalUserId, session, route);
          return;
        // 购买意向：引导语 + 产品卡短路；已发过卡/未命中商品则落回下方生成全流程
        case 'SALES':
          if (route.product && !(await this.hasSentProductCard(session))) {
            await this.replyWithProductCard(openKfId, externalUserId, session, route);
            return;
          }
          break;
        // 售后/无法判断：转人工
        case 'AFTERSALE':
        case 'UNKNOWN':
          await this.escalateAndReply(openKfId, externalUserId, session, {
            reply:
              this.settings.get('KF_ESCALATE_REPLY') ??
              '您的需求需要人工为您处理，已为您转接专属顾问，请稍候～',
            reason: `意图识别: ${route.intent}`,
            routeIntent: route.intent,
            confidence: route.confidence,
            recentMessages,
            intentLevel: session.intentLevel as string,
          });
          return;
      }

      // 3. 知识检索（M3）：以最近一条客户消息为 query，失败降级为空；hits 保留供 references 白名单
      const lastUserMsg = [...recentMessages].reverse().find((m) => m.role === 'user');
      const knowledgeHits = await this.knowledge
        .retrieve(lastUserMsg?.content ?? '')
        .catch(() => []);
      const knowledgeRefs = this.knowledge.formatForPrompt(knowledgeHits) || undefined;

      // 4. 调用 LLM：工具循环优先（查顾客本人订单/积分/消费），降级链 = 单次生成 → 固定兜底
      const llmCtx = {
        sessionState: session.state as string,
        intentLevel: session.intentLevel as string,
        turnCount: session.turnCount,
        messages: recentMessages as { role: 'user' | 'assistant'; content: string }[],
        knowledgeRefs,
        profileSummary: session.contact?.profileSummary ?? undefined,
      };
      let response: import('./sales-llm.service').SalesLlmResponse;
      if (this.settings.get('KF_TOOLS_ENABLED') !== 'false') {
        try {
          const identity = await this.loadKfIdentity(session.contactId, externalUserId);
          response = await this.kfAgentService.generateReplyWithTools(llmCtx, identity);
        } catch (err: any) {
          this.logger.warn(`工具循环失败，回退单次生成: ${err.message}`);
          response = await this.generateSingleReply(llmCtx);
        }
      } else {
        response = await this.generateSingleReply(llmCtx);
      }

      // 4. 校验状态转换
      const validatedState = this.salesLlmService.validateTransition(
        session.state as string,
        response.newState,
      );

      // 5. 发送回复
      if (response.escalateToHuman) {
        await this.escalateAndReply(openKfId, externalUserId, session, {
          reply: response.reply,
          reason: response.escalationReason ?? 'LLM 判断转人工',
          routeIntent: 'CONSULT',
          confidence: response.confidence,
          aiIntentLevel: response.intentLevel,
          recentMessages,
          intentLevel: session.intentLevel as string,
        });
        // 转人工后直接收敛：escalate 与 sendPaymentLink prompt 语义互斥，LLM 同真属噪声，不再逼单
        return;
      }
      await this.kfApiService.sendText(openKfId, externalUserId, response.reply);
      this.logger.log(
        `AI 回复已发送: to=${externalUserId}, state=${validatedState}, confidence=${response.confidence}`,
      );

      // 5.5 知识库参考链接：LLM 回抄的 URL 过白名单（本轮检索命中条目）后以链接卡片补发
      await this.sendKnowledgeReferences(
        openKfId,
        externalUserId,
        session.id,
        route.intent,
        knowledgeHits,
        response.references,
      );

      // 意图判断未触发时，单会话轮次超阈值兜底引导（防 LLM 漏判，默认 20）
      if (session.turnCount >= Number(this.settings.get('KF_ESCALATE_TURN_THRESHOLD') ?? '20')) {
        await this.maybeSendContactCard(openKfId, externalUserId, session);
      }

      // 6. 逼单转化：AI 建单（PENDING）→ 发小程序卡片 → 顾客进小程序支付
      if (response.sendPaymentLink) {
        await this.sendOrderCard(
          openKfId,
          externalUserId,
          session.id,
          response.recommendedProductId,
        );
      }

      // 7. 持久化 AI 回复（写入所有 AI 字段；工具循环审计记 internalNote）
      const toolTrace = (response as { toolTrace?: string[] }).toolTrace;
      await this.prisma.conversationMessage.create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          type: response.sendPaymentLink ? 'LINK_CARD' : 'TEXT',
          origin: 'SERVICER',
          content: response.reply,
          openKfId,
          externalUserId,
          sendTime: new Date(),
          internalNote: toolTrace?.length ? `tools=${toolTrace.join(',')}` : null,
          routeIntent: route.intent,
          aiIntentLevel: response.intentLevel as any,
          aiConfidence: response.confidence,
          sendPaymentCard: response.sendPaymentLink,
          recommendedProductId: response.recommendedProductId || null,
          escalationReason: response.escalationReason || null,
        },
      });

      // 8. 更新会话状态
      await this.prisma.conversationSession.update({
        where: { id: session.id },
        data: {
          state: validatedState as any,
          intentLevel: response.intentLevel as any,
          lastActiveAt: new Date(),
        },
      });

      // 9. 更新联系人状态（转人工的 ESCALATED 已在 escalateAndReply 内收敛）
      if (validatedState === 'CONVERTED') {
        await this.prisma.contact.update({
          where: { id: session.contactId },
          data: { status: 'CONVERTED', convertedAt: new Date() },
        });
      }
    } catch (error: any) {
      this.logger.error(`自动回复执行失败: to=${externalUserId}`, error);
    }
  }

  /** 单次生成（无工具循环）：失败降级固定兜底话术——与工具循环共同构成三级降级链 */
  private async generateSingleReply(llmCtx: {
    sessionState: string;
    intentLevel: string;
    turnCount: number;
    messages: { role: 'user' | 'assistant'; content: string }[];
    knowledgeRefs?: string;
  }): Promise<import('./sales-llm.service').SalesLlmResponse> {
    try {
      return await this.salesLlmService.generateReply(llmCtx);
    } catch (err: any) {
      this.logger.error(`LLM 调用失败，使用降级回复: ${err.message}`);
      return this.salesLlmService.getFallbackResponse();
    }
  }

  /** 顾客身份解析：会话 → Contact → OneID 关联的 User（未绑定则 userId=null，工具侧兜底） */
  private async loadKfIdentity(
    contactId: string,
    externalUserId: string,
  ): Promise<{ externalUserId: string; contactId: string; userId: string | null }> {
    const contact = await this.prisma.contact
      .findUnique({ where: { id: contactId }, select: { userId: true } })
      .catch(() => null);
    return { externalUserId, contactId, userId: contact?.userId ?? null };
  }

  /**
   * 知识库参考链接下发：LLM 回抄的 URL 只认本轮检索命中条目的 sourceUrl（精确匹配，防编造），
   * 逐条 sendLink 链接卡片（每条独立 try/catch，失败不阻断——主文本回复已送达）。
   */
  private async sendKnowledgeReferences(
    openKfId: string,
    externalUserId: string,
    sessionId: string,
    routeIntent: KfRouteIntent,
    hits: Awaited<ReturnType<KnowledgeService['retrieve']>>,
    references?: string[],
  ): Promise<void> {
    if (!references || references.length === 0) return;
    // 白名单 = 本轮命中的非空 sourceUrl → hit（标题取条目 title，服务端权威）
    const whitelist = new Map(
      hits.filter((h) => h.sourceUrl).map((h) => [h.sourceUrl as string, h]),
    );
    if (whitelist.size === 0) return;
    const picked = [...new Set(references)].filter((u) => whitelist.has(u)).slice(0, 2);
    for (const url of picked) {
      const hit = whitelist.get(url)!;
      try {
        await this.kfApiService.sendLink(openKfId, externalUserId, {
          title: hit.title,
          desc: '来源链接，点击查看详情',
          url,
        });
        await this.prisma.conversationMessage.create({
          data: {
            sessionId,
            role: 'assistant',
            type: 'LINK_CARD',
            origin: 'SERVICER',
            content: hit.title,
            openKfId,
            externalUserId,
            sendTime: new Date(),
            internalNote: url,
            routeIntent,
          },
        });
      } catch (err: any) {
        this.logger.warn(`参考链接发送失败（不阻断）: ${err.message}`);
      }
    }
  }

  // ─── 进会话欢迎语（enter_session 事件）────────────────────────

  /** 内置默认欢迎语：能力介绍（平台参数 KF_ENTER_WELCOME_TEXT 可覆盖） */
  private static readonly DEFAULT_ENTER_WELCOME =
    '您好，欢迎咨询～我可以帮您：① 查询订单和物流进度；② 查询积分与消费记录；③ 解答产品和使用问题。请问有什么可以帮您？';

  /**
   * 扫描本批消息中的 enter_session 事件并补发欢迎语（best-effort，不阻断 sync 循环）。
   * 欢迎语落库 internalNote='enter_session_welcome' 作哨兵：
   * session 模式下复用 sendTime > resetAt 幂等（同 maybeSendContactCard 模式）。
   */
  private async syncWelcomeOnEnterSession(openKfId: string, newMsgs: KfSyncMsg[]): Promise<void> {
    if (this.settings.get('KF_ENTER_WELCOME_ENABLED') === 'false') return;
    const triggeredExternalIds = new Set<string>();
    for (const msg of newMsgs) {
      if (msg.msgtype !== 'event' || msg.event?.event_type !== 'enter_session') continue;
      if (!msg.external_userid) continue;
      triggeredExternalIds.add(msg.external_userid); // 同批去重
    }
    for (const externalUserId of triggeredExternalIds) {
      try {
        await this.sendEnterWelcome(openKfId, externalUserId);
      } catch (err: any) {
        this.logger.warn(
          `进会话欢迎语发送失败（不阻断同步）: to=${externalUserId}, ${err.message}`,
        );
      }
    }
  }

  private async sendEnterWelcome(openKfId: string, externalUserId: string): Promise<void> {
    const sessionKey = `${openKfId}:${externalUserId}`;
    const session = await this.prisma.conversationSession.findUnique({
      where: { sessionKey },
      select: { id: true, resetAt: true },
    });
    if (!session) {
      this.logger.warn(`进会话欢迎语跳过：未找到会话 sessionKey=${sessionKey}`);
      return;
    }

    // 人工接待中不发（机器人在人工服务时插话失礼）；state 查询失败按可发处理（best-effort）
    try {
      const stateRes = await this.kfApiService.getKfServiceState(openKfId, externalUserId);
      if (stateRes.service_state === 3) {
        this.logger.log(`人工接待中，跳过欢迎语: to=${externalUserId}`);
        return;
      }
    } catch (err: any) {
      this.logger.warn(`查询接待状态失败（按可发处理）: ${err.message}`);
    }

    // session 口径幂等闸门：本轮会话（resetAt 之后）已发过欢迎语则跳过；
    // 默认 every 口径（每次进入都发）不做此检查
    if (this.settings.get('KF_ENTER_WELCOME_MODE') === 'session') {
      const sent = await this.prisma.conversationMessage.findFirst({
        where: {
          sessionId: session.id,
          origin: 'SERVICER',
          internalNote: 'enter_session_welcome',
          sendTime: { gt: session.resetAt ?? new Date(0) },
        },
        select: { id: true },
      });
      if (sent) return;
    }

    const text =
      this.settings.get('KF_ENTER_WELCOME_TEXT') || WechatKfService.DEFAULT_ENTER_WELCOME;
    await this.kfApiService.sendText(openKfId, externalUserId, text);
    // 哨兵落库：幂等依据 + 自然进入后续 LLM 历史（能力介绍有益后续对话）；不改会话状态
    await this.prisma.conversationMessage.create({
      data: {
        sessionId: session.id,
        role: 'assistant',
        type: 'TEXT',
        origin: 'SERVICER',
        content: text,
        openKfId,
        externalUserId,
        sendTime: new Date(),
        internalNote: 'enter_session_welcome',
      },
    });
    this.logger.log(`进会话欢迎语已发送: to=${externalUserId}`);
  }

  // ─── 人工无响应回收（service_state=3 → AI 接管）──────────────

  /**
   * 转人工后顾问超时未响应，顾客再发消息时自动切回 AI 接待。
   * 背景：顾客关闭聊天窗口不会结束企微会话（service_state 停在 3 直到接待人手动结束或 API 结束），
   * 「顾问过了一阵没理、顾客想继续咨询」必须由商家侧回收。
   *
   * 空闲锚点 = 最近一条人工回复（servicerUserId 非空）？否：最近一条 SERVICER 消息
   * （转人工话术是转接后最后一条 SERVICER 消息，其时间 ≈ 转人工时刻——接待人从未响应时兜底用）。
   *
   * 切回路径：trans(1) 直转智能助手（官方流程图未承诺 3→1，被拒则）→ trans(4) 结束会话
   * （状态 4 明确允许 API 变更；结束后顾客下一条消息 service_state 回 0，现有逻辑自动 trans(1)）。
   * send_msg 仅受 48h 窗口约束、与 service_state 解耦，回收后提示语与本次 AI 回复均可送达。
   *
   * @returns true = 已回收（调用方继续 AI 回复流程）；false = 保持人工接待（跳过自动回复）
   */
  private async reclaimIfHumanIdle(
    openKfId: string,
    externalUserId: string,
    sessionKey: string,
  ): Promise<boolean> {
    const thresholdMinutes = Number(this.settings.get('KF_HUMAN_IDLE_RECLAIM_MINUTES') ?? '10');
    if (!Number.isFinite(thresholdMinutes) || thresholdMinutes <= 0) return false; // 0/false = 关闭

    const session = await this.prisma.conversationSession.findUnique({
      where: { sessionKey },
      select: { id: true, contactId: true, resetAt: true },
    });
    if (!session) return false;
    const since = session.resetAt ?? new Date(0);

    const lastHuman = await this.prisma.conversationMessage.findFirst({
      where: { sessionId: session.id, servicerUserId: { not: null }, sendTime: { gt: since } },
      orderBy: { sendTime: 'desc' },
      select: { sendTime: true },
    });
    const anchor =
      lastHuman ??
      (await this.prisma.conversationMessage.findFirst({
        where: { sessionId: session.id, origin: 'SERVICER', sendTime: { gt: since } },
        orderBy: { sendTime: 'desc' },
        select: { sendTime: true },
      }));
    if (!anchor) return false; // 本地无任何 SERVICER 消息（状态与台账不同步），保守不回收

    const idleMs = Date.now() - anchor.sendTime.getTime();
    if (idleMs < thresholdMinutes * 60_000) return false; // 人工仍在服务窗口内

    // 先试直转智能助手；被拒则结束会话兜底（见方法注释）
    try {
      await this.kfApiService.transKfServiceState(openKfId, externalUserId, 1);
    } catch {
      try {
        await this.kfApiService.transKfServiceState(openKfId, externalUserId, 4);
      } catch (err: any) {
        this.logger.warn(
          `人工回收失败（保持人工接待）: externalUserId=${externalUserId}, ${err.message}`,
        );
        return false;
      }
    }

    // 提示语（失败不阻断回收本身——会话已切回，AI 回复即将送达）
    const reply =
      this.settings.get('KF_RECLAIM_REPLY') ??
      '您的专属顾问暂时不在线，我先继续为您服务～如需人工随时告诉我';
    await this.kfApiService
      .sendText(openKfId, externalUserId, reply)
      .catch((err: any) => this.logger.warn(`回收提示语发送失败（不阻断）: ${err.message}`));

    // 本地状态重置：ESCALATED 是吸收态（VALID_TRANSITIONS 不允许转出），必须先重置为新会话语义
    await this.prisma.conversationSession.update({
      where: { id: session.id },
      data: { state: 'GREETING', servicerUserId: null },
    });
    await this.prisma.contact
      .update({ where: { id: session.contactId }, data: { status: 'ACTIVE' } })
      .catch(() => undefined);

    // 回收动作落库（审计 + 自然进入后续 LLM 历史）
    await this.prisma.conversationMessage
      .create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          type: 'TEXT',
          origin: 'SERVICER',
          content: reply,
          openKfId,
          externalUserId,
          sendTime: new Date(),
          internalNote: `human_idle_reclaim: idleMinutes=${Math.floor(idleMs / 60_000)}`,
        },
      })
      .catch(() => undefined);

    this.logger.log(
      `人工无响应超时，已切回 AI 接待: externalUserId=${externalUserId}, idleMinutes=${Math.floor(idleMs / 60_000)}`,
    );
    return true;
  }

  /**
   * F2 引导加企微：推送员工的「联系我」二维码图片（单会话一次，幂等）
   * 触发：AI 意图判断（要求人工 / 解决不了，escalateToHuman）或单会话轮次超阈值兜底
   * 客户长按识别二维码 → 添加企微成员（state 归因到该成员）
   *
   * 注：微信客服 send_msg 不支持 business_card 类型（40008），
   * 故采用 PRD F2 方案 B——活码二维码图片消息
   */
  private async maybeSendContactCard(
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
      const { qrUrl, state } = await this.contactWayService.resolveForMember(cardUserid, {
        statePrefix: 'kf_',
        remark: '客服名片引导（自动创建）',
      });

      // 2. 下载二维码 → 企微临时素材
      const qrRes = await fetch(qrUrl);
      if (!qrRes.ok) throw new Error(`二维码下载失败: HTTP ${qrRes.status}`);
      const buffer = Buffer.from(await qrRes.arrayBuffer());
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

  // ─── 工具方法 ───────────────────────────────────────────────

  /**
   * 转人工收敛：智能选顾问并转接 → 发文本 → 幂等二维码引导 → 持久化 + 会话/联系人置 ESCALATED
   * → 异步交接接力（摘要 → ESCALATION 任务 → 应用消息通知）。
   * 触发方：前置意图路由（AFTERSALE/UNKNOWN）或生成层 escalateToHuman。
   */
  private async escalateAndReply(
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
  ): Promise<void> {
    // 智能选顾问 + 转接（失败降级待接入池，不阻断回复发送）
    const { target, transOk, transState } = await this.escalationRouter.transferToHuman(
      openKfId,
      externalUserId,
      session.contactId,
      opts.routeIntent,
    );
    await this.kfApiService.sendText(openKfId, externalUserId, opts.reply);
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
        internalNote: `升级转接: reason=${target.reason}, servicer=${target.servicerUserid ?? 'pool'}, transOk=${transOk}`,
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

  /** 无关话题：固定话术短路；会话状态/意向/轮次一律不动（闲聊不代表意向变化） */
  private async replyOffTopic(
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
   * 购买意向：先发固定引导语、后发小程序产品卡（商品详情页）。
   * 卡片发送失败仅记日志——引导语已送达，微信 send 故障时再调 LLM 兜底同样发不出。
   */
  private async replyWithProductCard(
    openKfId: string,
    externalUserId: string,
    session: { id: string },
    route: KfIntentResult,
  ): Promise<void> {
    const product = route.product!;
    const guide =
      this.settings.get('KF_PRODUCT_CARD_GUIDE') ?? '为您找到了匹配的商品，点击卡片即可查看详情～';
    await this.kfApiService.sendText(openKfId, externalUserId, guide);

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
   * 产品卡防重：单轮会话（resetAt 后）已发过（SERVICER+MINIPROGRAM 消息为本分支独占哨兵）
   * 则落回生成全流程，购买信号交给对话推进（生成层 sendPaymentLink 订单卡）。
   */
  private async hasSentProductCard(session: {
    id: string;
    resetAt: Date | null;
  }): Promise<boolean> {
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

  private extractContent(msg: KfSyncMsg): string {
    const type = msg.msgtype;
    const body = msg[type];

    if (!body) return '';

    switch (type) {
      case 'text':
        return body.content || '';
      case 'image':
      case 'voice':
      case 'video':
      case 'file':
        return JSON.stringify({ media_id: body.media_id });
      case 'location':
        return JSON.stringify({
          latitude: body.latitude,
          longitude: body.longitude,
          name: body.name,
          address: body.address,
        });
      case 'link':
        return JSON.stringify({
          title: body.title,
          desc: body.desc,
          url: body.url,
          pic_url: body.pic_url,
        });
      case 'event':
        return JSON.stringify(body);
      default:
        return JSON.stringify(body);
    }
  }

  /**
   * 逼单转化：为推荐商品创建 PENDING 订单并发送小程序卡片。
   * 顾客点卡片进小程序订单确认页完成 JSAPI 支付；
   * 建单或发卡失败时降级发文本兜底话术。
   */
  private async sendOrderCard(
    openKfId: string,
    externalUserId: string,
    sessionId: string,
    recommendedProductId?: string,
  ): Promise<void> {
    try {
      if (!recommendedProductId) {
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
        productId: recommendedProductId,
        sessionId,
      });

      // 2. 发小程序卡片（封面 media_id 缓存 2.5 天，media_id 本身 3 天有效）
      const appid = this.settings.get('MINIAPP_APPID') ?? '';
      if (!appid) throw new Error('缺少 MINIAPP_APPID 配置');

      const thumbMediaId = await this.resolveCardThumbMediaId();
      await this.kfApiService.sendMiniProgram(openKfId, externalUserId, {
        appid,
        title: `「${order.product.name}」点击完成购买`,
        thumbMediaId,
        pagePath: `pages/order/confirm/index?orderNo=${order.orderNo}`,
      });

      this.logger.log(
        `订单卡片已发送: orderNo=${order.orderNo}, productId=${recommendedProductId}, to=${externalUserId}`,
      );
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

  /** 小程序卡片默认封面 media_id（media/upload 通用接口，内部自动降级自建应用 token） */
  private async resolveCardThumbMediaId(): Promise<string> {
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

  async generateJssdkSignature(url: string): Promise<{
    appId: string;
    timestamp: number;
    nonceStr: string;
    signature: string;
  }> {
    const crypto = await import('crypto');
    const appId = this.settings.get('WX_WORK_CORP_ID') ?? '';

    const accessToken = await this.kfApiService.getAccessToken();

    const ticketUrl = `https://qyapi.weixin.qq.com/cgi-bin/get_jsapi_ticket?access_token=${accessToken}`;
    const ticketRes = await fetch(ticketUrl);
    const ticketData = await ticketRes.json();

    if (ticketData.errcode !== 0) {
      throw new Error(`获取 jsapi_ticket 失败: ${ticketData.errmsg}`);
    }

    const nonceStr = crypto.randomBytes(16).toString('hex');
    const timestamp = Math.floor(Date.now() / 1000);

    const signStr = `jsapi_ticket=${ticketData.ticket}&noncestr=${nonceStr}&timestamp=${timestamp}&url=${url}`;
    const signature = crypto.createHash('sha1').update(signStr).digest('hex');

    return { appId, timestamp, nonceStr, signature };
  }
}
