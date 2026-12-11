import { Injectable, Logger, OnModuleDestroy, Optional, Inject } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { KfRouteIntent } from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../shared/services/redis.service';
import { SettingsService } from '../../settings/settings.service';
import { EventService } from '../../event/services/event.service';
import { OneidMergeService } from '../../wecom/services/oneid-merge.service';
import { WechatKfApiService } from './kf-api.service';
import { SalesLlmService } from './sales-llm.service';
import { KfIntentService, KfIntentResult } from './kf-intent.service';
import { KnowledgeService } from '../../knowledge/services/knowledge.service';
import { KfAgentService } from './kf-agent.service';
import { KfQueryFixService } from './kf-query-fix.service';
import { KfReplyActionsService } from './kf-reply-actions.service';
import { KfComplianceService } from './kf-compliance.service';
import { KF_PACKAGE_ORDER_TOOL } from './kf-order.tools';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { UserServiceProfileService } from '../../service-desk/services/user-service-profile.service';
import { CONVERSATION_ENGINE } from '../../conversation/conversation.tokens';
import { ConversationEngine } from '../../conversation/services/conversation-engine.service';
import { createKfConversationEngine } from './kf-conversation.factory';
import { describeKfMessage } from './kf-media-describe';
import { KfMediaUnderstandService, KfMediaSettledNotice } from './kf-media-understand.service';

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

/** 参与防抖回执的媒体消息类型（P0 多媒体回执，docs/dev/kf-media-handling-plan.md §4） */
const MEDIA_MSGTYPES = new Set(['image', 'voice', 'video', 'file']);
/** 回执话术的多类型拼接顺序（连发多类媒体时单条回执的行序） */
const MEDIA_ACK_ORDER = ['VOICE', 'IMAGE', 'VIDEO', 'FILE'] as const;
type MediaAckType = (typeof MEDIA_ACK_ORDER)[number];
/** 分类型回执话术：平台参数键 + 内置默认（两层真实性措辞——理解层开关前后都成立，§7） */
const MEDIA_ACK_TEXTS: Record<MediaAckType, { key: string; fallback: string }> = {
  VOICE: {
    key: 'KF_MEDIA_ACK_TEXT_VOICE',
    fallback: '收到您的语音啦～如果方便，也可以直接打字描述，我都能看到哦',
  },
  IMAGE: {
    key: 'KF_MEDIA_ACK_TEXT_IMAGE',
    fallback: '收到您的图片啦～方便的话请补充一句想咨询的内容（如商品名/订单号），我能更快帮您处理',
  },
  VIDEO: {
    key: 'KF_MEDIA_ACK_TEXT_VIDEO',
    fallback: '收到您的视频啦～请用文字补充一下您想咨询的问题，我来帮您处理',
  },
  FILE: {
    key: 'KF_MEDIA_ACK_TEXT_FILE',
    fallback: '收到您的文件啦～请说明一下您的问题，我来帮您查看',
  },
};
/** 回执防刷屏去重窗：距上次媒体回执不足该时长时静默（顾客连发截图场景） */
const MEDIA_ACK_DEDUP_MS = 90_000;

@Injectable()
export class WechatKfService implements OnModuleDestroy {
  private readonly logger = new Logger(WechatKfService.name);
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  /** 会话引擎（S2 抽取）：spec 直构（12 参）时走默认装配，与模块 DI 共用同一工厂防双路径漂移 */
  private engineRef: ConversationEngine;

  constructor(
    private readonly kfApiService: WechatKfApiService,
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly salesLlmService: SalesLlmService,
    private readonly knowledge: KnowledgeService,
    private readonly kfIntentService: KfIntentService,
    private readonly kfAgentService: KfAgentService,
    private readonly customerProfileService: CustomerProfileService,
    private readonly contactMemory: ContactMemoryService,
    private readonly userServiceProfile: UserServiceProfileService,
    private readonly replyActions: KfReplyActionsService,
    private readonly kfQueryFixService: KfQueryFixService,
    private readonly compliance: KfComplianceService,
    private readonly eventService: EventService,
    private readonly oneidMerge: OneidMergeService,
    /** 媒体理解层（P1）：@Optional 保 spec 直构路径（既有测试零改动）可空——可空时退化 P0 行为 */
    @Optional()
    private readonly mediaUnderstand?: KfMediaUnderstandService,
    @Optional() @Inject(CONVERSATION_ENGINE) private readonly engine?: ConversationEngine,
  ) {
    this.engineRef =
      engine ??
      createKfConversationEngine({
        agent: kfAgentService,
        kernel: salesLlmService,
        knowledge,
        compliance,
      });
  }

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
          // 事件类型可观测：仅事件批次历来静默（不入库），排查 enter_session 是否下发必须能看到类型
          const eventTypes = result.msg_list
            .filter((m: KfSyncMsg) => m.msgtype === 'event')
            .map((m: KfSyncMsg) => m.event?.event_type || 'unknown');
          if (eventTypes.length > 0) {
            this.logger.log(`本批事件: ${eventTypes.join(',')}`);
          }
          // 媒体理解总闸（P1）：开启时本批媒体行落库即置 PENDING（关闭期落 null 永不进管线，开关后开只覆盖新消息）
          const understandEnabled =
            KfMediaUnderstandService.isUnderstandEnabled(this.settings) && !!this.mediaUnderstand;
          const newMsgs = await this.batchPersistMessages(
            result.msg_list,
            openKfId,
            result.next_cursor,
            understandEnabled,
          );

          // 媒体理解管线（fire-and-forget 直调，禁事件订阅——EventReplay 2 分钟重播必双投递，陷阱 3）。
          // 终态写回后补触发防抖（onSettled → enqueueForAutoReply → executeAutoReply 三态判定 ③），
          // Redis 降级路径 isMedia 不触发（陷阱 4 同款保护）
          if (understandEnabled && this.mediaUnderstand) {
            const mediaItems = newMsgs
              .filter(
                (m) =>
                  m.origin === 3 &&
                  m.external_userid &&
                  MEDIA_MSGTYPES.has(m.msgtype) &&
                  m[m.msgtype]?.media_id,
              )
              .map((m) => ({
                kfMsgId: m.msgid,
                type: MSGTYPE_MAP[m.msgtype] as 'IMAGE' | 'VOICE' | 'VIDEO' | 'FILE',
                mediaId: m[m.msgtype].media_id as string,
                openKfId,
                externalUserId: m.external_userid as string,
                fileName: m.file?.file_name as string | undefined,
              }));
            if (mediaItems.length > 0) {
              void this.mediaUnderstand
                .processNewMessages(mediaItems, (notice) => this.notifyMediaSettled(notice))
                .catch((err: Error) =>
                  this.logger.warn(`媒体理解管线失败（不阻断同步）: ${err.message}`),
                );
            }
          }

          // 统一事件流打点（vision §4.3，best-effort 不阻断同步）：
          // sync 是 KF 消息的唯一入口漏斗，dedupeKey=kf msgid 防游标重放；仅 origin 3/5，事件消息不入流
          void this.emitKfMessageEvents(newMsgs).catch((err: Error) =>
            this.logger.warn(`事件流打点失败（不阻断同步）: ${err?.message}`),
          );

          // OneID 批量归并（fire-and-forget，best-effort）：本批出现过的访客 unionId 缺失则拉
          // batchget 补齐归并（AI 自动接待主场景，无销售开侧边栏也能归并）；
          // 服务内自带三重限流（只查 unionId IS NULL + 进程内 24h 冷却 + 单批 50）
          const batchExternalIds = [
            ...new Set(result.msg_list.map((m: KfSyncMsg) => m.external_userid).filter(Boolean)),
          ] as string[];
          if (batchExternalIds.length > 0) {
            void this.oneidMerge
              .syncKfBatchUnionId(batchExternalIds)
              .catch((err: Error) =>
                this.logger.warn(`OneID 批量归并失败（不阻断同步）: ${err?.message}`),
              );
          }

          // 顾客消息入队防抖自动回复：文本 + 媒体四类型（P0 多媒体回执）。
          // 媒体消息的入队内容仅作触发信号，批次构成由 executeAutoReply 从 DB 圈定（防 sentinel 误判）；
          // KF_MEDIA_REPLY_ENABLED=false 时媒体不入队，行为与开关前一致
          const mediaReplyEnabled = this.settings.get('KF_MEDIA_REPLY_ENABLED') !== 'false';
          const customerMsgs = newMsgs.filter(
            (m) =>
              m.origin === 3 &&
              m.external_userid &&
              (m.msgtype === 'text' || (mediaReplyEnabled && MEDIA_MSGTYPES.has(m.msgtype))),
          );
          for (const msg of customerMsgs) {
            const sessionKey = `${openKfId}:${msg.external_userid}`;
            const isMedia = msg.msgtype !== 'text';
            const content = isMedia
              ? `[media:${msg.msgtype}:${msg.msgid}]`
              : msg.text?.content || '';
            await this.enqueueForAutoReply(sessionKey, openKfId, msg.external_userid!, content, {
              isMedia,
            });
          }

          // 会话转接台账：session_status_change 事件校准当前接待人（best-effort，不阻断同步）
          await this.syncServicerLedger(openKfId, newMsgs);

          // 进会话欢迎语：enter_session 事件补发能力介绍（best-effort，不阻断同步）。
          // 必须扫原始批：enter_session 常单独成批（顾客打开窗口不说话），batchPersistMessages
          // 对仅事件批次返回 []，扫 newMsgs 会漏掉全部事件
          await this.syncWelcomeOnEnterSession(openKfId, result.msg_list);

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
    // session_status_change → 企微接待状态映射（未知 change_type 不动，best-effort）
    const STATE_BY_CHANGE_TYPE: Record<string, number> = {
      servicer_accept: 3,
      finish: 4,
    };
    for (const msg of newMsgs) {
      if (msg.msgtype !== 'event' || msg.event?.event_type !== 'session_status_change') continue;
      const changeType = msg.event.change_type as string | undefined;
      const kfServiceState = changeType ? STATE_BY_CHANGE_TYPE[changeType] : undefined;
      if (!kfServiceState && !msg.event.new_servicer_userid) continue;
      const servicer = msg.event.new_servicer_userid as string | undefined;
      if (!servicer && !kfServiceState) continue;
      try {
        await this.prisma.conversationSession.updateMany({
          where: { sessionKey: `${openKfId}:${msg.external_userid}` },
          data: {
            ...(servicer ? { servicerUserId: servicer } : {}),
            ...(kfServiceState ? { kfServiceState } : {}),
          },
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
   * understandEnabled：媒体理解总闸开时媒体行落库即置 mediaStatus='PENDING'（进 L2/L3 管线）
   */
  private async batchPersistMessages(
    msgList: KfSyncMsg[],
    openKfId: string,
    nextCursor: string,
    understandEnabled = false,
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
                  ? {
                      state: 'GREETING',
                      intentLevel: 'UNKNOWN',
                      turnCount: 0,
                      resetAt: new Date(),
                      sessionRound: { increment: 1 }, // 新一轮进线生命周期（admin 会话管理区分多次进线）
                    }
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
            mediaStatus: KfMediaUnderstandService.pendingStatusFor(m.type, understandEnabled),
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

  /**
   * 统一事件流打点：把本批真正新落库的 KF 消息双写为 conversation.message_received/sent。
   * 双写以会话行（含 contactId 冗余身份键）为准；event 类消息（enter_session 等）暂不入流。
   * 注：AI 回复本地先行持久化（无 kfMsgId），事件以 sync 回捞的企微侧副本为准，避免双计。
   */
  private async emitKfMessageEvents(newMsgs: KfSyncMsg[]): Promise<void> {
    const candidates = newMsgs.filter(
      (m) => m.msgtype !== 'event' && m.external_userid && (m.origin === 3 || m.origin === 5),
    );
    if (candidates.length === 0) return;
    const persisted = await this.prisma.conversationMessage.findMany({
      where: { kfMsgId: { in: candidates.map((m) => m.msgid) } },
      select: {
        id: true,
        kfMsgId: true,
        sessionId: true,
        externalUserId: true,
        origin: true,
        type: true,
        content: true,
        sendTime: true,
        session: { select: { contactId: true } },
      },
    });
    for (const msg of persisted) {
      await this.eventService.emit({
        type:
          msg.origin === 'CUSTOMER' ? 'conversation.message_received' : 'conversation.message_sent',
        contactId: msg.session?.contactId ?? undefined,
        externalUserId: msg.externalUserId ?? undefined,
        sessionId: msg.sessionId,
        dedupeKey: msg.kfMsgId ? `kf:${msg.kfMsgId}` : undefined,
        occurredAt: msg.sendTime ?? undefined,
        payload: {
          messageId: msg.id,
          sessionId: msg.sessionId,
          msgType: msg.type,
          origin: msg.origin,
          textPreview: describeKfMessage({ type: msg.type, content: msg.content ?? '' }).slice(
            0,
            120,
          ),
        },
      });
    }
  }

  // ─── Redis 防抖自动回复 ────────────────────────────────────

  /**
   * 媒体理解终态补触发（P1 §4.2 ③）：理解完成后复用防抖入队 → executeAutoReply
   * 重新走三态批次判定 → 全 UNDERSTOOD 跑 AI（内容化回复）/ 全失败系发 FALLBACK 引导。
   * isMedia 标记使 Redis 降级路径不触发（降级对陈旧历史生成幻觉比沉默更糟，陷阱 4）。
   */
  private notifyMediaSettled(notice: KfMediaSettledNotice): void {
    void this.enqueueForAutoReply(
      `${notice.openKfId}:${notice.externalUserId}`,
      notice.openKfId,
      notice.externalUserId,
      `[media:settled:${notice.kfMsgId}]`,
      { isMedia: true },
    ).catch(() => undefined);
  }

  private async enqueueForAutoReply(
    sessionKey: string,
    openKfId: string,
    externalUserId: string,
    content: string,
    opts: { isMedia?: boolean } = {},
  ): Promise<void> {
    const redisClient = this.redisService.getClient();
    if (!redisClient) {
      // Redis 不可用时降级为立即回复；媒体消息不降级直闯 AI 链——纯媒体批对 LLM 无新语境，
      // 立即回复只会对陈旧历史生成幻觉（比静默更糟），保持静默等下条文本消息
      if (opts.isMedia) {
        this.logger.warn('Redis 不可用，媒体消息跳过自动回复');
        return;
      }
      this.logger.warn('Redis 不可用，立即发送自动回复');
      await this.executeAutoReply(openKfId, externalUserId);
      return;
    }

    try {
      await redisClient.rpush(`kf:debounce:${sessionKey}`, content);
    } catch {
      this.logger.warn('Redis RPUSH 失败，降级为立即回复');
      if (opts.isMedia) {
        this.logger.warn('Redis RPUSH 失败，媒体消息跳过自动回复');
        return;
      }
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
      // best-effort 回写企微接待状态（管理端会话列表对齐展示，失败不影响接待）
      this.prisma.conversationSession
        .updateMany({ where: { sessionKey }, data: { kfServiceState: serviceState } })
        .catch(() => undefined);

      if (serviceState === 3) {
        // 人工接待中：顾问超时未响应则自动切回 AI（回收成功继续走下方 AI 流程），否则不打扰人工
        const reclaimed = await this.reclaimIfHumanIdle(openKfId, externalUserId, sessionKey);
        if (!reclaimed) {
          this.logger.log(`会话已人工接待，跳过自动回复: externalUserId=${externalUserId}`);
          return;
        }
        // 回收=接单+结束会话（→4）：本条消息的普通 send_msg 必被拒（95018，2026-10-16 实测），
        // 顾客已收到回收提示语（接单 msg_code 事件消息），AI 回复从下一条消息的新会话开始
        return;
      }

      if (serviceState === 2) {
        // 待接入池排队中：send_msg 在此状态会被微信拒（session status invalid）。
        // 排队超时无人接待 → 回收回 AI（否则无人接单时会话永久滞留排队，顾客后续消息全被静默忽略）
        const reclaimed = await this.reclaimIfHumanIdle(openKfId, externalUserId, sessionKey);
        if (!reclaimed) {
          this.logger.log(
            `待接入池排队中（未达回收阈值），跳过自动回复: externalUserId=${externalUserId}`,
          );
          return;
        }
        // 同上：回收以结束会话（→4）落地，本条消息无法再 send，收敛等下一条消息
        return;
      }

      if (serviceState === 0) {
        // 转智能助手失败不阻断回复（send_msg 独立于会话状态）
        try {
          await this.kfApiService.transKfServiceState(openKfId, externalUserId, 1);
          // 转接成功即回写 AI 接待状态，不等下一轮消息校准（管理端列表即时对齐）
          this.prisma.conversationSession
            .updateMany({ where: { sessionKey }, data: { kfServiceState: 1 } })
            .catch(() => undefined);
          this.logger.log(`会话已转为智能助手: externalUserId=${externalUserId}`);
        } catch (err: any) {
          this.logger.warn(`转智能助手失败（不阻断回复）: ${err.message}`);
        }
      }

      // 2. 加载会话上下文（连带客户画像段落 + 结构化记忆，注入 LLM 长期记忆）
      const session = await this.prisma.conversationSession.findUnique({
        where: { sessionKey },
        include: {
          contact: {
            select: {
              profileSummary: true,
              userId: true, // 自声明偏好桥接键（buildMemorySection 降级链）
              memories: {
                where: { status: { in: ['ACTIVE', 'NEEDS_REVIEW'] } },
                orderBy: { updatedAt: 'desc' },
              },
            },
          },
        },
      });
      if (!session) {
        this.logger.warn(`自动回复跳过: 未找到会话 sessionKey=${sessionKey}`);
        return;
      }

      // 2.4 多媒体回执三态判定（P0，docs/dev/kf-media-handling-plan.md §4.2）：
      // 混合批（含文本）→ 继续下方 AI 流程（媒体行占位注入历史）；纯媒体批 → 分类型回执后收敛
      // （不跑 AI——此刻媒体对 LLM 不可见，跑只会对陈旧历史答非所问）。位置在状态闸门之后：
      // state 2/3 未回收已 return（无回执，人工/排队不打扰），state 0 已 trans(1)，结构上杜绝 95018
      if (this.settings.get('KF_MEDIA_REPLY_ENABLED') !== 'false') {
        const acked = await this.decideMediaAck(session, openKfId, externalUserId);
        if (acked) return;
      }

      const maxHistory = Number(this.settings.get('LLM_MAX_HISTORY_MESSAGES') ?? '20');
      // desc+take 取最新 N 条，再反转为时间正序（asc+take 会拿到最老的历史——老会话里是过期测试数据）
      // sendTime 透传给 LLM（消息加时间前缀）：无时间时 LLM 会把数小时前未回复的消息当最近话题接
      // 媒体行放宽注入（describeKfMessage 占位/转写映射）：混合批下 AI 至少承认收到媒体并引导补充，
      // 不再对「看看这张图」盲答；媒体行占 20 条窗口名额（设计 §6 已拍板），转写文本 cap 400 字
      const recentMessages = (
        await this.prisma.conversationMessage.findMany({
          where: {
            sessionId: session.id,
            role: { in: ['user', 'assistant'] },
            type: { in: ['TEXT', 'IMAGE', 'VOICE', 'VIDEO', 'FILE'] },
          },
          orderBy: { sendTime: 'desc' },
          take: maxHistory,
          select: { role: true, content: true, sendTime: true, type: true, mediaText: true },
        })
      )
        .reverse()
        .map((m) => ({
          role: m.role,
          content: describeKfMessage(m),
          sendTime: m.sendTime,
        }));

      // 用量埋点：一次消息处理 = 一个 traceId（intent→工具循环→降级链共享，llm-observability-plan）
      const trace = { traceId: randomUUID(), refType: 'session', refId: session.id };

      // 2.6 前置意图路由（KF_INTENT_ROUTING_ENABLED=false 时跳过分类，回退单次生成全流程）
      let route: KfIntentResult = { intent: 'CONSULT', confidence: 0 };
      if (this.settings.get('KF_INTENT_ROUTING_ENABLED') !== 'false') {
        route = await this.kfIntentService.classify(
          recentMessages as { role: 'user' | 'assistant'; content: string }[],
          trace,
        );
        this.logger.log(
          `意图路由: intent=${route.intent}, confidence=${route.confidence}, to=${externalUserId}`,
        );
      }

      // 2.7 检索查询改写（原管线 queryFix 步骤的硬编码移植，2026-11-19 管线退役）：
      // KF_QUERY_FIX_ENABLED=true 时，把客户最新消息按多轮上下文改写成独立检索 query
      // （消解指代/去寒暄）。仅 CONSULT/SALES 生成路径生效（OFF_TOPIC/AFTERSALE/UNKNOWN
      // 在引擎内短路/升级，改写是浪费）；任何失败降级原文（kf-query-fix 内建），不阻断接待
      let retrievalQueryOverride: string | undefined;
      if (
        this.settings.get('KF_QUERY_FIX_ENABLED') === 'true' &&
        (route.intent === 'CONSULT' || route.intent === 'SALES')
      ) {
        const current = [...recentMessages].reverse().find((m) => m.role === 'user');
        if (current?.content.trim()) {
          const fixed = await this.kfQueryFixService.fixQuery(
            recentMessages as { role: 'user' | 'assistant'; content: string }[],
            current.content,
            { historyWindow: 6, timeoutMs: 8_000, trace },
          );
          if (fixed !== current.content) retrievalQueryOverride = fixed;
        }
      }

      // 2.8 SALES 短路辅助事实：仅命中商品时预查本会话已发过产品卡（与抽取前调用条件一致）
      const salesCardAlreadySent =
        route.intent === 'SALES' && route.product
          ? await this.replyActions.hasSentProductCard(session)
          : undefined;

      // 2.9 工具身份：仅工具开启时惰性解析（loadKfIdentity 内部自兜底，不抛错）
      const toolsEnabled = this.settings.get('KF_TOOLS_ENABLED') !== 'false';
      const identity = toolsEnabled
        ? {
            channel: 'WECHAT_KF' as const,
            ...(await this.loadKfIdentity(session.contactId, externalUserId)),
            openKfId,
            sessionId: session.id,
          }
        : undefined;

      // 3-4. 会话引擎：知识检索 → 工具循环/单次生成（三级降级链）→ 状态机校验 → 合规判定
      // （通道无关内核，零对外 I/O；发送/落库/回写仍在下方通道动作层）
      // C2-1 接续：消费「回收提示语未送达」标记，注入本轮生成（读后即删；TTL 1h 兜底）
      const reclaimNotice = await this.redisService
        .get<string>(`kf:reclaim:notice:${sessionKey}`)
        .catch(() => null);
      if (reclaimNotice) {
        await this.redisService.del(`kf:reclaim:notice:${sessionKey}`).catch(() => undefined);
      }
      // 记忆卡合并取数：企微侧 ContactMemory + 自声明偏好（经 contact.userId 桥接）；
      // 用户关闭 AI 个性化时源头返回 undefined（红线 3 简化版）
      const memorySection = await this.userServiceProfile.buildMemorySection(
        session.contact?.userId ?? null,
        {
          contactMemories: session.contact?.memories ?? [],
        },
      );
      const turn = await this.engineRef.execute({
        sceneKey: 'kf_reception',
        state: session.state as string,
        intentLevel: session.intentLevel as string,
        turnCount: session.turnCount,
        messages: recentMessages as { role: 'user' | 'assistant'; content: string }[],
        route,
        salesCardAlreadySent,
        profileSummary: session.contact?.profileSummary ?? undefined,
        retrievalQueryOverride,
        memorySection: memorySection || undefined,
        extraContext: reclaimNotice
          ? `## 接续说明（系统提示）\n顾客刚经历人工接待超时未响应、已自动收回由你接待：回复开头先自然致歉并告知「专属顾问暂时不在线，我先继续为您服务」，再回应顾客本次消息（参考话术：${reclaimNotice}）`
          : undefined,
        toolsEnabled,
        identity,
        trace,
      });

      // 意图路由短路：话术/发送归通道动作层（与抽取前 switch 语义逐字节一致）
      if (turn.kind === 'off_topic') {
        await this.replyActions.replyOffTopic(openKfId, externalUserId, session, route);
        return;
      }
      if (turn.kind === 'product_card') {
        await this.replyActions.replyWithProductCard(
          openKfId,
          externalUserId,
          session,
          route,
          recentMessages as { role: 'user' | 'assistant'; content: string }[],
        );
        return;
      }
      if (turn.kind === 'escalate') {
        await this.replyActions.escalateAndReply(openKfId, externalUserId, session, {
          reply:
            this.settings.get('KF_ESCALATE_REPLY') ??
            '您的需求需要人工为您处理，已为您转接专属顾问，请稍候～',
          reason: turn.escalationReason ?? `意图识别: ${route.intent}`,
          routeIntent: route.intent,
          confidence: turn.confidence,
          recentMessages,
          intentLevel: session.intentLevel as string,
        });
        return;
      }

      // 5. 发送回复
      if (turn.escalateToHuman) {
        await this.replyActions.escalateAndReply(openKfId, externalUserId, session, {
          reply: turn.reply,
          reason: turn.escalationReason ?? 'LLM 判断转人工',
          routeIntent: 'CONSULT',
          confidence: turn.confidence,
          aiIntentLevel: turn.intentLevel,
          recentMessages,
          intentLevel: session.intentLevel as string,
        });
        // 转人工后直接收敛：escalate 与 sendPaymentLink prompt 语义互斥，LLM 同真属噪声，不再逼单
        return;
      }
      if (turn.complianceBlocked) {
        await this.replyActions.escalateAndReply(openKfId, externalUserId, session, {
          reply: turn.reply, // 引擎已替换为合规兜底话术
          reason: turn.escalationReason ?? '合规拦截',
          routeIntent: 'CONSULT',
          confidence: turn.confidence,
          aiIntentLevel: turn.intentLevel,
          recentMessages,
          intentLevel: session.intentLevel as string,
          forceTransfer: true, // 合规红线保守：命中拦截永远真转接待，不做知会分流
        });
        return; // 转人工收敛：链接卡/订单卡全跳过（与 escalateToHuman 互斥语义一致）
      }

      // 5. 发送回复：知识参考合入主回复单条下发（不再补发链接卡片，落库 content 与实发一致）
      turn.reply = this.replyActions.appendKnowledgeReferences(
        turn.reply,
        turn.knowledgeHits,
        turn.references,
      );
      await this.kfApiService.sendText(openKfId, externalUserId, turn.reply);
      this.logger.log(
        `AI 回复已发送: to=${externalUserId}, state=${turn.newState}, confidence=${turn.confidence}`,
      );

      // 意图判断未触发时，单会话轮次超阈值兜底引导（防 LLM 漏判，默认 20）
      if (session.turnCount >= Number(this.settings.get('KF_ESCALATE_TURN_THRESHOLD') ?? '20')) {
        await this.replyActions.maybeSendContactCard(openKfId, externalUserId, session);
      }

      // 6. 逼单转化：AI 建单（PENDING）→ 发小程序卡片 → 顾客进小程序支付
      // S3 发卡上移：工具调用过 create_package_order → 按其结果查单发卡；
      // toolTrace 兜底守卫防双卡（toolCalls 缺失的降级形态）
      const packageCall = turn.toolCalls.find((c) => c.name === KF_PACKAGE_ORDER_TOOL);
      if (packageCall) {
        await this.replyActions.sendCardForToolCall(
          openKfId,
          externalUserId,
          session.id,
          packageCall,
        );
      } else if (turn.sendPaymentLink && !turn.toolTrace.includes('create_package_order')) {
        await this.replyActions.sendOrderCard(
          openKfId,
          externalUserId,
          session.id,
          turn.recommendedProductId
            ? [{ slug: turn.recommendedProductId, quantity: 1 }]
            : undefined,
        );
      }

      // 7. 持久化 AI 回复（写入所有 AI 字段；工具循环审计记 internalNote）
      await this.prisma.conversationMessage.create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          type: turn.sendPaymentLink ? 'LINK_CARD' : 'TEXT',
          origin: 'SERVICER',
          content: turn.reply,
          openKfId,
          externalUserId,
          sendTime: new Date(),
          internalNote: turn.toolTrace.length ? `tools=${turn.toolTrace.join(',')}` : null,
          routeIntent: route.intent,
          aiIntentLevel: turn.intentLevel as any,
          aiConfidence: turn.confidence,
          sendPaymentCard: turn.sendPaymentLink,
          recommendedProductId: turn.recommendedProductId || null,
          escalationReason: turn.escalationReason || null,
        },
      });

      // 8. 更新会话状态
      await this.prisma.conversationSession.update({
        where: { id: session.id },
        data: {
          state: turn.newState as any,
          intentLevel: turn.intentLevel as any,
          lastActiveAt: new Date(),
        },
      });

      // 9. 更新联系人状态（转人工的 ESCALATED 已在 escalateAndReply 内收敛）
      if (turn.newState === 'CONVERTED') {
        await this.prisma.contact.update({
          where: { id: session.contactId },
          data: { status: 'CONVERTED', convertedAt: new Date() },
        });
      }
    } catch (error: any) {
      this.logger.error(`自动回复执行失败: to=${externalUserId}`, error);
    }
  }

  /**
   * 多媒体回执三态判定（P0 §4.2 + P1 ③ 终态补齐，docs/dev/kf-media-handling-plan.md）。
   * 批次口径从 DB 圈定 = 最近一条「人工侧或非 media_ack 的 SERVICER 侧行」之后的顾客消息：
   * 锚点谓词复用回收主锚点形状（人工回捞行 origin=SYSTEM 仅带 servicerUserId，须 OR 兜住），
   * 并排除 media_ack 标记行——回执自身不重置批次边界（否则补发判定被 ACK 自锁，陷阱 1）。
   * 返回 true = 该批已收敛（回执/FALLBACK 已发/去重窗内/发送失败），调用方直接 return；
   * 返回 false = 混合批或转写已可见，继续 AI 流程。
   * P1 终态语义：全 UNDERSTOOD → AI（内容化回复）；全 FAILED/EXPIRED/SKIPPED → FALLBACK 引导；
   * 混合终态 → AI（成功带转写失败占位）；存在非终态（PENDING/DOWNLOADING/DOWNLOADED/null——
   * null=总闸关闭期落库）→ 分类型 ACK（P0 逻辑天然退化正确）。
   */
  private async decideMediaAck(
    session: { id: string },
    openKfId: string,
    externalUserId: string,
  ): Promise<boolean> {
    const rows = await this.prisma.conversationMessage.findMany({
      where: { sessionId: session.id },
      orderBy: { sendTime: 'desc' },
      take: 50,
      select: {
        role: true,
        type: true,
        origin: true,
        sendTime: true,
        servicerUserId: true,
        internalNote: true,
        kfMsgId: true,
        mediaStatus: true,
      },
    });

    // 批次 = 锚点（desc 序中首个边界行）之前的所有行
    const anchorIdx = rows.findIndex(
      (r) =>
        r.servicerUserId || (r.origin === 'SERVICER' && !r.internalNote?.startsWith('media_ack')),
    );
    const batchRows = anchorIdx === -1 ? rows : rows.slice(0, anchorIdx);
    const customerBatch = batchRows.filter((r) => r.role === 'user' && r.origin === 'CUSTOMER');
    if (customerBatch.length === 0) return false; // 防御：无新顾客消息按文本路径兜底
    if (customerBatch.some((r) => r.type === 'TEXT')) return false; // 混合批：AI 单次回复即反馈，不回执

    const mediaTypes = MEDIA_ACK_ORDER.filter((t) => customerBatch.some((r) => r.type === t));
    if (mediaTypes.length === 0) return false; // 纯 EVENT/LOCATION 等非反馈类型，不回执

    // ③ 理解终态判定（P1）：全部到理解终态才分流——任何非终态行（含 null/undefined）走 ② ACK
    const FAIL_TERMINAL = new Set(['FAILED', 'EXPIRED', 'SKIPPED']);
    const statuses = customerBatch.map((r) => r.mediaStatus ?? null);
    const allTerminal = statuses.every((s) => s === 'UNDERSTOOD' || FAIL_TERMINAL.has(s ?? ''));
    if (allTerminal) {
      const allUnderstood = statuses.every((s) => s === 'UNDERSTOOD');
      if (!allUnderstood && statuses.every((s) => FAIL_TERMINAL.has(s ?? ''))) {
        // 全失败系：FALLBACK 引导话术（防「ACK 承诺后无限等待」；SETNX per kfMsgId 防重补发）
        return await this.sendMediaFallback(openKfId, externalUserId, session.id, customerBatch);
      }
      // 全 UNDERSTOOD → 转写已可见，跑 AI 内容化回复；混合终态 → AI（成功带转写失败占位）
      return false;
    }

    // ② 分类型 ACK（P0）：去重窗防刷屏（距上次媒体回执/FALLBACK 不足 90s 时静默，连发截图场景）
    const lastAck = rows.find((r) => r.internalNote?.startsWith('media_ack'));
    if (lastAck && Date.now() - lastAck.sendTime.getTime() < MEDIA_ACK_DEDUP_MS) return true;

    const ackText = mediaTypes
      .map((t) => this.settings.get(MEDIA_ACK_TEXTS[t].key) || MEDIA_ACK_TEXTS[t].fallback)
      .join('\n');

    let msgId: string | undefined;
    try {
      const res = await this.kfApiService.sendText(openKfId, externalUserId, ackText);
      msgId = res?.msgid ?? res?.data?.msgid;
    } catch (err: any) {
      // 回执失败：log 收敛，不落库不落回 AI（无标记行 → 去重窗/批次口径不受污染，防「话术未送达先落库」）
      this.logger.warn(`媒体回执发送失败: to=${externalUserId}, ${err?.message}`);
      return true;
    }

    // 发送成功后落库：msgid 写 kfMsgId，sync 回捞副本经唯一索引 skipDuplicates 自然去重；
    // internalNote 标记同时服务去重窗与批次口径排除
    await this.prisma.conversationMessage
      .create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          type: 'TEXT',
          origin: 'SERVICER',
          content: ackText,
          openKfId,
          externalUserId,
          sendTime: new Date(),
          kfMsgId: msgId ?? null,
          internalNote: `media_ack:${mediaTypes.join(',').toLowerCase()}`,
        },
      })
      .catch(() => undefined);
    this.logger.log(
      `媒体回执已发送: to=${externalUserId}, types=${mediaTypes.join(',').toLowerCase()}`,
    );
    return true;
  }

  /**
   * 全失败批（FAILED/EXPIRED/SKIPPED）的 FALLBACK 引导话术（§7 两层真实性：默认文案
   * 在理解开着/关着都真实）。SETNX kf:media:fallback:{kfMsgId} 防重补发（补触发重入幂等）；
   * 发送成功落库 internalNote='media_ack:fallback'——media_ack 前缀同时进批次口径排除与去重窗。
   */
  private async sendMediaFallback(
    openKfId: string,
    externalUserId: string,
    sessionId: string,
    mediaRows: Array<{ kfMsgId: string | null }>,
  ): Promise<boolean> {
    const anchorKfMsgId = mediaRows.find((r) => r.kfMsgId)?.kfMsgId ?? null;
    const got = anchorKfMsgId
      ? await this.redisService.setIfAbsent(
          `kf:media:fallback:${anchorKfMsgId}`,
          1,
          4 * 24 * 3600 * 1000,
        )
      : false;
    if (!got) return true; // 已补发过（或无法防重锚定），保守收敛不重发

    const text =
      this.settings.get('KF_MEDIA_FALLBACK_REPLY') ??
      '这条消息我暂时没能读取，麻烦您打字描述一下，马上为您处理～';
    let msgId: string | undefined;
    try {
      const res = await this.kfApiService.sendText(openKfId, externalUserId, text);
      msgId = res?.msgid ?? res?.data?.msgid;
    } catch (err: any) {
      // 同 ACK 失败语义：不落库、释放防重票（下条顾客消息重新判定可重试）；不落回 AI 防陈旧语境幻觉
      if (anchorKfMsgId) {
        await this.redisService.del(`kf:media:fallback:${anchorKfMsgId}`).catch(() => undefined);
      }
      this.logger.warn(`媒体失败引导话术发送失败: to=${externalUserId}, ${err?.message}`);
      return true;
    }
    await this.prisma.conversationMessage
      .create({
        data: {
          sessionId,
          role: 'assistant',
          type: 'TEXT',
          origin: 'SERVICER',
          content: text,
          openKfId,
          externalUserId,
          sendTime: new Date(),
          kfMsgId: msgId ?? null,
          internalNote: 'media_ack:fallback',
        },
      })
      .catch(() => undefined);
    this.logger.log(`媒体失败引导话术已发送: to=${externalUserId}`);
    return true;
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

  // ─── 进会话欢迎语（enter_session 事件）────────────────────────

  /** 内置默认欢迎语：能力介绍（平台参数 KF_ENTER_WELCOME_TEXT 可覆盖） */
  private static readonly DEFAULT_ENTER_WELCOME =
    '您好，欢迎咨询～我可以帮您：① 查询订单和物流进度；② 查询积分与消费记录；③ 解答产品和使用问题。请问有什么可以帮您？';

  /**
   * 扫描本批原始 sync_msg 消息中的 enter_session 事件并补发欢迎语（best-effort，不阻断 sync 循环）。
   * 优先走官方 send_msg_on_event 通道（事件自带 welcome_code，20 秒有效、不受 48h 交互窗口限制）；
   * 欢迎语落库 internalNote='enter_session_welcome' 作哨兵：
   * session 模式下复用 sendTime > resetAt 幂等（同 maybeSendContactCard 模式）。
   */
  private async syncWelcomeOnEnterSession(openKfId: string, msgList: KfSyncMsg[]): Promise<void> {
    if (this.settings.get('KF_ENTER_WELCOME_ENABLED') === 'false') return;
    const triggered = new Map<string, string | undefined>(); // externalUserId -> welcomeCode（同批去重，取首条）
    for (const msg of msgList) {
      if (msg.msgtype !== 'event' || msg.event?.event_type !== 'enter_session') continue;
      // 事件体可观测：external_userid 缺失时会静默跳过，必须能看到原始 JSON 才能定位
      this.logger.log(`enter_session 事件体: ${JSON.stringify(msg)}`);
      // external_userid/welcome_code 兼容两种形状：文档口径在消息顶层，实测（2026-10-15）嵌在 event 对象内
      const externalUserId = msg.external_userid || msg.event?.external_userid;
      const welcomeCode = msg.welcome_code || msg.event?.welcome_code;
      if (!externalUserId) continue;
      if (!triggered.has(externalUserId)) {
        triggered.set(externalUserId, welcomeCode);
      }
    }
    for (const [externalUserId, welcomeCode] of triggered) {
      try {
        await this.sendEnterWelcome(openKfId, externalUserId, welcomeCode);
      } catch (err: any) {
        this.logger.warn(
          `进会话欢迎语发送失败（不阻断同步）: to=${externalUserId}, ${err.message}`,
        );
      }
    }
  }

  private async sendEnterWelcome(
    openKfId: string,
    externalUserId: string,
    welcomeCode?: string,
  ): Promise<void> {
    const sessionKey = `${openKfId}:${externalUserId}`;
    let session = await this.prisma.conversationSession.findUnique({
      where: { sessionKey },
      select: {
        id: true,
        contactId: true,
        resetAt: true,
        contact: {
          select: { nickname: true, user: { select: { nickname: true } } },
        },
      },
    });
    if (!session) {
      // enter_session 常单独成批且纯事件批不建档（batchPersistMessages 仅对入库消息建
      // contact/session，见其「仅有事件消息，只更新 cursor」分支），首次进入的顾客在此兜底建档——
      // 否则首次欢迎语永远「未找到会话」跳过（2026-11-20 生产反馈「大部分时间收不到」头号根因）
      const contact = await this.prisma.contact.upsert({
        where: { openId: externalUserId },
        create: { openId: externalUserId },
        update: { lastActiveAt: new Date() },
      });
      session = await this.prisma.conversationSession.create({
        data: { contactId: contact.id, openKfId, sessionKey, lastActiveAt: new Date() },
        select: {
          id: true,
          contactId: true,
          resetAt: true,
          contact: {
            select: { nickname: true, user: { select: { nickname: true } } },
          },
        },
      });
    }

    // 排队中（待接入池）不发：欢迎语境与排队冲突，且 SERVICER 落库会刷新超时回收锚点；
    // 人工接待中（state=3）仅真人已响应后不发（机器人在人工服务时插话失礼）——
    // 企微原生分配待响应（本轮无任何真人侧消息）仍发，顾客进入连欢迎语都没有体验极差；
    // state 查询失败按可发处理（best-effort）
    try {
      const stateRes = await this.kfApiService.getKfServiceState(openKfId, externalUserId);
      if (stateRes.service_state === 2) {
        this.logger.log(`待接入池排队中，跳过欢迎语: to=${externalUserId}`);
        return;
      }
      if (stateRes.service_state === 3) {
        const humanReplied = await this.prisma.conversationMessage.findFirst({
          where: {
            sessionId: session.id,
            servicerUserId: { not: null }, // 仅真人侧（企微消息/admin 代发）算人工响应
            sendTime: { gt: session.resetAt ?? new Date(0) },
          },
          select: { id: true },
        });
        if (humanReplied) {
          this.logger.log(`人工对话进行中，跳过欢迎语: to=${externalUserId}`);
          return;
        }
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

    const baseText =
      this.settings.get('KF_ENTER_WELCOME_TEXT') || WechatKfService.DEFAULT_ENTER_WELCOME;
    // 个性化称呼：已注册用户优先小程序昵称，其次企微侧昵称（2026-10-15：无性别字段，不拼先生/女士）。
    // 文案以「您好」开头则原地替换为「{昵称}您好」，否则昵称前置，兼容管理员自定义任意文案
    const displayName = session.contact?.user?.nickname || session.contact?.nickname || '';
    let text = displayName
      ? /^您好/.test(baseText)
        ? baseText.replace(/^您好/, `${displayName}您好`)
        : `${displayName}您好！${baseText}`
      : baseText;
    // 活码引导（触点归一 B3）：开关开 + 解析到活码 + 引导句合规 → 文案后附引导句。
    // image 卡仅普通 send_msg 通道可达（48h 内有客户交互；官方 path/95122：
    // send_msg_on_event 仅支持文本/菜单），且带 welcome_code 的客户 48h 窗口未开、
    // image 必被拒——故仅下方 sendText 兜底分支追加图卡，welcome_code 分支只附文本引导句
    let guideQrUrl: string | null = null;
    if (this.replyActions.guideLivecodeEnabled) {
      guideQrUrl = await this.replyActions
        .resolveGuideLiveCodeUrl(session.contactId)
        .catch(() => null);
    }
    const guideText = guideQrUrl ? this.replyActions.resolveGuideText() : null;
    if (guideQrUrl && guideText) text = `${text}\n${guideText}`;
    if (welcomeCode) {
      // 官方通道：send_msg_on_event（code 20 秒有效），新客户无 48h 交互也能送达
      await this.kfApiService.sendMsgOnEvent(welcomeCode, text);
    } else {
      // 无 code = 48h 内已收过欢迎语，或 48h 内客户发过消息。
      // 后者 sendText 可达；前者发送必被拒（48h 窗口未开启），本地预判直接跳过，省一次必然失败的调用
      const reachable = await this.prisma.conversationMessage.findFirst({
        where: {
          sessionId: session.id,
          origin: 'CUSTOMER',
          sendTime: { gte: new Date(Date.now() - 48 * 60 * 60 * 1000) },
        },
        select: { id: true },
      });
      if (!reachable) {
        this.logger.log(
          `无 welcome_code 且 48h 内无客户交互，按微信规则跳过欢迎语: to=${externalUserId}`,
        );
        return;
      }
      await this.kfApiService.sendText(openKfId, externalUserId, text);
      // 活码 image 卡追加（send_msg 通道，48h 窗口已开才走到这里）；失败仅 warn 不阻断哨兵落库
      if (guideQrUrl && guideText) {
        const sent = await this.replyActions.sendGuideLivecodeImage(
          openKfId,
          externalUserId,
          guideQrUrl,
        );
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
                internalNote: 'enter_session_welcome_livecode',
              },
            })
            .catch(() => undefined);
        }
      }
    }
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

  // ─── 人工无响应/排队无人接待回收（service_state=3/2 → AI 接管）──────────────

  /**
   * 转人工（或降级入池排队）后无人响应，顾客再发消息时自动切回 AI 接待。
   * 背景：顾客关闭聊天窗口不会结束企微会话（service_state 停在 3 直到接待人手动结束或 API 结束），
   * 「顾问过了一阵没理、顾客想继续咨询」必须由商家侧回收；
   * 待接入池（service_state=2）同理：无人接单时会话永久滞留排队，顾客被静默忽略。
   *
   * 空闲锚点 = 最近一条人工侧消息（接待人消息 servicerUserId 非空，或机器人以 SERVICER 身份落库的
   * 转接/回收话术）——两类取时间最新者。此前「lastHuman 优先覆盖」的写法会让更旧的指定人名片
   * 压住更新的转接话术（后者 servicerUserId 为空），刚转接就被误判超时回收（2026-10-15 实测）；
   * 无人工侧锚点时兜底：本轮首条顾客消息。适用于排队（企微侧直接入池），也适用于人工接待——
   * 企微后台原生分配会直接把新会话置为 service_state=3（接待人员未发言则本地无任何 SERVICER 消息），
   * 此前该场景保守不回收，顾客被永久静默忽略（2026-11-20 生产日志实证：enter_session 时 state 已为 3）。
   * 顾客不发消息则本函数不会被触发（回收由顾客消息驱动，无定时扫描）。
   *
   * 切回路径：trans(1) 直转智能助手（官方流程图未承诺 3→1，被拒则）→ trans(4) 结束会话
   * （状态 4 明确允许 API 变更；结束后顾客下一条消息 service_state 回 0，现有逻辑自动 trans(1)）。
   * send_msg 仅受 48h 窗口约束、与 service_state 解耦，回收后提示语与本次 AI 回复均可送达。
   *
   * @returns true = 已回收（调用方继续 AI 回复流程）；false = 保持人工/排队（跳过自动回复）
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

    let anchor = await this.prisma.conversationMessage.findFirst({
      where: {
        sessionId: session.id,
        sendTime: { gt: since },
        // 欢迎语哨兵不算人工侧响应（自动话术，非真人/转接时刻）：不排除会把回收窗口推后
        // （排队/原生分配待响应场景也发欢迎语，2026-11-20 起）。internalNote 须显式含 null
        // 分支——Prisma not 对 NULL 行为 UNKNOWN，AI 回复（internalNote=null）会被误排除
        OR: [
          { servicerUserId: { not: null } },
          {
            origin: 'SERVICER',
            OR: [
              { internalNote: null },
              // 欢迎语两哨兵（TEXT 能力介绍 / B3 活码图行 _livecode）都不算人工侧响应，
              // 前缀匹配防图行漏排（否则原生分配待响应场景提前被机器人回收）
              { internalNote: { not: { startsWith: 'enter_session_welcome' } } },
            ],
          },
        ],
      },
      orderBy: { sendTime: 'desc' },
      select: { sendTime: true },
    });
    // 兜底锚点：本地无任何 SERVICER 消息时，用本轮首条顾客消息衡量无响应时长——
    // 等了超阈值还没人接/没人回 → 回收，而非保守放弃（保守 = 顾客被永久静默，2026-11-20 生产实证）
    if (!anchor) {
      anchor = await this.prisma.conversationMessage.findFirst({
        where: { sessionId: session.id, origin: 'CUSTOMER', sendTime: { gt: since } },
        orderBy: { sendTime: 'asc' },
        select: { sendTime: true },
      });
    }
    if (!anchor) return false; // 连本轮顾客消息都没有（resetAt 等边界），保守不回收

    const idleMs = Date.now() - anchor.sendTime.getTime();
    if (idleMs < thresholdMinutes * 60_000) return false; // 人工仍在服务窗口内

    // 企微状态机实测（2026-10-16，errcode 95016）：排队 2→1 / 2→4 拒、人工 3→1 拒——
    // 「直转智能助手」在任何人工态都不可达。唯一回收路径：指定成员接单（→3）→
    // 凭接单 msg_code 发提示语 → 结束会话（→4）；之后顾客下条消息回 service_state=0，
    // 由主链路 0→1 转回 AI。
    const cardUserid = this.kfApiService.humanServicerUserid;
    if (!cardUserid) {
      this.logger.warn(
        '未配置 WX_WORK_CONTACT_CARD_USERID，无法执行人工超时回收（回收需指定成员接单后结束会话）',
      );
      return false;
    }
    let transCode: string | undefined;
    try {
      const res = await this.kfApiService.transKfServiceState(
        openKfId,
        externalUserId,
        3,
        cardUserid,
      );
      transCode = res?.msg_code;
    } catch (err: any) {
      this.logger.warn(
        `人工回收失败·接单（保持原接待状态）: externalUserId=${externalUserId}, ${err.message}`,
      );
      return false;
    }

    // 提示语凭接单响应的 msg_code 走事件消息（state=3 下普通 send_msg 受会话状态约束，
    // msg_code 是转接/接单场景的可靠凭证，与 escalation 同模式）；发完落库审计，随后结束会话
    const reclaimReply =
      this.settings.get('KF_RECLAIM_REPLY') ??
      '您的专属顾问暂时不在线，我先继续为您服务～如需人工随时告诉我';
    if (transCode) {
      await this.kfApiService
        .sendMsgOnEvent(transCode, reclaimReply)
        .then(() => undefined)
        .catch(async (err: any) => {
          this.logger.warn(`回收提示语发送失败（不阻断）: ${err.message}`);
          // 提示语未确认送达 → 交由回收后首条 AI 回复接续（C2-1 兜底）
          await this.redisService
            .set(`kf:reclaim:notice:${sessionKey}`, reclaimReply, 60 * 60 * 1000)
            .catch(() => undefined);
        });
      await this.prisma.conversationMessage
        .create({
          data: {
            sessionId: session.id,
            role: 'assistant',
            type: 'TEXT',
            origin: 'SERVICER',
            content: reclaimReply,
            openKfId,
            externalUserId,
            sendTime: new Date(),
            internalNote: `human_idle_reclaim: idleMinutes=${Math.floor(idleMs / 60_000)}`,
          },
        })
        .catch(() => undefined);
    } else {
      // C2-1：接单响应无 msg_code（典型：接单成员===当前 servicer，3→3 同人企微视为无变化），
      // state=3 下普通 send_msg 又被拒（95018）→ 即时提示语不可达，交由回收后首条 AI 回复接续
      this.logger.warn(
        `回收提示语跳过（接单响应无 msg_code，多为同人接单）: externalUserId=${externalUserId}, servicer=${cardUserid}，已转交 AI 下条回复接续`,
      );
      await this.redisService
        .set(`kf:reclaim:notice:${sessionKey}`, reclaimReply, 60 * 60 * 1000)
        .catch(() => undefined);
    }

    try {
      await this.kfApiService.transKfServiceState(openKfId, externalUserId, 4, cardUserid);
    } catch (err: any) {
      this.logger.warn(
        `人工回收失败·结束会话（已接单，保持人工接待）: externalUserId=${externalUserId}, ${err.message}`,
      );
      return false;
    }

    // 本地状态重置：ESCALATED 是吸收态（VALID_TRANSITIONS 不允许转出），必须先重置为新会话语义
    await this.prisma.conversationSession.update({
      where: { id: session.id },
      data: { state: 'GREETING', servicerUserId: null, kfServiceState: 4 },
    });
    await this.prisma.contact
      .update({ where: { id: session.contactId }, data: { status: 'ACTIVE' } })
      .catch(() => undefined);

    this.logger.log(
      `人工无响应超时，已接单并结束会话（→4），等顾客下条消息开启新会话转回 AI: externalUserId=${externalUserId}, idleMinutes=${Math.floor(idleMs / 60_000)}`,
    );
    return true;
  }

  // ─── 工具方法 ───────────────────────────────────────────────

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
