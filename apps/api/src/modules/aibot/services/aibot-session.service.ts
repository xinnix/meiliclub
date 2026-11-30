import { Injectable, Logger } from '@nestjs/common';
import type { BossChatHistory } from '@meiliclub/shared';
import { RedisService } from '../../../shared/services/redis.service';
import {
  AIBOT_HISTORY_MAX_TURNS,
  AIBOT_HISTORY_TTL_MS,
  AIBOT_MSG_DEDUPE_TTL_MS,
} from '../aibot.constants';

type Turn = { role: 'user' | 'assistant'; content: string };

/**
 * 机器人会话状态（Redis）。
 *
 * 与 admin 聊天页的差异：后台页面的历史存在前端 React state（刷新即清空，v1 明示取舍）；
 * 企微回调没有前端，服务端必须自己持久化多轮上下文，否则每句话都是首轮。
 *
 * 两个键：
 * - 历史：`aibot:hist:{chatKey}` → Turn[]（TTL 30min，滑动续期）
 * - 幂等：`aibot:msg:{msgid}` → 1（TTL 10min，企微重投排重）
 *
 * chatKey 口径：单聊用 userid（一人一档）；群聊用 chatid（群里共享同一份上下文，
 * 符合「一起看经营」语义——群成员问的是同一家店的数据）。
 */
@Injectable()
export class AibotSessionService {
  private readonly logger = new Logger(AibotSessionService.name);

  constructor(private readonly redis: RedisService) {}

  /** 会话键：单聊按人、群聊按群（群内共享上下文） */
  buildChatKey(input: { chattype: 'single' | 'group'; chatid?: string; userId: string }): string {
    return input.chattype === 'group' && input.chatid ? `g:${input.chatid}` : `u:${input.userId}`;
  }

  /**
   * 幂等占位：返回 false 表示该 msgid 已处理过（重复回调，应直接忽略）。
   * Redis 不可用时不阻断主链路（返回 true 放行），最坏情形是重复回答一次。
   */
  async claimMessage(msgid: string): Promise<boolean> {
    if (!msgid) return true;
    try {
      const key = `aibot:msg:${msgid}`;
      const existing = await this.redis.get<string>(key);
      if (existing) return false;
      await this.redis.set(key, '1', AIBOT_MSG_DEDUPE_TTL_MS);
      return true;
    } catch (err) {
      this.logger.warn(`幂等占位失败（放行）: ${(err as Error).message}`);
      return true;
    }
  }

  async getHistory(chatKey: string): Promise<BossChatHistory> {
    try {
      const raw = await this.redis.get<Turn[]>(`aibot:hist:${chatKey}`);
      if (!Array.isArray(raw)) return [];
      return raw
        .filter(
          (t) =>
            t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string',
        )
        .slice(-AIBOT_HISTORY_MAX_TURNS);
    } catch (err) {
      this.logger.warn(`读取会话历史失败（降级为空）: ${(err as Error).message}`);
      return [];
    }
  }

  /** 追加一轮问答并滑动续期；写失败不影响已生成的回答 */
  async appendTurn(chatKey: string, userText: string, assistantText: string): Promise<void> {
    try {
      const key = `aibot:hist:${chatKey}`;
      const history = await this.getHistory(chatKey);
      const next: Turn[] = [
        ...history,
        { role: 'user' as const, content: userText },
        { role: 'assistant' as const, content: assistantText },
      ].slice(-AIBOT_HISTORY_MAX_TURNS);
      await this.redis.set(key, next, AIBOT_HISTORY_TTL_MS);
    } catch (err) {
      this.logger.warn(`写入会话历史失败: ${(err as Error).message}`);
    }
  }

  /** 清空上下文（用户发「重新开始」「清空」等指令时由 ChatService 调用） */
  async clearHistory(chatKey: string): Promise<void> {
    try {
      await this.redis.del(`aibot:hist:${chatKey}`);
    } catch (err) {
      this.logger.warn(`清空会话历史失败: ${(err as Error).message}`);
    }
  }
}
