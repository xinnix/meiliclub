import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { WSClient, generateReqId } from 'aibot-node-sdk';
import type { WsFrame } from 'aibot-node-sdk';
import { SettingsService } from '../../settings/settings.service';
import { AIBOT_SETTING_KEYS } from '../aibot.constants';
import { AibotClientHolder } from './aibot-client-holder.service';
import { AibotIdentityService } from './aibot-identity.service';
import { AibotSessionService } from './aibot-session.service';
import { AibotStreamSinkService } from './aibot-stream-sink.service';
import { AibotChatService } from './aibot-chat.service';

/** 会话内重置上下文的指令（老板不想翻旧账时用） */
const RESET_COMMANDS = new Set(['重新开始', '清空', '清空上下文', 'reset', '/reset']);

/**
 * 欢迎语文案。注意：欢迎语通道只支持纯文本（msgtype=text，不渲染 markdown），
 * 禁止使用 **加粗**、- 列表等 markdown 语法，会原样显示成符号。
 */
const WELCOME_TEXT = [
  '我是「如故经营洞察」，可以直接问我店铺的经营数据。',
  '',
  '比如：',
  '· 最近 7 天卖得怎么样？',
  '· 卖得最好的产品是哪个？',
  '· 消费最高的客户有哪些？',
  '· 最近一个月营收趋势如何？',
  '',
  '想重新开始对话，发「重新开始」即可。',
].join('\n');

/**
 * 企微智能机器人 WebSocket 长连接网关。
 *
 * 生命周期：OnModuleInit 连接 → 事件分发 → OnModuleDestroy 优雅断开。
 * 为什么用长连接而非 Webhook：无需加解密、无需公网回调地址、主动推流实时性可控；
 * 代价是单机器人仅允许一条连接（本项目单实例售卖，无影响）。
 *
 * 事件面（官方 eventtype）：
 * - message.text      → 经营问答主链路（其余消息类型不支持，引导用文字问）
 * - event.enter_chat  → 欢迎语（5 秒内必须回复，超时无法发）
 * - event.disconnected_event → 有新连接踢掉旧连接，SDK 会自行重连
 */
@Injectable()
export class AibotGatewayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AibotGatewayService.name);
  private client: WSClient | null = null;
  /** 进行中的对话（按 chatKey），用于中断上一次未完成的回复 */
  private readonly inflight = new Map<string, AbortController>();

  constructor(
    private readonly settings: SettingsService,
    private readonly identity: AibotIdentityService,
    private readonly session: AibotSessionService,
    private readonly chat: AibotChatService,
    private readonly holder: AibotClientHolder,
    private readonly sink: AibotStreamSinkService,
  ) {}

  onModuleInit(): void {
    if (!this.chat.isEnabled()) {
      this.logger.log('AIBOT_ENABLED 未开启，不建立长连接');
      return;
    }
    const botId = this.settings.get(AIBOT_SETTING_KEYS.botId)?.trim();
    const secret = this.settings.get(AIBOT_SETTING_KEYS.secret)?.trim();
    if (!botId || !secret) {
      this.logger.warn('缺少 WX_WORK_AIBOT_ID / WX_WORK_AIBOT_SECRET，机器人不启动');
      return;
    }

    this.logger.log(`正在建立经营洞察机器人长连接 (botId=${botId.slice(0, 6)}…)`);
    const client = new WSClient({
      botId,
      secret,
      heartbeatInterval: 30_000,
      maxReconnectAttempts: -1, // 常驻服务：无限重连
      logger: {
        debug: (m: string, ...a: unknown[]) => this.logger.debug(`${m} ${a.join(' ')}`),
        info: (m: string, ...a: unknown[]) => this.logger.log(`${m} ${a.join(' ')}`),
        warn: (m: string, ...a: unknown[]) => this.logger.warn(`${m} ${a.join(' ')}`),
        error: (m: string, ...a: unknown[]) => this.logger.error(`${m} ${a.join(' ')}`),
      },
    });
    this.client = client;
    this.holder.set(client);
    this.bindEvents(client);
    client.connect();
  }

  onModuleDestroy(): void {
    for (const [, controller] of this.inflight) controller.abort();
    this.inflight.clear();
    this.client?.disconnect();
    this.client = null;
    this.holder.set(null);
  }

  private bindEvents(client: WSClient): void {
    client.on('connected', () => this.logger.log('长连接已建立（等待认证）'));
    client.on('authenticated', () => this.logger.log('✅ 经营洞察机器人已上线'));
    client.on('reconnecting', (attempt: number) =>
      this.logger.warn(`长连接重连中，第 ${attempt} 次`),
    );
    client.on('disconnected', (reason: string) => this.logger.warn(`长连接断开: ${reason}`));
    client.on('error', (err: Error) => this.logger.error(`长连接错误: ${err.message}`));

    client.on('event.disconnected_event', () => {
      this.logger.warn('本连接被新连接踢下线（同一机器人只允许一条长连接）');
    });

    client.on('event.enter_chat', (frame: WsFrame) => {
      // 官方：enter_chat 后 5 秒内必须回复，否则无法发送 → 不 await，直接发
      void client
        .replyWelcome(frame, { msgtype: 'text', text: { content: WELCOME_TEXT } })
        .catch((err: Error) => this.logger.warn(`欢迎语发送失败: ${err.message}`));
    });

    client.on('message.text', (frame: WsFrame) => {
      void this.handleTextMessage(client, frame);
    });

    // 非文本消息：给明确引导（老板可能发语音/图片）
    for (const type of [
      'message.image',
      'message.voice',
      'message.file',
      'message.video',
    ] as const) {
      client.on(type, (frame: WsFrame) => {
        void this.handleUnsupportedMessage(client, frame, type);
      });
    }
    client.on('message.mixed', (frame: WsFrame) => {
      void this.handleUnsupportedMessage(client, frame, 'message.mixed');
    });
  }

  /** 文本消息主链路 */
  private async handleTextMessage(client: WSClient, frame: WsFrame): Promise<void> {
    const body = frame.body;
    if (!body) return;

    // 幂等：企微可能重复回调同一 msgid
    const fresh = await this.session.claimMessage(body.msgid);
    if (!fresh) {
      this.logger.log(`重复回调已忽略 msgid=${body.msgid}`);
      return;
    }

    const userText = (body.text?.content ?? '').trim();
    if (!userText) return;

    const chattype = body.chattype === 'group' ? 'group' : 'single';
    const userId = body.from?.userid ?? '';
    const chatKey = this.session.buildChatKey({ chattype, chatid: body.chatid, userId });

    // 身份闸门：未绑定 / 停用 / 无权限 → 单条文本回复，不进入 agent
    const identity = await this.identity.resolve(userId);
    if (!identity.ok || !identity.admin) {
      await this.replyPlain(client, frame, identity.message ?? '暂无权限，请联系管理员。');
      return;
    }
    const admin = identity.admin;

    // 重置上下文指令
    if (RESET_COMMANDS.has(userText.toLowerCase())) {
      await this.session.clearHistory(chatKey);
      await this.replyPlain(client, frame, '上下文已清空，我们重新开始 👌');
      return;
    }

    // 同一会话上一轮还没跑完：中断它，避免两路流式交织
    this.inflight.get(chatKey)?.abort();
    const controller = new AbortController();
    this.inflight.set(chatKey, controller);

    const streamId = generateReqId('stream');
    // 登记回调帧：StreamSink 推送时需要它透传 req_id
    this.sink.bindFrame(streamId, frame);
    this.logger.log(
      `[msg] chattype=${chattype} chatKey=${chatKey} admin=${admin.id} chars=${userText.length}`,
    );

    try {
      await this.chat.handleUserMessage({
        chatKey,
        streamId,
        userText,
        admin,
        signal: controller.signal,
      });
    } finally {
      if (this.inflight.get(chatKey) === controller) this.inflight.delete(chatKey);
      // agent 异常路径下 finish 可能未发，兜底释放帧
      this.sink.releaseFrame(streamId);
    }
  }

  /** 非文本消息：明确告知当前只支持文字 */
  private async handleUnsupportedMessage(
    client: WSClient,
    frame: WsFrame,
    type: string,
  ): Promise<void> {
    await this.replyPlain(
      client,
      frame,
      '目前只支持文字提问哦～把想问的经营问题打字发给我就行。',
      type,
    );
  }

  /** 单条文本回复（不流式；用于提示类短消息） */
  private async replyPlain(
    client: WSClient,
    frame: WsFrame,
    content: string,
    tag?: string,
  ): Promise<void> {
    const streamId = generateReqId('stream');
    try {
      await client.replyStream(frame, streamId, content, true);
    } catch (err) {
      this.logger.warn(`提示回复失败${tag ? `(${tag})` : ''}: ${(err as Error).message}`);
    }
  }

  /**
   * 主动推送（日报用）：chatid 为单聊 userid 或群 chatid。
   *
   * 两个官方硬约束（踩过的坑，勿删注释）：
   * 1. **必须先由用户在会话里给机器人发过消息**，否则 `aibot_send_msg` 返回
   *    errcode=846607 `aibot send msg frequency limit exceeded`
   *    （错误码名字误导，实际是「该会话不存在/未授权」，不是真的频控）。
   *    官方原文：需要用户在会话中给机器人发消息，后续机器人才能主动推送。
   * 2. **必须显式传 chat_type**：单聊=1、群聊=2。不传时服务端「优先按群聊解析」，
   *    单聊 userid 会被误判而失败。SDK 的 sendMessage 不代填这个字段，必须自己带。
   *
   * @param chatType 1=单聊(userid) / 2=群聊(chatid)
   */
  async pushMarkdown(chatid: string, content: string, chatType: 1 | 2 = 1): Promise<boolean> {
    if (!this.client || !this.client.isConnected) {
      this.logger.warn('长连接未就绪，跳过主动推送');
      return false;
    }
    try {
      await this.client.sendMessage(chatid, {
        msgtype: 'markdown',
        markdown: { content },
        // 官方字段名为 snake_case；SDK 原样透传到 body
        chat_type: chatType,
      } as never);
      return true;
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err);
      this.logger.warn(`主动推送失败 chatid=${chatid} chatType=${chatType}: ${msg}`);
      return false;
    }
  }

  isOnline(): boolean {
    return Boolean(this.client?.isConnected);
  }
}
