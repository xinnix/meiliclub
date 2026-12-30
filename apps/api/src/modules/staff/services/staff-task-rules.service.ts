import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Prisma } from '@meiliclub/database';
import {
  OUTBOX_EVENT_TYPES,
  STAFF_LOCAL_RULE_EVENTS,
  STAFF_TASK_RULE_DEFS,
  renderScenarioTemplate,
  sanitizeCustomerName,
  scrubWechatPlaceholder,
  stripCustomerPhone,
  type ItemcodeEventPayload,
  type StaffTaskRuleDef,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { EventService, EVENT_RECEIVED } from '../../event/services/event.service';

/** M3-R 走规则表的顾客类入站事件（staff.deactivated 由收件箱直处理，不经此） */
const CUSTOMER_RULE_EVENTS = [
  OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED,
  OUTBOX_EVENT_TYPES.CUSTOMER_POINTS_CLAIMED_FIRST,
  OUTBOX_EVENT_TYPES.PERFORMANCE_REGISTERED,
  OUTBOX_EVENT_TYPES.PERFORMANCE_WINDOW_EXPIRING,
] as const;

function isCustomerRuleEvent(type: string): boolean {
  return (CUSTOMER_RULE_EVENTS as readonly string[]).includes(type);
}

/** 登记表行（DB 运营可改启停/延迟/标题/派给谁）；逻辑与白名单恒在代码 */
interface RuleRow {
  eventType: string;
  enabled: boolean;
  delayMinutes: number;
  titleTemplate: string;
  assignTo: string;
}

export interface RuleEventInput {
  type: string;
  /** 幂等源：ITEMCODE_EVENT=事件 id；MALL_EVENT=商城 events.id */
  sourceType: 'ITEMCODE_EVENT' | 'MALL_EVENT';
  sourceId: string;
  payload: ItemcodeEventPayload;
  /** 商城本地事件的顾客身份（货事件无；顾客事件由 phone 解析富化） */
  userId?: string | null;
  contactId?: string | null;
  occurredAt: Date;
}

export interface RuleOutcome {
  matched: boolean;
  action: 'CREATE' | 'CLOSE' | 'SKIPPED' | 'UNKNOWN';
  taskId?: string;
  closedCount?: number;
  reason?: string;
}

/** 标题模板变量（来自事件载荷 + 兜底文案，不进模型上下文） */
function templateVars(p: ItemcodeEventPayload): Record<string, string | null | undefined> {
  return {
    // 顾客有真名展示真名；空名 / wx_ 占位（微信静默注册 username）一律回落「顾客」
    customerName: sanitizeCustomerName(p.customerName) ?? '顾客',
    productName: p.productName ?? '商品',
    storeName: p.storeName ?? '门店',
    transferNo: p.transferNo ?? strOrNull(p.transferId),
    exceptionNo: p.exceptionNo ?? strOrNull(p.exceptionId),
    returnNo: p.returnNo ?? strOrNull(p.returnId),
    warningNo: p.warningNo ?? strOrNull(p.warningId),
    warningKind: p.warningKind,
    orderNo: p.orderNo ?? strOrNull(p.orderId),
    expiryDate: p.expiryDate,
  };
}

/** id 展示兜底：id 键归一化后恒为 string，兼容 union 放宽的容错路径 */
function strOrNull(v: unknown): string | undefined {
  return v == null ? undefined : String(v);
}

/** 关单键：CLOSE 规则按稳定 id 匹配任务的 subjectRef（同一单的多个事实收敛到同一键）。
 * M3-P0 契约修复：只取 id 键（收件箱已归一化成 string），单号仅进标题展示——
 * id 与单号双键并存时按族取其一，避免 create 用单号、close 用 id 各说各话。
 * mono 异常无独立单号，异常族与流转单族共用 transferId。
 * M3-R：本地规则事件族收敛 orderId（发货跟进）/ reportId（测肤回访）。 */
function subjectRefOf(p: ItemcodeEventPayload): string | null {
  const raw = p.transferId ?? p.exceptionId ?? p.returnId ?? p.warningId ?? p.orderId ?? p.reportId;
  return raw != null ? String(raw) : null;
}

interface Assignment {
  assignTo: string;
  staffAccountId: string | null;
  beauticianExternalId: number | null;
  dealerExternalId: number | null;
  dealerPath: Prisma.InputJsonValue | typeof Prisma.JsonNull;
  storeId: string | null;
}

/**
 * 登记式规则引擎（D1 / 拆分方案 §4.3）：
 *
 * - 事件白名单 = 代码里的 STAFF_TASK_RULE_DEFS，不是数据库里可增删的通用规则；
 * - DB 表 staff_task_rules 只管启停/延迟分钟/标题模板/派给谁（运营可改）；
 * - 派给谁解析优先级恒为「美容师 → 门店」：美容师外部 id 优先，回落门店/经销商范围标记；
 * - 顾客两条吃商城本地事件（@OnEvent(EVENT_RECEIVED)），无需等 mono D3；
 * - 货事件由收件箱调用 process()，等 mono 事件到达即生效；
 * - 同一事件不重复建任务：sourceType+sourceId+taskType 三元唯一，P2002 静默跳过；
 * - 延迟分钟落在 triggerAt（早报/今日待办据此浮现）。
 *
 * 监听器整体吞异常：事件打点绝不因规则失败炸回主链路（marketing-engine 同款）。
 */
@Injectable()
export class StaffTaskRulesService {
  private readonly logger = new Logger(StaffTaskRulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventService: EventService,
  ) {}

  /**
   * 商城本地事件（coupon.store_visit_claimed / order.store_visit_fulfilled）立即生效。
   * 只订阅这两条：货事件由收件箱直接调 process()，且顾客事件流镜像 emit 会再次广播
   * EVENT_RECEIVED，若不收窄会重复建任务（幂等键换成 MALL_EVENT 后仍会重复）。
   */
  @OnEvent(EVENT_RECEIVED, { async: true })
  async onLocalEvent(event: {
    id: string;
    type: string;
    payload: unknown;
    userId?: string | null;
    contactId?: string | null;
    occurredAt: Date;
  }): Promise<void> {
    if (!(STAFF_LOCAL_RULE_EVENTS as readonly string[]).includes(event.type)) return;
    try {
      await this.process({
        type: event.type,
        sourceType: 'MALL_EVENT',
        sourceId: event.id,
        payload: (event.payload ?? {}) as ItemcodeEventPayload,
        userId: event.userId,
        contactId: event.contactId,
        occurredAt: event.occurredAt ?? new Date(),
      });
    } catch (err) {
      this.logger.warn(
        `[staff-rules] 本地事件规则失败 type=${event.type} event=${event.id}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * 商城本地事件载荷 → 规则载荷：从 Store/StoreStaff/User 解析
   * 门店（dealerExternalId/dealerPath/storeId）与美容师外部 id（拆分方案 §4.3 顾客任务）。
   * 只补缺失字段（货事件已带范围标记时不覆盖）；查询失败只记日志不阻断。
   * 在 process() 内执行，保证任何调用方（含 @OnEvent 与 spec 直调）都得到一致的解析结果。
   */
  private async enrichLocalPayload(
    payload: ItemcodeEventPayload,
    userId?: string | null,
  ): Promise<ItemcodeEventPayload> {
    const raw = payload as unknown as Record<string, unknown>;
    const storeId = typeof raw.storeId === 'string' ? raw.storeId : undefined;
    const storeStaffId = typeof raw.storeStaffId === 'string' ? raw.storeStaffId : undefined;

    if (storeId && payload.dealerExternalId == null) {
      const store = await this.prisma.store
        .findUnique({
          where: { id: storeId },
          select: {
            id: true,
            name: true,
            externalId: true,
            dealer: { select: { externalId: true } },
          },
        })
        .catch(() => null);
      if (store) {
        payload.storeId = store.id;
        payload.storeName = store.name;
        // store.externalId = 一物一码门店经销商 id；回落所属经销商 externalId
        payload.dealerExternalId = store.externalId ?? store.dealer?.externalId ?? undefined;
        if (payload.dealerExternalId != null) {
          payload.dealerPath = [payload.dealerExternalId];
        }
      }
    }
    if (storeStaffId && payload.beauticianExternalId == null) {
      const staff = await this.prisma.storeStaff
        .findUnique({ where: { id: storeStaffId }, select: { externalId: true } })
        .catch(() => null);
      if (staff) payload.beauticianExternalId = staff.externalId;
    }
    // M3-R：本地事件不带门店/美容师（测肤回访/发货跟进）时按 userId 查渠道绑定补齐
    // （绑定美容师优先，无则绑定门店；都没有保持空——SHIPMENT_FOLLOWUP 按未绑定门控跳过）
    if (userId && payload.beauticianExternalId == null && !payload.storeId) {
      await this.applyUserBinding(payload, userId);
    }
    // 顾客称呼快照：已有真名不覆盖；空名或 wx_ 占位按 User 昵称 → 企微 Contact 昵称 → 非占位 username 回落
    const existingName = sanitizeCustomerName(payload.customerName);
    if (existingName) {
      payload.customerName = existingName;
    } else if (userId) {
      payload.customerName = await this.resolveUserDisplayName(userId);
    } else {
      payload.customerName = undefined;
    }
    return payload;
  }

  /**
   * userId → 顾客展示称呼：User 昵称 → 最近活跃 Contact 企微昵称 → 非占位 username；
   * 全空 / 仅 wx_ 占位时返回 undefined（模板回落「顾客」，绝不露出微信原始 id）。
   */
  private async resolveUserDisplayName(userId: string): Promise<string | undefined> {
    const user = await this.prisma.user
      .findUnique({
        where: { id: userId },
        select: {
          nickname: true,
          username: true,
          contacts: {
            select: { nickname: true },
            orderBy: { lastActiveAt: 'desc' },
            take: 1,
          },
        },
      })
      .catch(() => null);
    if (!user) return undefined;
    return (
      sanitizeCustomerName(user.nickname) ??
      sanitizeCustomerName(user.contacts?.[0]?.nickname) ??
      sanitizeCustomerName(user.username)
    );
  }

  /** 收件箱调用：入站事件规范化 → 跑规则（同事件多规则逐一执行）→ 顾客事件流另写一份 */
  async process(input: RuleEventInput): Promise<RuleOutcome> {
    // 商城本地事件在入口统一解析门店/美容师范围（直接调用 process 也一致）
    const payload =
      input.sourceType === 'MALL_EVENT'
        ? await this.enrichLocalPayload({ ...input.payload }, input.userId)
        : input.payload;
    let event: RuleEventInput = { ...input, payload };

    // M3-R 顾客类入站事件：phone→User 唯一解析 + 渠道绑定富化（美容师/门店）
    if (input.sourceType === 'ITEMCODE_EVENT' && isCustomerRuleEvent(event.type)) {
      event = await this.enrichCustomerEvent(event);
    }

    // M3-R：同事件多规则（核销领分 → 售后回访 + 复购提醒），逐条执行
    const defs = STAFF_TASK_RULE_DEFS.filter((d) => d.eventType === event.type);
    if (defs.length === 0)
      return { matched: false, action: 'UNKNOWN', reason: '事件类型不在白名单' };

    const outcomes: RuleOutcome[] = [];
    for (const def of defs) {
      // 复合键查行。CLOSE 规则 taskType 为 NULL：Prisma 复合唯一输入不接受 null
      // （PrismaClientValidationError），NULL 行走 findFirst，唯一性由
      // staff_task_rules_event_type_close_key partial 索引（task_type IS NULL）兜底。
      const row = await (
        def.taskType == null
          ? this.prisma.staffTaskRule.findFirst({
              where: { eventType: def.eventType, taskType: null },
            })
          : this.prisma.staffTaskRule.findUnique({
              where: {
                eventType_taskType: {
                  eventType: def.eventType,
                  taskType: def.taskType as never,
                },
              },
            })
      ).catch(() => null);
      if (row && !row.enabled) {
        outcomes.push({ matched: true, action: 'SKIPPED', reason: '规则已停用' });
        continue;
      }
      const rule: RuleRow = {
        eventType: def.eventType,
        enabled: true,
        delayMinutes: row?.delayMinutes ?? def.delayMinutes,
        titleTemplate: row?.titleTemplate ?? def.titleTemplate,
        assignTo: row?.assignTo ?? def.assignTo,
      };
      outcomes.push(
        def.action === 'CLOSE'
          ? await this.closeTasks(def, event)
          : await this.createTask(def, rule, event),
      );
    }

    // 拆分方案 §4.4：顾客相关的入站事件另写一份进商城顾客事件流（货事件不进）。
    // 商城本地事件本来就在 events 表里，不重复写。解析到 userId 才镜像（phone 解析不到照建任务但镜像跳过）。
    if (input.sourceType === 'ITEMCODE_EVENT' && (event.userId || input.payload.userId)) {
      void this.eventService
        .emit({
          type: input.type,
          source: 'itemcode',
          userId: event.userId ?? input.payload.userId ?? undefined,
          payload: input.payload as unknown as Record<string, unknown>,
          dedupeKey: `staff-rule:${input.sourceType}:${input.sourceId}`,
          occurredAt: input.occurredAt,
        })
        .catch(() => undefined);
    }

    return (
      outcomes.find((o) => o.action === 'CREATE') ??
      outcomes.find((o) => o.action === 'CLOSE') ??
      outcomes.find((o) => o.action === 'SKIPPED') ?? {
        matched: true,
        action: 'SKIPPED',
        reason: '规则已停用',
      }
    );
  }

  /**
   * M3-R 顾客类入站事件富化：
   * 1. phone → 商城 User 唯一解析（0 条或多条不猜：任务照建但无 userId、镜像跳过）；
   * 2. 解析到 userId 时查 ACTIVE 渠道绑定，补美容师外部 id 与门店（绑定优先于码归属范围）；
   * 3. 顾客名快照进 customerName（标题模板用，不进手机号）。
   */
  private async enrichCustomerEvent(event: RuleEventInput): Promise<RuleEventInput> {
    const payload = event.payload;
    const raw = payload as unknown as Record<string, unknown>;
    const phone = typeof raw.phone === 'string' && raw.phone ? raw.phone : undefined;
    let userId = event.userId ?? null;
    let customerName: string | undefined;
    let lookedUpByName = false;

    if (!userId && phone) {
      const users = await this.prisma.user
        .findMany({
          where: { phone, deletedAt: null },
          select: {
            id: true,
            nickname: true,
            username: true,
            contacts: {
              select: { nickname: true },
              orderBy: { lastActiveAt: 'desc' },
              take: 1,
            },
          },
          take: 2,
        })
        .catch(() => []);
      if (users.length === 1) {
        userId = users[0].id;
        lookedUpByName = true;
        customerName =
          sanitizeCustomerName(users[0].nickname) ??
          sanitizeCustomerName(users[0].contacts?.[0]?.nickname) ??
          sanitizeCustomerName(users[0].username);
      }
      // 0 条或多条：不猜。任务走事件自带范围标记（dealerExternalId），镜像跳过。
    }

    if (userId && payload.beauticianExternalId == null) {
      await this.applyUserBinding(payload, userId);
    }
    // 顾客称呼净化：事件载荷里的 wx_ 占位不保留，按解析结果回落（全空 → undefined，模板兜底「顾客」）
    let resolvedName = sanitizeCustomerName(payload.customerName) ?? customerName;
    if (!resolvedName && userId && !lookedUpByName) {
      resolvedName = await this.resolveUserDisplayName(userId);
    }
    payload.customerName = resolvedName;
    return { ...event, userId };
  }

  /** userId → ACTIVE 渠道绑定：美容师槽位 → beauticianExternalId；门店槽位 → storeId/dealerExternalId */
  private async applyUserBinding(payload: ItemcodeEventPayload, userId: string): Promise<void> {
    const binding = await this.prisma.channelBinding
      .findFirst({
        where: { userId, status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        include: {
          storeStaff: { select: { externalId: true } },
          store: {
            select: { id: true, externalId: true, dealer: { select: { externalId: true } } },
          },
        },
      })
      .catch(() => null);
    if (!binding) return;
    if (binding.storeStaffId && binding.storeStaff) {
      payload.beauticianExternalId = binding.storeStaff.externalId;
    }
    if (binding.storeId && binding.store) {
      payload.storeId = binding.store.id;
      const ext = binding.store.externalId ?? binding.store.dealer?.externalId;
      if (ext != null) {
        payload.dealerExternalId = ext;
        payload.dealerPath = [ext];
      }
    }
  }

  /** CREATE：建任务（幂等键 sourceType+sourceId+taskType） */
  private async createTask(
    def: StaffTaskRuleDef,
    rule: RuleRow,
    input: RuleEventInput,
  ): Promise<RuleOutcome> {
    const p = input.payload;
    const title =
      scrubWechatPlaceholder(renderScenarioTemplate(rule.titleTemplate, templateVars(p))) ||
      def.name;
    const triggerAt = new Date(input.occurredAt.getTime() + rule.delayMinutes * 60_000);
    const scope = await this.resolveAssignment(rule.assignTo, p);
    const ref = subjectRefOf(p);

    // 发货后跟进前置：顾客已绑定门店（无绑定 SKIPPED，拆分方案 §4.3 顾客规则表）
    if (def.taskType === 'SHIPMENT_FOLLOWUP' && !scope.storeId) {
      return { matched: true, action: 'SKIPPED', reason: '顾客未绑定门店，跳过发货跟进' };
    }

    // 即将自动收货：同一单已有待收货任务时升级它，不新建（拆分方案 §4.3）
    if (def.taskType === 'RECEIVE_AUTO_SOON' && ref) {
      const existing = await this.prisma.copilotTask.findFirst({
        where: {
          surface: 'STAFFAPP',
          subjectType: 'TRANSFER',
          subjectRef: ref,
          taskType: { in: ['RECEIVE_PENDING', 'RECEIVE_AUTO_SOON'] },
          status: 'PENDING',
        },
        orderBy: { createdAt: 'asc' },
      });
      if (existing) {
        await this.prisma.copilotTask.update({
          where: { id: existing.id },
          data: {
            title,
            taskType: 'RECEIVE_AUTO_SOON',
            priority: Math.max(existing.priority, def.priority),
          },
        });
        return {
          matched: true,
          action: 'CREATE',
          taskId: existing.id,
          reason: '升级已有待收货任务',
        };
      }
    }

    let taskType = def.taskType!;
    if (def.taskType === 'STOCK_WARNING' && p.warningKind === 'MIXED_SELL') {
      taskType = 'STOCK_MIXED_CHECK';
      // 窜货核查改派总部：HQ 不落经销商范围标记（总部全辖区可见）
      Object.assign(scope, await this.resolveAssignment('HQ', p));
    }

    // 库存预警：同一经销商同一产品只留一条（拆分方案 §4.3）；
    // 缺 productName（如窜货预警不带产品）时按 warningId 去重 = 每条预警一个任务
    let subjectRef = ref;
    if (taskType === 'STOCK_WARNING' || taskType === 'STOCK_MIXED_CHECK') {
      subjectRef = `${p.dealerExternalId ?? 'hq'}:${p.productName ?? p.warningId ?? ''}`;
      const existing = await this.prisma.copilotTask.findFirst({
        where: { surface: 'STAFFAPP', subjectRef, taskType, status: 'PENDING' },
      });
      if (existing) {
        return { matched: true, action: 'SKIPPED', reason: '同一经销商同一产品已有预警任务' };
      }
    }

    const result = await this.insertTask(def, rule, input, {
      taskType,
      title,
      triggerAt,
      subjectRef,
      ...scope,
    });

    // 质量问题：退货登记另加一条「退回上级」（不同 taskType → 三元唯一各自生效）
    if (def.taskType === 'RETURN_VISIT' && p.qualityIssue) {
      await this.insertTask(def, rule, input, {
        taskType: 'RETURN_ESCALATION',
        title: `${title}（退回上级）`,
        triggerAt,
        subjectRef: ref ? `${ref}:ESCALATION` : null,
        ...scope,
        assignTo: 'HQ',
      });
    }
    return result;
  }

  private async insertTask(
    def: StaffTaskRuleDef,
    rule: RuleRow,
    input: RuleEventInput,
    opts: {
      taskType: string;
      title: string;
      triggerAt: Date;
      subjectRef: string | null;
      assignTo: string;
      staffAccountId: string | null;
      beauticianExternalId: number | null;
      dealerExternalId: number | null;
      dealerPath: Prisma.InputJsonValue | typeof Prisma.JsonNull;
      storeId: string | null;
    },
  ): Promise<RuleOutcome> {
    const p = input.payload;
    const data: Prisma.CopilotTaskUncheckedCreateInput = {
      surface: 'STAFFAPP',
      taskType: opts.taskType as Prisma.CopilotTaskUncheckedCreateInput['taskType'],
      status: 'PENDING',
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      title: opts.title,
      triggerAt: opts.triggerAt,
      subjectType: def.subjectType,
      subjectRef: opts.subjectRef,
      priority: def.priority,
      actionKey: def.actionKey ?? null,
      // 手机号红线：任务 payload 剥明文 phone/guidePhone（收件箱落库与 events 镜像存原载荷）
      payload: {
        ...stripCustomerPhone(p),
        ruleEventType: def.eventType,
        assignTo: opts.assignTo,
      } as Prisma.InputJsonValue,
      contactId: input.contactId ?? null,
      userId: input.userId ?? p.userId ?? null,
      staffAccountId: opts.staffAccountId,
      beauticianExternalId: opts.beauticianExternalId,
      dealerExternalId: opts.dealerExternalId,
      dealerPath: opts.dealerPath,
      storeId: opts.storeId,
    };
    try {
      const task = await this.prisma.copilotTask.create({ data });
      return { matched: true, action: 'CREATE', taskId: task.id };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.copilotTask.findFirst({
          where: {
            sourceType: input.sourceType,
            sourceId: input.sourceId,
            taskType: data.taskType,
          },
          select: { id: true },
        });
        return {
          matched: true,
          action: 'SKIPPED',
          taskId: existing?.id,
          reason: '同一事件已建任务（幂等跳过）',
        };
      }
      throw err;
    }
  }

  /** CLOSE：按关单键关闭该单未完成任务（货的事实关闭，拆分方案 §4.3） */
  private async closeTasks(def: StaffTaskRuleDef, input: RuleEventInput): Promise<RuleOutcome> {
    // 异常处理完成门控：mono 多轮补差会多次发 exception_resolved（resolvedAll=false），
    // 只在全部补齐（resolvedAll=true）时关任务，部分解决保持待处理
    if (
      def.eventType === OUTBOX_EVENT_TYPES.TRANSFER_EXCEPTION_RESOLVED &&
      input.payload.resolvedAll !== true
    ) {
      return { matched: true, action: 'SKIPPED', reason: '异常未全部解决（resolvedAll=false）' };
    }
    const ref = subjectRefOf(input.payload);
    if (!ref) return { matched: true, action: 'SKIPPED', reason: '缺关单键，跳过关闭' };
    const { count } = await this.prisma.copilotTask.updateMany({
      where: {
        surface: 'STAFFAPP',
        subjectRef: ref,
        taskType: { in: def.closeTaskTypes ?? [] },
        status: 'PENDING',
      },
      data: { status: 'CLOSED', doneAt: new Date(), handledBy: `itemcode:${input.type}` },
    });
    return { matched: true, action: 'CLOSE', closedCount: count };
  }

  /**
   * 派给谁（STORE/EXPERT/DEALER/HQ/GUIDE），解析优先级「美容师 → 门店」：
   * 美容师外部 id 命中则优先指派；否则回落门店/经销商范围标记。HQ 不落范围标记。
   * M3-R GUIDE：按 payload.guideExtId（mono user_guide.id）匹配 staff_accounts
   * 的 guide 身份 → staffAccountId；匹配不到回落事件范围标记（业绩事实的门店）。
   */
  private async resolveAssignment(assignTo: string, p: ItemcodeEventPayload): Promise<Assignment> {
    const beautician = p.beauticianExternalId ?? null;
    const staffAccountId = p.staffAccountId ?? null;
    if (assignTo === 'HQ') {
      return {
        assignTo,
        staffAccountId,
        beauticianExternalId: beautician,
        dealerExternalId: null,
        dealerPath: Prisma.JsonNull,
        storeId: null,
      };
    }
    if (assignTo === 'GUIDE') {
      if (p.guideExtId != null) {
        const account = await this.prisma.staffAccount
          .findFirst({
            where: {
              identities: { array_contains: [{ type: 'guide', extId: p.guideExtId }] },
              isActive: true,
            },
            select: { id: true },
          })
          .catch(() => null);
        if (account) {
          return {
            assignTo,
            staffAccountId: account.id,
            beauticianExternalId: null,
            dealerExternalId: p.dealerExternalId ?? null,
            dealerPath: (p.dealerPath as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
            storeId: p.storeId ?? null,
          };
        }
        this.logger.warn(
          `[staff-rules] guideExtId=${p.guideExtId} 未匹配到员工会话（guide 身份），任务回落门店范围`,
        );
      }
      return {
        assignTo,
        staffAccountId: null,
        beauticianExternalId: null,
        dealerExternalId: p.dealerExternalId ?? null,
        dealerPath: (p.dealerPath as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
        storeId: p.storeId ?? null,
      };
    }
    return {
      assignTo,
      staffAccountId,
      beauticianExternalId: beautician,
      dealerExternalId: p.dealerExternalId ?? null,
      dealerPath: (p.dealerPath as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
      storeId: p.storeId ?? null,
    };
  }
}
