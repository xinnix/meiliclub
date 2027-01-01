import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { z } from 'zod';
import {
  getEventTypeDef,
  normalizeItemcodePayload,
  ORG_PROJECTION_EVENT_TYPE,
  OrgProjectionPayloadSchema,
  OUTBOX_EVENT_TYPES,
  type ItemcodeEventPayload,
  type ItemcodeInboundEvent,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrgProjectionService } from './org-projection.service';
import { StaffPointsChangedPayloadSchema, StaffPointsService } from './staff-points.service';
import { StaffTaskRulesService } from './staff-task-rules.service';
import { StaffSessionService } from './staff-session.service';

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

  /**
   * staff.deactivated 直处理载荷（契约键表 CUSTOMER_EVENT_PAYLOAD_CONTRACT；staffExtId 必填）。
   * 2026-12-31 扩展可选键：personExtId / expertExtIds（→ StoreStaff.externalId）/ wecomUserids
   * （→ Employee.wecomUserid）；旧载荷无这些键时行为与之前一致。
   */
  private readonly staffDeactivatedSchema = z.object({
    staffExtId: z.number().int().positive(),
    personExtId: z.number().int().positive().optional(),
    expertExtIds: z.array(z.number().int().positive()).optional(),
    wecomUserids: z.array(z.string().min(1)).optional(),
  });

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: StaffTaskRulesService,
    private readonly session: StaffSessionService,
    private readonly points: StaffPointsService,
    private readonly orgProjection: OrgProjectionService,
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

    return this.handleEvent(normalizedEvent, row.id, occurredAt);
  }

  /**
   * M3-R 死信重放：admin 入口（itemcode:update）。只允许 DEAD_LETTER / FAILED 行，
   * 复用 handleEvent 重走目录校验 + 规则处理（处理幂等由 eventId 唯一 + 三元唯一键保证）。
   */
  async replay(eventId: string): Promise<InboxResult> {
    const row = await this.prisma.itemcodeEvent.findUnique({ where: { eventId } });
    if (!row) {
      throw new Error(`事件 ${eventId} 不存在`);
    }
    if (row.status !== 'DEAD_LETTER' && row.status !== 'FAILED') {
      return { status: 'duplicate', outcome: row.status };
    }
    await this.prisma.itemcodeEvent.update({
      where: { eventId },
      data: { status: 'RECEIVED', processError: null },
    });
    const normalizedPayload = normalizeItemcodePayload(
      typeof row.payload === 'string' ? (JSON.parse(row.payload) as unknown) : row.payload,
    );
    return this.handleEvent(
      {
        eventId: row.eventId,
        type: row.type,
        occurredAt: row.occurredAt?.toISOString(),
        payload: normalizedPayload as typeof row.payload,
      },
      row.id,
      row.occurredAt ?? new Date(),
    );
  }

  /** 目录校验 → 直处理分支（staff.deactivated）→ 规则引擎 → 状态落账（receive/replay 共用） */
  private async handleEvent(
    event: ItemcodeInboundEvent,
    rowId: string,
    occurredAt: Date,
  ): Promise<InboxResult> {
    // 事件目录登记 + 白名单校验（陷阱 2：未登记类型 emit 会被静默丢弃，这里显式进死信）
    const registered = getEventTypeDef(event.type);
    if (!registered) {
      return this.deadLetter(event, `未知事件类型 ${event.type}（未登记进 EVENT_CATALOG）`, rowId);
    }
    const parsedPayload = registered.payloadSchema.safeParse(event.payload);
    if (!parsedPayload.success) {
      const issue = parsedPayload.error.issues[0];
      // 死因写明实收值（如 warningKind 未映射类型），值域漂移一眼可判
      const rawValue = issue?.path?.length
        ? (event.payload as Record<string, unknown>)[String(issue.path[0])]
        : undefined;
      const detail =
        rawValue !== undefined
          ? `${issue?.message ?? 'unknown'}（实收 ${JSON.stringify(rawValue)}）`
          : (issue?.message ?? 'unknown');
      return this.deadLetter(event, `载荷不符合契约：${detail}`, rowId);
    }

    // M3-R staff.deactivated 直处理（不走规则表）：按 staffExtId 标停用 +
    // 清 60 秒影子缓存（即时失效）+ exchange 侧停用拒绝（StaffSessionService）；
    // 载荷带扩展键时同步停用关联 StoreStaff / Employee（只停用身份，
    // 不迁移 ChannelBinding/Contact/AdvisorAssignment/CopilotTask/分账/积分，
    // 迁移仍由管理端离职交接人工执行）。
    // 载荷解析失败进死信并写明原因（终态 4xx，中台不重试）。
    if (event.type === OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED) {
      const parsedDeactivation = this.staffDeactivatedSchema.safeParse(parsedPayload.data);
      if (!parsedDeactivation.success) {
        return this.deadLetter(
          event,
          `停用事件缺 staffExtId：${parsedDeactivation.error.issues[0]?.message ?? 'unknown'}`,
          rowId,
        );
      }
      const deactivation = parsedDeactivation.data;
      let storeStaffDeactivated = 0;
      let employeeDeactivated = 0;
      try {
        await this.session.deactivateByStaffExtId(deactivation.staffExtId);
        const related = await this.deactivateRelatedIdentities({
          personExtId: deactivation.personExtId,
          expertExtIds: deactivation.expertExtIds,
          wecomUserids: deactivation.wecomUserids,
        });
        storeStaffDeactivated = related.storeStaffCount;
        employeeDeactivated = related.employeeCount;
      } catch (err) {
        const message = (err as Error).message;
        await this.prisma.itemcodeEvent.update({
          where: { id: rowId },
          data: { status: 'FAILED', processError: message.slice(0, 1000) },
        });
        throw err; // 500 → 中台退避重发（停用幂等，updateMany 天然可重入）
      }
      await this.prisma.itemcodeEvent.update({
        where: { id: rowId },
        data: { status: 'PROCESSED', processedAt: new Date() },
      });
      this.logger.log(
        `itemcode 事件处理完成: eventId=${event.eventId} type=${event.type} → DEACTIVATED storeStaff=${storeStaffDeactivated} employee=${employeeDeactivated}`,
      );
      return { status: 'processed', outcome: 'DEACTIVATED' };
    }

    // D5-A 员工积分直处理（不走规则表）：按 credentialId 幂等入账/扣回。
    // 幂等冲突（同凭证重投）跳过并记 skip outcome（PROCESSED，审计可见）；
    // 负 amount 落 REVOKE 负流水允许（不拒负）；载荷不合规进死信（终态 4xx）。
    if (event.type === OUTBOX_EVENT_TYPES.STAFF_POINTS_CHANGED) {
      const parsedPoints = StaffPointsChangedPayloadSchema.safeParse(parsedPayload.data);
      if (!parsedPoints.success) {
        const issue = parsedPoints.error.issues[0];
        return this.deadLetter(
          event,
          `员工积分事件载荷不符合契约：${issue?.path.join('.') ?? 'payload'} ${issue?.message ?? 'unknown'}`,
          rowId,
        );
      }
      try {
        const credit = await this.points.creditFromEvent(parsedPoints.data);
        await this.prisma.itemcodeEvent.update({
          where: { id: rowId },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        const outcome =
          credit.status === 'credited' ? 'POINTS_CREDITED' : `POINTS_SKIPPED:${credit.reason}`;
        this.logger.log(
          `itemcode 事件处理完成: eventId=${event.eventId} type=${event.type} → ${outcome}`,
        );
        return { status: 'processed', outcome };
      } catch (err) {
        const message = (err as Error).message;
        await this.prisma.itemcodeEvent.update({
          where: { id: rowId },
          data: { status: 'FAILED', processError: message.slice(0, 1000) },
        });
        this.logger.error(`员工积分事件入账失败 eventId=${event.eventId}: ${message}`);
        throw err; // 500 → 中台退避重发（入账按 credentialId 幂等，可重入）
      }
    }

    // P1 组织人员主数据投影（mono 唯一真理源）：employees 投影 upsert + 美容师同步 + 配对直连，
    // 不走规则表。revision 幂等由 OrgProjectionService 处理；载荷不合规进死信。
    if (event.type === ORG_PROJECTION_EVENT_TYPE) {
      const parsedProjection = OrgProjectionPayloadSchema.safeParse(parsedPayload.data);
      if (!parsedProjection.success) {
        const issue = parsedProjection.error.issues[0];
        return this.deadLetter(
          event,
          `org.projection 载荷不符合契约：${issue?.path.join('.') ?? 'payload'} ${issue?.message ?? 'unknown'}`,
          rowId,
        );
      }
      try {
        const applied = await this.orgProjection.applyProjection(parsedProjection.data);
        await this.prisma.itemcodeEvent.update({
          where: { id: rowId },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
        const outcome = applied.skipped
          ? `ORG_PROJECTION_SKIPPED:${applied.skipped}`
          : 'ORG_PROJECTION_APPLIED';
        this.logger.log(
          `itemcode 事件处理完成: eventId=${event.eventId} type=${event.type} → ${outcome}`,
        );
        return { status: 'processed', outcome };
      } catch (err) {
        const message = (err as Error).message;
        await this.prisma.itemcodeEvent.update({
          where: { id: rowId },
          data: { status: 'FAILED', processError: message.slice(0, 1000) },
        });
        this.logger.error(`org.projection 处理失败 eventId=${event.eventId}: ${message}`);
        throw err; // 500 → 中台退避重发（按 revision 幂等，可重入）
      }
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
        where: { id: rowId },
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
        where: { id: rowId },
        data: { status: 'FAILED', processError: message.slice(0, 1000) },
      });
      this.logger.error(`itemcode 事件处理失败 eventId=${event.eventId}: ${message}`);
      throw err; // 500 → 中台退避重发（幂等）
    }
  }

  /**
   * 停用事件扩展键：同步停用关联 StoreStaff / Employee（updateMany 幂等，只更新仍 active 的行）。
   * 只改 isActive，不触碰 ChannelBinding / Contact.owner / AdvisorAssignment / CopilotTask / 分账 / 积分。
   */
  private async deactivateRelatedIdentities(input: {
    personExtId?: number;
    expertExtIds?: number[];
    wecomUserids?: string[];
  }): Promise<{ storeStaffCount: number; employeeCount: number }> {
    let storeStaffCount = 0;
    let employeeCount = 0;

    const storeStaffOr: Prisma.StoreStaffWhereInput[] = [];
    if (input.expertExtIds?.length) {
      storeStaffOr.push({ externalId: { in: input.expertExtIds } });
    }
    if (input.personExtId != null) {
      storeStaffOr.push({ personExtId: input.personExtId });
    }
    if (storeStaffOr.length > 0) {
      const res = await this.prisma.storeStaff.updateMany({
        where: { isActive: true, OR: storeStaffOr },
        data: { isActive: false },
      });
      storeStaffCount = res.count;
    }

    const employeeOr: Prisma.EmployeeWhereInput[] = [];
    if (input.wecomUserids?.length) {
      employeeOr.push({ wecomUserid: { in: input.wecomUserids } });
    }
    if (input.personExtId != null) {
      employeeOr.push({ personExtId: input.personExtId });
    }
    if (employeeOr.length > 0) {
      const res = await this.prisma.employee.updateMany({
        where: { isActive: true, OR: employeeOr },
        data: { isActive: false },
      });
      employeeCount = res.count;
    }

    if (storeStaffCount > 0 || employeeCount > 0) {
      this.logger.warn(
        `staff.deactivated 同步停用关联身份: storeStaff=${storeStaffCount} employee=${employeeCount}（不自动迁移客户/任务/绑定，请走管理端离职交接）`,
      );
    }
    return { storeStaffCount, employeeCount };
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
