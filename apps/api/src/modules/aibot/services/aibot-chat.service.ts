import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { BossAgentChatEvent } from '@meiliclub/shared';
import { SettingsService } from '../../settings/settings.service';
import { BossAgentService } from '../../agent-runtime/services/boss-agent.service';
import { AIBOT_STREAM_MAX_MS, AIBOT_STREAM_THROTTLE_MS } from '../aibot.constants';
import { AibotSessionService } from './aibot-session.service';

/** 流式下发通道（由 Gateway 注入；单测用假实现替换） */
export interface AibotStreamSink {
  /** 推一帧增量内容；finish=true 表示收尾 */
  push(streamId: string, content: string, finish: boolean): Promise<void>;
}

export const AIBOT_STREAM_SINK = 'AIBOT_STREAM_SINK';

/** 工具启动时的进度提示（老板等待 3-5 秒时给确定性反馈，而非空白） */
const TOOL_PROGRESS_LABEL: Record<string, string> = {
  query_sales_overview: '正在查销售概览…',
  query_revenue_trend: '正在算营收趋势…',
  query_product_sales_rank: '正在统计商品排行…',
  search_products: '正在搜商品…',
  search_users: '正在找客户…',
  query_user_profile: '正在查客户档案…',
  query_top_customers: '正在统计高价值客户…',
  query_customer_profile: '正在查客户画像…',
};

/**
 * 经营洞察机器人对话编排：把 BossAgentService 的 SSE 事件流翻译成企微流式消息。
 *
 * 设计要点：
 * 1. **零改动复用** — BossAgentService.chat() 的出参（delta/tool_start/tool_end/done/error）
 *    与企微 stream 增量协议天然同构，本服务只做传输层适配，不重写 agent 逻辑。
 * 2. **节流** — SDK 对同一 req_id 串行发送且等回执，逐 token 推送会排队阻塞；
 *    累积 500ms 推一帧。
 * 3. **字节截断** — 官方单条上限 20480 字节，超限整条失败；本地先行截断并追加提示。
 * 4. **失败兜底** — 任何异常都保证 finish=true，否则企微侧流式消息会挂 10 分钟。
 */
@Injectable()
export class AibotChatService {
  private readonly logger = new Logger(AibotChatService.name);

  constructor(
    private readonly bossAgent: BossAgentService,
    private readonly session: AibotSessionService,
    private readonly settings: SettingsService,
    @Optional()
    @Inject(AIBOT_STREAM_SINK)
    private readonly sink?: AibotStreamSink,
  ) {}

  /**
   * 处理一条用户文本消息：读历史 → 跑 agent → 流式回写 → 落历史。
   * 永不抛出（异常转成面向用户的兜底文案），避免回调线程崩掉长连接。
   */
  async handleUserMessage(params: {
    chatKey: string;
    streamId: string;
    userText: string;
    admin: { id: string; displayName: string };
    signal: AbortSignal;
  }): Promise<void> {
    const { chatKey, streamId, userText, admin, signal } = params;
    const sink = this.sink;
    if (!sink) {
      this.logger.error('未注入 AIBOT_STREAM_SINK，无法回复（检查 AibotModule 装配）');
      return;
    }

    const history = await this.session.getHistory(chatKey);
    const messages = [...history, { role: 'user' as const, content: userText }];

    // ── 流式状态机 ────────────────────────────────────────────────
    let buffer = '';
    let lastFlushAt = 0;
    let lastSent = '';
    let finished = false;
    let flushTimer: NodeJS.Timeout | null = null;
    let agentText = '';
    const startedAt = Date.now();

    const hardTimeout = setTimeout(() => {
      // 官方要求开流后 10 分钟内 finish；此处按总预算安全边界强制收尾
      if (!finished) {
        this.logger.warn(`[chat] 流式超时强制收尾 chatKey=${chatKey}`);
        void finalize('（本次回答超时，请缩小问题范围后重试）');
      }
    }, AIBOT_STREAM_MAX_MS);

    /** 推送累积内容（节流入口） */
    const flush = async (force: boolean): Promise<void> => {
      if (finished) return;
      const now = Date.now();
      if (!force && now - lastFlushAt < AIBOT_STREAM_THROTTLE_MS) return;
      const text = truncateByBytes(buffer, AIBOT_CONTENT_BYTES);
      if (text === lastSent) return;
      lastSent = text;
      lastFlushAt = now;
      try {
        await sink.push(streamId, text, false);
      } catch (err) {
        this.logger.warn(`[chat] 流式推送失败: ${(err as Error).message}`);
      }
    };

    /** 收尾：写入最终内容并 finish=true（幂等，只生效一次） */
    const finalize = async (finalText?: string): Promise<void> => {
      if (finished) return;
      finished = true;
      if (flushTimer) {
        clearInterval(flushTimer);
        flushTimer = null;
      }
      clearTimeout(hardTimeout);

      const text = truncateByBytes(finalText ?? buffer, AIBOT_CONTENT_BYTES);
      const withHint = buildTruncationHint(finalText ?? buffer, text);
      try {
        await sink.push(streamId, withHint || '（无内容）', true);
      } catch (err) {
        this.logger.error(`[chat] 收尾推送失败: ${(err as Error).message}`);
      }

      if (agentText.trim() || text.trim()) {
        await this.session.appendTurn(chatKey, userText, withHint || text);
      }
      this.logger.log(
        `[chat] 完成 chatKey=${chatKey} admin=${admin.id} ms=${Date.now() - startedAt} chars=${text.length}`,
      );
    };

    // 周期性 flush（保证即使 delta 稀疏也能推进）
    flushTimer = setInterval(() => {
      void flush(false);
    }, AIBOT_STREAM_THROTTLE_MS);

    // ── 跑 agent ─────────────────────────────────────────────────
    try {
      await this.bossAgent.chat(
        messages,
        { id: admin.id },
        signal,
        (event: BossAgentChatEvent) => {
          switch (event.type) {
            case 'delta':
              buffer += event.text;
              agentText += event.text;
              void flush(false);
              break;
            case 'tool_start': {
              // 工具启动：把进度提示并入流，让老板看到「正在查…」而非空白
              const hint = TOOL_PROGRESS_LABEL[event.name] ?? `正在${event.label}…`;
              if (!buffer.trim()) {
                buffer = `${hint}\n\n`;
              }
              void flush(true);
              break;
            }
            case 'tool_end':
              break;
            case 'error':
              buffer = event.message;
              void finalize(event.message);
              break;
            case 'done':
              void finalize();
              break;
            default:
              break;
          }
        },
        // channel=wecom：叠加企微手机端排版约束（表格≤3 列、总长约 600 字）
        'wecom',
      );
    } catch (err) {
      this.logger.error(`[chat] agent 异常 chatKey=${chatKey}: ${(err as Error).message}`);
      await finalize(`查询失败：${(err as Error).message || '未知错误'}，请稍后重试。`);
    }

    // agent 正常返回但没有 done 事件（理论上不应发生）时的兜底收尾
    await finalize();
  }

  /** 业务开关：AIBOT_ENABLED（改后需重启，连接在模块启动时建立） */
  isEnabled(): boolean {
    return (this.settings.get('AIBOT_ENABLED') ?? '').toLowerCase() === 'true';
  }
}

/** 与 ai-bot 官方上限一致（20480 字节），独立常量避免循环依赖 constants */
const AIBOT_CONTENT_BYTES = 20_480;

/**
 * 按 utf8 字节截断（不能按字符数截，中文 3 字节）。
 *
 * 预留 reserve 字节给「已截断」提示语；若 maxBytes 小于 reserve，
 * 退化为「不预留、尽量保住内容」而非返回空串（否则上游误传小值会静默丢全文）。
 */
export function truncateByBytes(text: string, maxBytes: number): string {
  if (!text) return '';
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  // 预留提示语空间；上限不足时至少保留一半，避免空串
  const reserve = 120;
  const limit = maxBytes > reserve ? maxBytes - reserve : Math.max(0, Math.floor(maxBytes / 2));
  if (limit <= 0) return '';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (Buffer.byteLength(text.slice(0, mid), 'utf8') <= limit) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo);
}

/** 截断时追加可见提示，避免老板以为数据就这么多 */
export function buildTruncationHint(original: string, truncated: string): string {
  if (original && truncated && original.length > truncated.length) {
    return `${truncated}\n\n> 回答过长已截断，完整数据请到后台「经营洞察助手」查看。`;
  }
  return truncated;
}
