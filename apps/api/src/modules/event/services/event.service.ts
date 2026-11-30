import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@meiliclub/database';
import type { Event } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { EmitEventSchema, getEventTypeDef, type EmitEventInput } from '@meiliclub/shared';

/** 进程内订阅频道：事件落库成功后广播，载荷为完整 Event 行（AgentTrigger 等消费者过滤 type） */
export const EVENT_RECEIVED = 'event.received';

/**
 * 统一事件流写入门面（vision §4.3 / backlog V2 #1）。
 *
 * 设计红线：best-effort——emit 永不抛出、绝不阻断主业务（支付回调等关键路径）。
 * 持久化真理源 = events 表；EventEmitter 仅是进程内订阅通知层（消费者需兜底时用表 + 游标补扫）。
 */
@Injectable()
export class EventService {
  private readonly logger = new Logger(EventService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async emit(rawInput: EmitEventInput): Promise<Event | null> {
    try {
      const input = EmitEventSchema.parse(rawInput);
      const def = getEventTypeDef(input.type);
      if (!def) {
        this.logger.warn(`Unknown event type: ${input.type}（未在 EVENT_CATALOG 登记，丢弃）`);
        return null;
      }
      // payload 形状随 type，目录 zod 校验（写入口拦截）；payload 可空（如纯事实型事件）
      const payload =
        input.payload === undefined ? undefined : def.payloadSchema.parse(input.payload);

      const event = await this.prisma.event.create({
        data: {
          type: def.type,
          category: def.category,
          source: input.source ?? def.source,
          contactId: input.contactId,
          userId: input.userId,
          externalUserId: input.externalUserId,
          sessionId: input.sessionId,
          payload: payload === undefined ? Prisma.JsonNull : (payload as Prisma.InputJsonValue),
          dedupeKey: input.dedupeKey,
          occurredAt: input.occurredAt ?? new Date(),
        },
      });
      // 落库成功才广播；异步 fire-and-forget（监听器异常不影响调用方）
      this.eventEmitter.emit(EVENT_RECEIVED, event);
      return event;
    } catch (err) {
      // dedupeKey 冲突 = 重放/重试，首个写入者胜出，静默跳过
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return null;
      }
      this.logger.warn(`Event emit failed (type=${rawInput?.type}): ${(err as Error).message}`);
      return null;
    }
  }
}
