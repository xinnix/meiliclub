import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import {
  getEventTypeDef,
  normalizeItemcodePayload,
  ORG_PROJECTION_EVENT_TYPE,
  OrgProjectionPayloadSchema,
  OUTBOX_EVENT_TYPES,
  StaffDeactivatedPayloadSchema,
  type ItemcodeEventPayload,
  type ItemcodeInboundEvent,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from '../../wecom/services/wecom-api.service';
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
   * staff.deactivated 直处理载荷（契约键表 CUSTOMER_EVENT_PAYLOAD_CONTRACT；shared SSOT
   * StaffDeactivatedPayloadSchema）：staffExtId 可选，与 personExtId / expertExtIds 非空 /
   * wecomUserids 非空至少一项（全无判非法进死信）。旧载荷（仅 staffExtId）行为不变。
   */
  private readonly staffDeactivatedSchema = StaffDeactivatedPayloadSchema;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: StaffTaskRulesService,
    private readonly session: StaffSessionService,
    private readonly points: StaffPointsService,
    private readonly orgProjection: OrgProjectionService,
    private readonly settings: SettingsService,
    private readonly wecomApiService: WecomApiService,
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

    // M3-R staff.deactivated 直处理（不走规则表）：有 staffExtId 时按 staffExtId 标停用 +
    // 清 60 秒影子缓存（即时失效）+ exchange 侧停用拒绝（StaffSessionService）；无 staffExtId
    // 时（纯 admin/expert 无 staff_staff 的人员离职）跳过 StaffAccount 停用，仅停用关联身份。
    // 载荷带扩展键时同步停用关联 StoreStaff / Employee（只停用身份，
    // 不迁移 ChannelBinding/Contact/AdvisorAssignment/CopilotTask/分账/积分，
    // 迁移仍由管理端离职交接人工执行）；停用 Employee 后 best-effort 清理其企微个人码（emp_/ap_）。
    // 载荷解析失败进死信并写明原因（终态 4xx，中台不重试）。
    if (event.type === OUTBOX_EVENT_TYPES.STAFF_DEACTIVATED) {
      const parsedDeactivation = this.staffDeactivatedSchema.safeParse(parsedPayload.data);
      if (!parsedDeactivation.success) {
        return this.deadLetter(
          event,
          `停用事件载荷不合法：${parsedDeactivation.error.issues[0]?.message ?? 'unknown'}`,
          rowId,
        );
      }
      const deactivation = parsedDeactivation.data;
      let storeStaffDeactivated = 0;
      let employeeDeactivated = 0;
      let personalLiveCodesDisabled = 0;
      try {
        if (deactivation.staffExtId != null) {
          await this.session.deactivateByStaffExtId(deactivation.staffExtId);
        }
        const related = await this.deactivateRelatedIdentities({
          personExtId: deactivation.personExtId,
          expertExtIds: deactivation.expertExtIds,
          wecomUserids: deactivation.wecomUserids,
        });
        storeStaffDeactivated = related.storeStaffCount;
        employeeDeactivated = related.employeeCount;
        // best-effort：内部吞错只 warn，绝不影响事件处理结果
        personalLiveCodesDisabled = await this.cleanupEmployeePersonalLiveCodes(
          related.deactivatedWecomUserids,
        );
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
        `itemcode 事件处理完成: eventId=${event.eventId} type=${event.type} → DEACTIVATED staffExtId=${deactivation.staffExtId ?? '-'} storeStaff=${storeStaffDeactivated} employee=${employeeDeactivated} personalLiveCodes=${personalLiveCodesDisabled}`,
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
   * 返回本轮新停用的 Employee 的 wecomUserid 列表，供个人活码清理使用。
   */
  private async deactivateRelatedIdentities(input: {
    personExtId?: number;
    expertExtIds?: number[];
    wecomUserids?: string[];
  }): Promise<{
    storeStaffCount: number;
    employeeCount: number;
    deactivatedWecomUserids: string[];
  }> {
    let storeStaffCount = 0;
    let employeeCount = 0;
    let deactivatedWecomUserids: string[] = [];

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
      // 先取即将停用的 Employee（带 wecomUserid），再 updateMany（幂等重放时已停用行不再命中 → 不重复清理）
      const targets = await this.prisma.employee.findMany({
        where: { isActive: true, OR: employeeOr },
        select: { wecomUserid: true },
      });
      const res = await this.prisma.employee.updateMany({
        where: { isActive: true, OR: employeeOr },
        data: { isActive: false },
      });
      employeeCount = res.count;
      deactivatedWecomUserids = targets.map((t) => t.wecomUserid);
    }

    if (storeStaffCount > 0 || employeeCount > 0) {
      this.logger.warn(
        `staff.deactivated 同步停用关联身份: storeStaff=${storeStaffCount} employee=${employeeCount}（不自动迁移客户/任务/绑定，请走管理端离职交接）`,
      );
    }
    return { storeStaffCount, employeeCount, deactivatedWecomUserids };
  }

  /**
   * 停用 Employee 后清理其企微个人「联系我」活码（best-effort，不抛错、不影响事件处理结果）：
   * - 只匹配 state 以 emp_ / ap_ 开头的个人码（lc_/kf_ 等门店/企微活码不动）、
   *   memberUserids 含该成员、status=ACTIVE；
   * - 逐一调 delContactWay 删企微侧配置，成功后 LiveCode.status 置 DISABLED；
   * - 企微凭据缺失 / 无 configId / mock 形态 configId（seed、测试/演示假 id）跳过企微调用，
   *   仅本地停用（对齐 LiveCodeService.setStatus 降级口径）；
   * - 删除失败只 warn 并保留 ACTIVE，不抛错、不阻断事件；
   * - 不清 Employee.contactWayConfigId / pluginConfigId / qrUrl（保留审计/回查）。
   */
  private async cleanupEmployeePersonalLiveCodes(wecomUserids: string[]): Promise<number> {
    const userids = [
      ...new Set(wecomUserids.filter((id) => typeof id === 'string' && id.trim().length > 0)),
    ];
    if (userids.length === 0) return 0;

    let disabled = 0;
    try {
      const corpId = this.settings.get('WX_WORK_CORP_ID') ?? '';
      const secret = this.settings.get('WX_WORK_SECRET') ?? '';
      const hasCredential = Boolean(corpId && secret);
      let accessToken: string | null = null;

      for (const userid of userids) {
        const codes = await this.prisma.liveCode.findMany({
          where: {
            status: 'ACTIVE',
            memberUserids: { array_contains: [userid] },
            OR: [{ state: { startsWith: 'emp_' } }, { state: { startsWith: 'ap_' } }],
          },
          select: { id: true, state: true, contactWayConfigId: true },
        });
        for (const code of codes) {
          const configId = code.contactWayConfigId ?? '';
          // 无凭据 / 无 configId / mock 假 id → 跳过企微 API，仅本地停用（防 41044 与本地开发报错）
          if (!hasCredential || !configId || configId.startsWith('mock_')) {
            const reason = !hasCredential
              ? '企微凭据未配置'
              : !configId
                ? '无 config_id'
                : 'mock config_id';
            this.logger.warn(
              `离职员工个人活码跳过企微删除（${reason}），仅本地停用: userid=${userid} state=${code.state} config_id=${configId || '-'}`,
            );
            await this.prisma.liveCode.update({
              where: { id: code.id },
              data: { status: 'DISABLED' },
            });
            disabled++;
            continue;
          }
          try {
            accessToken ??= await this.wecomApiService.getAccessToken(corpId, secret);
            await this.wecomApiService.delContactWay(accessToken, configId);
            await this.prisma.liveCode.update({
              where: { id: code.id },
              data: { status: 'DISABLED' },
            });
            disabled++;
          } catch (err) {
            this.logger.warn(
              `离职员工个人活码删除失败（保留 ACTIVE，不阻断事件）: userid=${userid} state=${code.state} config_id=${configId}: ${(err as Error).message}`,
            );
          }
        }
      }
    } catch (err) {
      this.logger.warn(`离职员工个人活码清理异常（不影响停用结果）: ${(err as Error).message}`);
    }
    if (disabled > 0) {
      this.logger.log(
        `离职员工个人活码清理完成: userids=${userids.join(',')} disabled=${disabled}`,
      );
    }
    return disabled;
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
