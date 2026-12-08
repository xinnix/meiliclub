import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  getEventTypeDef,
  normalizeItemcodePayload,
  type ItemcodeEventPayload,
  type ItemcodeInboundEvent,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { StaffTaskRulesService } from './staff-task-rules.service';

export type InboxResult =
  | { status: 'processed'; outcome: string; closedCount?: number }
  | { status: 'duplicate'; outcome: string }
  | { status: 'dead_letter'; reason: string };

/**
 * 一物一码入站事件收件箱（拆分方案 §4.4 / D1 item 3）。
 *
 * 1. 验签由 controller 照 claim-revoked 先例完成，这里只收已验签的载荷；
 * 2. eventId 唯一 = 幂等边界：重复事件直接返回 duplicate，不重复跑规则；
 * 3. 对每个事件跑一遍启用的规则，建任务或关任务；
 * 4. 顾客相关事件另写一份进商城顾客事件流（货事件不进），见 StaffTaskRulesService；
 * 5. 未知类型/载荷不合法 → 收件箱落 DEAD_LETTER 终态 + 返回 4xx，
 *    让一物一码发件箱放进死信，不无限重试（「未知类型进死信不崩溃」）；
 * 6. 处理失败 → FAILED + 抛出，触发中台退避重发（处理幂等）。
 */
@Injectable()
export class ItemcodeEventInboxService {
  private readonly logger = new Logger(ItemcodeEventInboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: StaffTaskRulesService,
  ) {}

  async receive(event: ItemcodeInboundEvent): Promise<InboxResult> {
    const existing = await this.prisma.itemcodeEvent.findUnique({
      where: { eventId: event.eventId },
    });
    if (existing) {
      return { status: 'duplicate', outcome: existing.status };
    }

    const occurredAt = event.occurredAt ? new Date(event.occurredAt) : new Date();
    if (Number.isNaN(occurredAt.getTime())) {
      return this.deadLetter(event, 'occurredAt 不是合法时间');
    }

    // id 键归一化（数值 → string）先行：落库与消费同用一份，防 mono 数值 id 撞声明键类型
    const payload = normalizeItemcodePayload(event.payload);
    const normalizedEvent: ItemcodeInboundEvent = {
      ...event,
      payload: payload as typeof event.payload,
    };

    let row: { id: string };
    try {
      row = await this.prisma.itemcodeEvent.create({
        data: {
          eventId: event.eventId,
          type: event.type,
          payload: payload as Prisma.InputJsonValue,
          occurredAt,
        },
        select: { id: true },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return { status: 'duplicate', outcome: 'RECEIVED' };
      }
      throw err;
    }

    // 事件目录登记 + 白名单校验（陷阱 2：未登记类型 emit 会被静默丢弃，这里显式进死信）
    const registered = getEventTypeDef(event.type);
    if (!registered) {
      return this.deadLetter(
        normalizedEvent,
        `未知事件类型 ${event.type}（未登记进 EVENT_CATALOG）`,
        row.id,
      );
    }
    const parsedPayload = registered.payloadSchema.safeParse(payload);
    if (!parsedPayload.success) {
      const issue = parsedPayload.error.issues[0];
      // 死因写明实收值（如 warningKind 未映射类型），值域漂移一眼可判
      const rawValue = issue?.path?.length
        ? (payload as Record<string, unknown>)[String(issue.path[0])]
        : undefined;
      const detail =
        rawValue !== undefined
          ? `${issue?.message ?? 'unknown'}（实收 ${JSON.stringify(rawValue)}）`
          : (issue?.message ?? 'unknown');
      return this.deadLetter(normalizedEvent, `载荷不符合契约：${detail}`, row.id);
    }

    try {
      const outcome = await this.rules.process({
        type: event.type,
        sourceType: 'ITEMCODE_EVENT',
        sourceId: event.eventId,
        payload: parsedPayload.data as ItemcodeEventPayload,
        occurredAt,
      });
      await this.prisma.itemcodeEvent.update({
        where: { id: row.id },
        data: { status: 'PROCESSED', processedAt: new Date() },
      });
      this.logger.log(
        `itemcode 事件处理完成: eventId=${event.eventId} type=${event.type} → ${outcome.action}`,
      );
      return {
        status: 'processed',
        outcome: outcome.action,
        closedCount: outcome.closedCount,
      };
    } catch (err) {
      const message = (err as Error).message;
      await this.prisma.itemcodeEvent.update({
        where: { id: row.id },
        data: { status: 'FAILED', processError: message.slice(0, 1000) },
      });
      this.logger.error(`itemcode 事件处理失败 eventId=${event.eventId}: ${message}`);
      throw err; // 500 → 中台退避重发（幂等）
    }
  }

  private async deadLetter(
    event: ItemcodeInboundEvent,
    reason: string,
    rowId?: string,
  ): Promise<InboxResult> {
    this.logger.warn(`itemcode 事件进死信: eventId=${event.eventId} type=${event.type} ${reason}`);
    try {
      if (rowId) {
        await this.prisma.itemcodeEvent.update({
          where: { id: rowId },
          data: { status: 'DEAD_LETTER', processError: reason, processedAt: new Date() },
        });
      } else {
        await this.prisma.itemcodeEvent.create({
          data: {
            eventId: event.eventId,
            type: event.type,
            payload: event.payload as Prisma.InputJsonValue,
            status: 'DEAD_LETTER',
            processError: reason,
            processedAt: new Date(),
          },
        });
      }
    } catch (err) {
      // 并发重复投递：唯一冲突按已接收处理，不因死信落库失败抛 500
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) {
        this.logger.error(`死信落库失败 eventId=${event.eventId}: ${(err as Error).message}`);
      }
    }
    return { status: 'dead_letter', reason };
  }
}
