import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import type {
  StaffCompleteTaskInput,
  StaffCreateTaskInput,
  StaffRescheduleTaskInput,
  StaffScriptTaskInput,
  StaffStatsResponse,
  StaffStatsSummary,
  StaffTaskDetail,
  StaffTaskDetailRow,
  StaffTaskListQuery,
  StaffTaskScriptResponse,
  StaffTaskScriptVersion,
  StaffTaskView,
} from '@meiliclub/shared';
import {
  COPILOT_TASK_TYPE_META,
  STAFF_CUSTOMER_TASK_OUTCOMES,
  STAFF_GENERIC_TASK_OUTCOMES,
  STAFF_ORDER_STATUS_LABELS,
  STAFF_ROLE_TASK_MATRIX,
  maskPhone,
  resolveStaffTaskCategory,
  sanitizeCustomerName,
  scrubWechatPlaceholder,
  staffTaskResultOptions,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { StaffAiTextService } from './staff-ai-text.service';
import { StaffTaskScopeService } from './staff-task-scope.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { UserServiceProfileService } from '../../service-desk/services/user-service-profile.service';
import { KfComplianceService } from '../../conversation/services/kf-compliance.service';
import {
  buildItemSummary,
  pickContactFallback,
  resolveCustomerIdentity,
} from './staff-customers.service';
import type { StaffIdentity } from '../staff.tokens';

/** 任务视图（返回给 staffapp，不泄手机号等敏感字段） */
function toView(t: {
  id: string;
  title: string | null;
  taskType: string;
  status: string;
  sourceType: string | null;
  sourceId: string | null;
  subjectType: string;
  subjectRef: string | null;
  priority: number;
  triggerAt: Date;
  doneAt: Date | null;
  outcome: string | null;
  actionKey: string | null;
  actionParams: Prisma.JsonValue | null;
  payload: Prisma.JsonValue | null;
  staffAccountId: string | null;
  beauticianExternalId: number | null;
  dealerExternalId: number | null;
  storeId: string | null;
  userId: string | null;
  contactId: string | null;
}): StaffTaskView {
  return {
    id: t.id,
    title: scrubWechatPlaceholder(t.title),
    taskType: t.taskType,
    taskTypeLabel: COPILOT_TASK_TYPE_META[t.taskType]?.label ?? t.taskType,
    status: t.status,
    sourceType: t.sourceType,
    sourceId: t.sourceId,
    subjectType: t.subjectType,
    subjectRef: t.subjectRef,
    priority: t.priority,
    triggerAt: t.triggerAt.toISOString(),
    doneAt: t.doneAt?.toISOString() ?? null,
    outcome: t.outcome,
    actionKey: t.actionKey,
    actionParams: t.actionParams,
    payload: t.payload,
    staffAccountId: t.staffAccountId,
    beauticianExternalId: t.beauticianExternalId,
    dealerExternalId: t.dealerExternalId,
    storeId: t.storeId,
    userId: t.userId,
    contactId: t.contactId,
  };
}

const TASK_SELECT = {
  id: true,
  title: true,
  taskType: true,
  status: true,
  sourceType: true,
  sourceId: true,
  subjectType: true,
  subjectRef: true,
  priority: true,
  triggerAt: true,
  doneAt: true,
  outcome: true,
  actionKey: true,
  actionParams: true,
  payload: true,
  staffAccountId: true,
  beauticianExternalId: true,
  dealerExternalId: true,
  storeId: true,
  userId: true,
  contactId: true,
} satisfies Prisma.CopilotTaskSelect;

type TaskRow = Prisma.CopilotTaskGetPayload<{ select: typeof TASK_SELECT }>;

/** 话术生成上下文（称呼/门店名/顾客要点文本） */
interface ScriptContext {
  customerName: string | null;
  storeName: string | null;
  context: string | null;
}

/** 按任务类型分化的回访角度（prompt 用；不得一律写「使用感受」，也不拼任务标题） */
const SCRIPT_TYPE_GUIDE: Record<string, string> = {
  RECEPTION_PREP:
    '接待准备：顾客已领取到店券、即将到店。礼貌欢迎到店，提醒预约时段/门店（如已知），提醒到店带上券码核销。',
  AFTERSALE_VISIT:
    '售后回访：关心护理后的使用感受，询问是否有不适或疑问，给出温和、不夸大疗效的建议。',
  NEW_CUSTOMER_VISIT: '新客回访：感谢首次到店/首次体验，询问整体感受与顾虑，建立信任。',
  REPURCHASE_REMIND: '复购提醒：结合产品快用完或护理周期，礼貌提醒补货，不强行推销。',
  REPURCHASE: '复购提醒：结合产品快用完或护理周期，礼貌提醒补货，不强行推销。',
  PERFORMANCE_VISIT: '业绩/服务回访：确认服务已登记，关心近期状态，邀请反馈。',
  SKIN_TEST_VISIT: '测肤回访：邀请顾客解读测肤报告，围绕关注点给出日常护理建议。',
  SHIPMENT_FOLLOWUP: '发货后跟进：告知已发货，提醒查收物流与核对商品，询问物流或使用问题。',
  RETURN_VISIT: '退货回访：确认退货进度与原因，安抚情绪并感谢理解。',
  FOLLOW_UP: '通用跟进：礼貌问候，确认近期情况，表达随时提供帮助。',
  DEFAULT: '通用跟进：礼貌问候，确认近期情况，表达随时提供帮助。',
};

const WARNING_KIND_LABELS: Record<string, string> = {
  LOW: '低库存',
  HIGH: '高库存',
  MIXED_SELL: '窜货',
};

function nonEmptyText(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function toStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** dealerPath Json 列 → number[]（票 org.path 形状；脏数据容错） */
export function toNumberArray(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const nums = v.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  return nums.length > 0 ? nums : null;
}

/** 当天自然日范围（服务器时区；stats 今日到期用） */
export function dayRange(d: Date): { start: Date; end: Date } {
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return { start, end };
}

/** 当月自然月范围（服务器时区；stats 本月维度用） */
export function monthRange(d: Date): { start: Date; end: Date } {
  const start = new Date(d.getFullYear(), d.getMonth(), 1);
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return { start, end };
}

/** 完成率：done/(todo+done)*100 保留 1 位小数；分母 0 → 0 */
export function pctOf(todo: number, done: number): number {
  const denom = todo + done;
  if (denom === 0) return 0;
  return Math.round((done / denom) * 1000) / 10;
}

/** 目标解析结果：落库的范围标记（一律服务端解析，客户端传参只作目标线索） */
interface ResolvedAssignment {
  staffAccountId: string | null;
  beauticianExternalId: number | null;
  dealerExternalId: number | null;
  dealerPath: Prisma.InputJsonValue | typeof Prisma.JsonNull;
  storeId: string | null;
  userId: string | null;
}

/**
 * 员工端任务面（拆分方案 §4.2 / D1 item 4；M5-T 角色化收窄）：
 * GET /tasks、GET /tasks/:id、POST /tasks/:id/complete|reschedule|script、
 * POST /tasks（角色×任务矩阵 + 指派范围收窄）、POST /tasks/:id/urge、GET /stats。
 * 所有查询/写入都过 StaffTaskScopeService 范围（STORE/SELF 本店本人；DEALER/HQ 辖区），
 * 越权任务按 404 处理（不泄露存在性，总纲 M2「越权拒答」）。
 */
@Injectable()
export class StaffTasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: StaffTaskScopeService,
    private readonly ai: StaffAiTextService,
    private readonly audit: StaffAgentAuditService,
    private readonly memories: ContactMemoryService,
    private readonly userProfile: UserServiceProfileService,
    private readonly compliance: KfComplianceService,
  ) {}

  async list(staff: StaffIdentity, query: StaffTaskListQuery) {
    const tasks = await this.prisma.copilotTask.findMany({
      where: this.scope.with(staff, query.status ? { status: query.status } : {}),
      orderBy: [{ priority: 'desc' }, { triggerAt: 'asc' }],
      take: query.limit,
      select: TASK_SELECT,
    });
    return tasks.map(toView);
  }

  async get(staff: StaffIdentity, id: string): Promise<StaffTaskDetail> {
    const task = await this.loadTask(staff, id);
    return this.toDetail(staff, task);
  }

  /** 范围校验 + 取原始任务行（不存在/越权 404，不泄露存在性） */
  private async loadTask(staff: StaffIdentity, id: string): Promise<TaskRow> {
    const task = await this.prisma.copilotTask.findFirst({
      where: this.scope.with(staff, { id }),
      select: TASK_SELECT,
    });
    if (!task) throw new NotFoundException('任务不存在');
    return task;
  }

  /** 任务详情组装：分类 / 明细 rows / 顾客要点 points / 动作白名单 / 结果选项 */
  private async toDetail(staff: StaffIdentity, task: TaskRow): Promise<StaffTaskDetail> {
    const category = resolveStaffTaskCategory(task);
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const isCustomer = category === 'CUSTOMER';

    let externalUserId = '';
    let customerName: string | null = null;
    let phoneMasked: string | null = null;
    let points: string[] = [];

    if (isCustomer) {
      const ctx = await this.loadCustomerDetailContext(task.userId, payload);
      externalUserId = ctx.externalUserId;
      customerName = ctx.customerName;
      phoneMasked = ctx.phoneMasked;
      points = ctx.points;
    } else {
      externalUserId = await this.resolveCustomerExternalUserId(task.userId);
      customerName =
        sanitizeCustomerName(
          typeof payload.customerName === 'string' ? payload.customerName : null,
        ) ?? null;
    }

    const rows = isCustomer ? [] : buildTaskRows(task.taskType, payload);
    const allowedActions: StaffTaskDetail['allowedActions'] = {
      complete: task.status === 'PENDING',
      reschedule: task.status === 'PENDING' && staff.scope !== 'SELF',
      urge: task.status === 'PENDING' && staff.scope !== 'SELF',
      script: isCustomer,
      dial: isCustomer && !!phoneMasked,
      chat: !!externalUserId,
    };

    return {
      ...toView(task),
      externalUserId,
      category,
      rows,
      points,
      customerName,
      phoneMasked,
      allowedActions,
      resultOptions: staffTaskResultOptions(category),
    };
  }

  /**
   * 顾客详情上下文（与 staff-customers.detail 同源）：Contact 回退 + 绑定门店/美容师 +
   * 近 3 单 + 最新测肤报告 + 可注入记忆（ACTIVE/NEEDS_REVIEW）+ 等级/积分。
   * phone 只用于 maskPhone 打码出口，绝不进入 points 文本；每区一查，控制查询数。
   */
  private async loadCustomerDetailContext(
    userId: string | null,
    payload: Record<string, unknown>,
  ): Promise<{
    externalUserId: string;
    customerName: string | null;
    phoneMasked: string | null;
    points: string[];
  }> {
    const payloadName =
      sanitizeCustomerName(
        typeof payload.customerName === 'string' ? payload.customerName : null,
      ) ?? null;
    if (!userId) {
      return { externalUserId: '', customerName: payloadName, phoneMasked: null, points: [] };
    }
    const [user, contacts] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          nickname: true,
          phone: true,
          pointsBalance: true,
          level: { select: { name: true } },
        },
      }),
      this.prisma.contact.findMany({
        where: { userId },
        select: { nickname: true, phone: true, externalUserId: true },
        orderBy: { lastActiveAt: 'desc' },
      }),
    ]);
    const contactFallback = pickContactFallback(contacts);
    const externalUserId = contactFallback.externalUserId ?? '';
    if (!user) {
      return { externalUserId, customerName: payloadName, phoneMasked: null, points: [] };
    }
    const [binding, orders, skinReport, memoryRows] = await Promise.all([
      this.prisma.channelBinding.findFirst({
        where: { userId, status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        select: { store: { select: { name: true } }, storeStaff: { select: { name: true } } },
      }),
      this.prisma.order.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: {
          status: true,
          product: { select: { name: true } },
          items: { select: { quantity: true, product: { select: { name: true } } } },
        },
      }),
      this.prisma.skinReport.findFirst({
        where: { userId },
        orderBy: { reportedAt: 'desc' },
        select: { skinType: true, concerns: true, summary: true },
      }),
      this.memories.listInjectableForUser(userId).catch(() => []),
    ]);
    const identity = resolveCustomerIdentity(user, contactFallback);
    const points = buildCustomerPoints({
      memories: memoryRows,
      skinReport,
      orders: orders.map((o) => ({
        status: o.status,
        itemSummary: buildItemSummary(o.items, o.product?.name ?? null),
      })),
      binding: binding
        ? { storeName: binding.store?.name ?? null, staffName: binding.storeStaff?.name ?? null }
        : null,
      levelName: user.level?.name ?? null,
      pointsBalance: user.pointsBalance,
    });
    return {
      externalUserId,
      customerName: identity.nickname ?? payloadName,
      phoneMasked: identity.phoneMasked,
      points,
    };
  }

  /** 任务关联顾客（userId）的企微 externalUserId；无顾客 / 无 Contact / 未绑定 → 空串 */
  private async resolveCustomerExternalUserId(userId: string | null): Promise<string> {
    if (!userId) return '';
    const contact = await this.prisma.contact.findFirst({
      where: { userId, externalUserId: { not: null } },
      select: { externalUserId: true },
    });
    return contact?.externalUserId?.trim() || '';
  }

  /**
   * 结果登记：CUSTOMER 只允许原四值（未接通/已联系/有意向/已复购）；
   * 非 CUSTOMER 只允许 IN_PROGRESS / COMPLETED / CANCELLED。
   * 语义：IN_PROGRESS → 保持 PENDING、doneAt 置空（可再次登记改结果）；
   * COMPLETED → DONE + doneAt=now；CANCELLED → DISMISSED + doneAt=now。仅 PENDING 可流转。
   */
  async complete(staff: StaffIdentity, id: string, input: StaffCompleteTaskInput) {
    const task = await this.loadTask(staff, id);
    if (task.status !== 'PENDING') throw new ForbiddenException('任务已处理');
    const category = resolveStaffTaskCategory(task);
    const customerTask = category === 'CUSTOMER';
    const allowed: readonly string[] = customerTask
      ? STAFF_CUSTOMER_TASK_OUTCOMES
      : STAFF_GENERIC_TASK_OUTCOMES;
    if (!allowed.includes(input.outcome)) {
      throw new UnprocessableEntityException(
        customerTask
          ? '顾客类任务仅可选择未接通/已联系/有意向/已复购'
          : '该任务仅可选择进行中/已完成/已取消',
      );
    }
    const nextStatus: 'PENDING' | 'DONE' | 'DISMISSED' =
      input.outcome === 'IN_PROGRESS'
        ? 'PENDING'
        : input.outcome === 'CANCELLED'
          ? 'DISMISSED'
          : 'DONE';
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const { count } = await this.prisma.copilotTask.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: nextStatus,
        outcome: input.outcome,
        doneAt: input.outcome === 'IN_PROGRESS' ? null : new Date(),
        handledBy: `staff:${staff.accountId}`,
        ...(input.note
          ? {
              payload: {
                ...payload,
                note: input.note,
              } as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
    if (count === 0) throw new NotFoundException('任务不存在或已处理');
    return this.get(staff, id);
  }

  /** 改期（店长/经销商/总部）：SELF 403；只动 triggerAt，范围校验先于写入；payload 合并保留话术缓存 */
  async reschedule(staff: StaffIdentity, id: string, input: StaffRescheduleTaskInput) {
    if (staff.scope === 'SELF') throw new ForbiddenException('本人身份不可改期');
    const task = await this.get(staff, id);
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    await this.prisma.copilotTask.update({
      where: { id },
      data: {
        triggerAt: input.triggerAt,
        payload: {
          ...payload,
          ...(input.reason ? { rescheduleReason: input.reason } : {}),
        } as Prisma.InputJsonValue,
      },
    });
    return this.get(staff, id);
  }

  /**
   * 回访话术（staff_script 场景，仅 CUSTOMER 任务；非 CUSTOMER 422）：
   * - 首次调用同时生成主版 + 备版（payload.suggestText / suggestAlt，suggestActive='main'）；
   * - 缓存命中不再调模型；旧缓存只有 suggestText 时视作主版并补生成备版；
   * - shift=true：两版齐全且当前 active='main' → 直接切到备版（active='alt'，cached=true，不调模型）；
   *   当前已是备版再 shift → 重新调模型重新生成两版（active='main'，cached=false）；
   * - 违禁词校验：LLM 产物过 KfComplianceService.checkWords，命中重写一次，仍命中 422 不写缓存；
   * - 手机号永不进模型上下文（红线 1）。
   */
  async script(
    staff: StaffIdentity,
    id: string,
    input: StaffScriptTaskInput = {},
  ): Promise<StaffTaskScriptResponse> {
    const task = await this.loadTask(staff, id);
    if (resolveStaffTaskCategory(task) !== 'CUSTOMER') {
      throw new UnprocessableEntityException('该任务无需生成话术');
    }
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const cachedMain = nonEmptyText(payload.suggestText);
    const cachedAlt = nonEmptyText(payload.suggestAlt);
    const active: StaffTaskScriptVersion = payload.suggestActive === 'alt' ? 'alt' : 'main';

    if (input.shift === true) {
      if (cachedMain && cachedAlt && active === 'main') {
        await this.persistScriptPayload(id, payload, {
          suggestText: cachedMain,
          suggestAlt: cachedAlt,
          suggestActive: 'alt',
        });
        return { script: cachedMain, alt: cachedAlt, active: 'alt', cached: true, degraded: false };
      }
      return this.generateBothScripts(staff, task, payload);
    }

    if (cachedMain && cachedAlt) {
      return { script: cachedMain, alt: cachedAlt, active, cached: true, degraded: false };
    }
    if (cachedMain && !cachedAlt) {
      // 旧缓存兼容：主版直接命中，补生成备版
      const ctx = await this.buildCustomerScriptContext(task.userId, payload);
      const alt = await this.generateOneScript(staff, task, 'alt', ctx);
      await this.persistScriptPayload(id, payload, {
        suggestText: cachedMain,
        suggestAlt: alt.text,
        suggestActive: 'main',
      });
      return {
        script: cachedMain,
        alt: alt.text,
        active: 'main',
        cached: true,
        degraded: alt.degraded,
      };
    }
    return this.generateBothScripts(staff, task, payload);
  }

  /** 落库话术缓存（保留 payload 其它字段；suggestActive 记录当前激活版本） */
  private async persistScriptPayload(
    id: string,
    payload: Record<string, unknown>,
    patch: {
      suggestText: string;
      suggestAlt: string;
      suggestActive: StaffTaskScriptVersion;
    },
  ): Promise<void> {
    await this.prisma.copilotTask.update({
      where: { id },
      data: { payload: { ...payload, ...patch } as Prisma.InputJsonValue },
    });
  }

  /** 生成主版 + 备版并落库，激活主版 */
  private async generateBothScripts(
    staff: StaffIdentity,
    task: TaskRow,
    payload: Record<string, unknown>,
  ): Promise<StaffTaskScriptResponse> {
    const ctx = await this.buildCustomerScriptContext(task.userId, payload);
    const main = await this.generateOneScript(staff, task, 'main', ctx);
    const alt = await this.generateOneScript(staff, task, 'alt', ctx);
    await this.persistScriptPayload(task.id, payload, {
      suggestText: main.text,
      suggestAlt: alt.text,
      suggestActive: 'main',
    });
    return {
      script: main.text,
      alt: alt.text,
      active: 'main',
      cached: false,
      degraded: main.degraded || alt.degraded,
    };
  }

  /** 单个版本生成（主版/备版不同角度 prompt），含违禁词重写一次守卫 */
  private async generateOneScript(
    staff: StaffIdentity,
    task: TaskRow,
    version: StaffTaskScriptVersion,
    ctx: ScriptContext,
  ): Promise<{ text: string; degraded: boolean }> {
    const guide = SCRIPT_TYPE_GUIDE[task.taskType] ?? SCRIPT_TYPE_GUIDE.DEFAULT;
    const fallbackPair = buildScriptFallbacks(task.taskType, {
      customerName: ctx.customerName,
      staffName: staff.name,
      storeName: ctx.storeName,
    });
    const fallback = version === 'alt' ? fallbackPair.alt : fallbackPair.main;
    const systemPrompt = [
      `你是门店${staff.name?.trim() ? `「${staff.name.trim()}」` : ''}的回访助手，为服务人员起草一段发给顾客的中文回访话术。`,
      '要求：80 字以内；自然口语；礼貌具体；不承诺疗效、不索要隐私信息；不得照抄任务标题。',
      `本次任务要点：${guide}`,
      ctx.storeName ? `门店：${ctx.storeName}` : '',
      staff.name?.trim() ? `服务人员称呼：${staff.name.trim()}` : '',
      ctx.context
        ? `\n## 顾客要点（内部参考，写进话术时不得出现手机号等隐私信息，也绝不逐字罗列要点）\n${ctx.context}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    const baseUserContent: Record<string, unknown> = {
      taskType: task.taskType,
      customerName: ctx.customerName ?? undefined,
      staffName: staff.name ?? undefined,
      storeName: ctx.storeName ?? undefined,
      version,
      angle:
        version === 'alt' ? '换一个切入角度，更亲切口语化，与主版明显不同' : '直奔主题、简洁清晰',
      requirement: guide,
    };

    let built = await this.ai.generate({
      sceneKey: 'staff_script',
      staff,
      systemPrompt,
      userContent: JSON.stringify(baseUserContent),
      fallbackText: fallback,
      refType: 'copilotTask',
      refId: task.id,
    });

    // 违禁词：只校验 LLM 产物；命中重写一次，仍命中 422（照 remix 先例，失败不缓存）
    if (!built.degraded) {
      const firstCheck = this.compliance.checkWords(built.text);
      if (firstCheck.ok === false) {
        const rewritten = await this.ai.generate({
          sceneKey: 'staff_script',
          staff,
          systemPrompt,
          userContent: JSON.stringify({
            ...baseUserContent,
            bannedWords: firstCheck.words,
            rewriteRequirement: '改写或删除上述不合规表述，改后不得再出现',
          }),
          fallbackText: fallback,
          refType: 'copilotTask',
          refId: task.id,
        });
        if (rewritten.degraded) {
          // 改写轮模型不可用 → 退静态模板（安全文案），不判违规
          built = rewritten;
        } else {
          const recheck = this.compliance.checkWords(rewritten.text);
          if (recheck.ok === false) {
            throw new UnprocessableEntityException('话术含不合规表述，请人工修改');
          }
          built = rewritten;
        }
      }
    }
    return built;
  }

  /**
   * 顾客要点上下文（话术注入 + 顾客称呼/门店名）：资料一行 + 绑定一行 + 近 3 单一行 + 记忆段
   * （buildMemorySection：自述偏好 + 记忆卡，双预算截断；aiPersonalization 关闸时记忆段为空）。
   * 手机号绝不进上下文——select 不取 phone。
   */
  private async buildCustomerScriptContext(
    userId: string | null,
    payload: Record<string, unknown>,
  ): Promise<ScriptContext> {
    const payloadName =
      sanitizeCustomerName(
        typeof payload.customerName === 'string' ? payload.customerName : null,
      ) ?? null;
    const payloadStore =
      typeof payload.storeName === 'string' && payload.storeName.trim()
        ? payload.storeName.trim()
        : null;
    if (!userId) {
      return { customerName: payloadName, storeName: payloadStore, context: null };
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        nickname: true,
        pointsBalance: true,
        level: { select: { name: true } },
      },
    });
    if (!user) {
      return { customerName: payloadName, storeName: payloadStore, context: null };
    }
    const [contacts, binding, orders, memoryRows] = await Promise.all([
      this.prisma.contact.findMany({
        where: { userId },
        select: { nickname: true, phone: true, externalUserId: true },
        orderBy: { lastActiveAt: 'desc' },
      }),
      this.prisma.channelBinding.findFirst({
        where: { userId, status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        select: { store: { select: { name: true } }, storeStaff: { select: { name: true } } },
      }),
      this.prisma.order.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: {
          status: true,
          createdAt: true,
          product: { select: { name: true } },
          items: { select: { quantity: true, product: { select: { name: true } } } },
        },
      }),
      this.memories.listInjectableForUser(userId).catch(() => []),
    ]);
    const identity = resolveCustomerIdentity(user, pickContactFallback(contacts));
    const memorySection = await this.userProfile
      .buildMemorySection(userId, { contactMemories: memoryRows })
      .catch(() => undefined);

    const lines = [
      `顾客：${identity.nickname ?? '顾客'}（${user.level?.name ?? '无等级'}，积分 ${user.pointsBalance}）`,
      binding
        ? `绑定：${binding.store?.name ?? '未绑门店'}${binding.storeStaff?.name ? ` · 美容师 ${binding.storeStaff.name}` : ''}`
        : '绑定：未绑定门店',
      orders.length
        ? `近期订单：${orders
            .map(
              (o) =>
                `${o.items.map((i) => i.product.name).join('、') || o.product?.name || '商品'}（${STAFF_ORDER_STATUS_LABELS[o.status] ?? o.status}）`,
            )
            .join('；')}`
        : '近期订单：暂无',
    ];
    const context = [lines.join('\n'), memorySection].filter(Boolean).join('\n').slice(0, 1200);
    return {
      customerName: identity.nickname ?? payloadName,
      storeName: payloadStore ?? binding?.store?.name ?? null,
      context,
    };
  }

  /**
   * 手建任务（M5-T 角色×任务矩阵收窄）：
   * 1. SELF 一刀切 403（拍板维持，含 agent create_tasks 链路）；
   * 2. taskType 必须在矩阵[会话 tier] 白名单内，否则 422；
   * 3. 指派目标范围校验：STORE 本店 / DEALER 本级+下级辖区 / HQ 任意；
   * 4. 范围标记与 storeId 一律服务端解析（修客户端传参缺口），dealerPath 落完整上级链。
   */
  async create(staff: StaffIdentity, input: StaffCreateTaskInput) {
    if (staff.scope === 'SELF') throw new ForbiddenException('本人身份不可派单');
    const matrix = STAFF_ROLE_TASK_MATRIX[staff.scope];
    if (!matrix.creatableTaskTypes.includes(input.taskType)) {
      throw new BadRequestException(
        `当前身份仅可创建「${matrix.creatableTaskTypes.join(' / ')}」类型任务`,
      );
    }
    const a = await this.resolveAssignment(staff, input);
    const data: Prisma.CopilotTaskUncheckedCreateInput = {
      surface: 'STAFFAPP',
      taskType: input.taskType,
      status: 'PENDING',
      sourceType: 'STAFF_MANUAL',
      sourceId: null,
      title: input.title,
      triggerAt: input.triggerAt ?? new Date(),
      subjectType: input.subjectType,
      subjectRef: input.subjectRef ?? null,
      priority: input.priority,
      actionKey: input.actionKey ?? null,
      payload: {
        note: input.note ?? null,
        createdByStaff: staff.accountId,
        createdByScope: staff.scope,
      } as Prisma.InputJsonValue,
      dealerExternalId: a.dealerExternalId,
      dealerPath: a.dealerPath,
      storeId: a.storeId,
      staffAccountId: a.staffAccountId,
      beauticianExternalId: a.beauticianExternalId,
      userId: a.userId,
    };
    const task = await this.prisma.copilotTask.create({ data, select: TASK_SELECT });
    void this.audit
      .recordRun({
        staff,
        sceneKey: 'staff_task_create',
        status: 'SUCCESS',
        latencyMs: 0,
        resultSummary: `手建任务 ${task.id}`,
        refType: 'copilotTask',
        refId: task.id,
      })
      .catch(() => undefined);
    return toView(task);
  }

  /** 目标经销商节点上溯链（root→leaf，含自身）；节点不存在返回 null，断链按已知部分返回 */
  private async dealerChainPath(externalId: number): Promise<number[] | null> {
    const chain: number[] = [];
    let cursor: number | null = externalId;
    for (let depth = 0; cursor != null && depth < 10; depth++) {
      const node = await this.prisma.dealer
        .findUnique({
          where: { externalId: cursor },
          select: { externalId: true, parentExternalId: true },
        })
        .catch(() => null);
      if (!node) break;
      chain.push(node.externalId);
      cursor = node.parentExternalId ?? null;
    }
    if (chain.length === 0) return null;
    return chain.reverse();
  }

  /** 一物一码节点 externalId → 商城 Store.id（未同步返回 null） */
  private async resolveStoreId(externalId: number): Promise<string | null> {
    const store = await this.prisma.store
      .findUnique({ where: { externalId }, select: { id: true } })
      .catch(() => null);
    return store?.id ?? null;
  }

  /** 目标节点辖区校验（OWN_STORE=本店；DEALER_SUBTREE=本级或 dealerPath 命中；ANY=放行） */
  private assertTargetInScope(
    staff: StaffIdentity,
    assignableScope: string,
    dealerId: number,
    dealerPath: number[] | null,
    label: string,
  ): void {
    if (assignableScope === 'ANY') return;
    if (assignableScope === 'OWN_STORE') {
      if (dealerId !== staff.dealerId) {
        throw new BadRequestException(`${label} 不在本店，无法指派`);
      }
      return;
    }
    if (assignableScope === 'DEALER_SUBTREE') {
      const inSubtree = dealerId === staff.dealerId || (dealerPath ?? []).includes(staff.dealerId);
      if (!inSubtree) {
        throw new BadRequestException(`${label} 不在您的辖区内，无法指派`);
      }
    }
  }

  /**
   * 指派目标解析（范围标记一律服务端落，客户端传参只作目标线索）：
   * ① staffAccountId 影子行 → ② beauticianExternalId 双域（影子行 staffExtId 优先，
   * channel_store_staff.externalId 回落）→ ③ dealerExternalId 上溯链校验 →
   * ④ 无目标：按会话范围落本店/本级。dealerPath 取目标的完整上级链（上级 DEALER 可见）。
   */
  private async resolveAssignment(
    staff: StaffIdentity,
    input: StaffCreateTaskInput,
  ): Promise<ResolvedAssignment> {
    const matrix = STAFF_ROLE_TASK_MATRIX[staff.scope];

    // HQ 显式 storeId 保留但须合法（存在）；STORE/DEALER 的 storeId 一律服务端解析
    let explicitStoreId: string | null = null;
    if (staff.scope === 'HQ' && input.storeId) {
      const store = await this.prisma.store
        .findUnique({ where: { id: input.storeId }, select: { id: true } })
        .catch(() => null);
      if (!store) throw new BadRequestException('storeId 不存在');
      explicitStoreId = store.id;
    }

    // ① staffAccountId 目标（影子行）
    if (input.staffAccountId) {
      const account = await this.prisma.staffAccount
        .findUnique({ where: { id: input.staffAccountId } })
        .catch(() => null);
      if (!account || !account.isActive) {
        throw new BadRequestException('指派目标员工不存在或已停用');
      }
      this.assertTargetInScope(
        staff,
        matrix.assignableScope,
        account.dealerId,
        toNumberArray(account.dealerPath),
        `员工 ${account.name}`,
      );
      return {
        staffAccountId: account.id,
        beauticianExternalId: null,
        dealerExternalId: account.dealerId,
        dealerPath: (toNumberArray(account.dealerPath) ?? [
          account.dealerId,
        ]) as Prisma.InputJsonValue,
        storeId: account.isStore ? await this.resolveStoreId(account.dealerId) : explicitStoreId,
        userId: input.userId ?? null,
      };
    }

    // ② beauticianExternalId 目标：双域解析（任务列的存量写入方两域并存）
    if (input.beauticianExternalId != null) {
      const byAccount = await this.prisma.staffAccount
        .findUnique({ where: { staffExtId: input.beauticianExternalId } })
        .catch(() => null);
      if (byAccount?.isActive) {
        this.assertTargetInScope(
          staff,
          matrix.assignableScope,
          byAccount.dealerId,
          toNumberArray(byAccount.dealerPath),
          `美容师 ${byAccount.name}`,
        );
        return {
          staffAccountId: null,
          beauticianExternalId: input.beauticianExternalId,
          dealerExternalId: byAccount.dealerId,
          dealerPath: (toNumberArray(byAccount.dealerPath) ?? [
            byAccount.dealerId,
          ]) as Prisma.InputJsonValue,
          storeId: byAccount.isStore
            ? await this.resolveStoreId(byAccount.dealerId)
            : explicitStoreId,
          userId: input.userId ?? null,
        };
      }
      const expert = await this.prisma.storeStaff
        .findUnique({ where: { externalId: input.beauticianExternalId } })
        .catch(() => null);
      if (expert?.isActive) {
        const node = expert.storeExternalId ?? null;
        if (node == null) {
          throw new BadRequestException('指派目标缺少门店归属，无法指派');
        }
        const path = await this.dealerChainPath(node);
        this.assertTargetInScope(
          staff,
          matrix.assignableScope,
          node,
          path ?? [node],
          `美容师 ${expert.name}`,
        );
        return {
          staffAccountId: null,
          beauticianExternalId: input.beauticianExternalId,
          dealerExternalId: node,
          dealerPath: (path ?? [node]) as Prisma.InputJsonValue,
          storeId: expert.storeId ?? explicitStoreId,
          userId: input.userId ?? null,
        };
      }
      throw new BadRequestException('指派的美容师不存在或已停用');
    }

    // ③ dealerExternalId 目标（DEALER 指定下级 / HQ 指定范围；传本级视为无目标落到 ④）
    if (input.dealerExternalId != null && input.dealerExternalId !== staff.dealerId) {
      if (matrix.assignableScope === 'OWN_STORE') {
        throw new BadRequestException('店长只能指派本店员工');
      }
      const path = await this.dealerChainPath(input.dealerExternalId);
      if (!path) throw new BadRequestException('目标经销商不存在');
      if (matrix.assignableScope === 'DEALER_SUBTREE' && !path.includes(staff.dealerId)) {
        throw new BadRequestException('目标经销商不在您的辖区内');
      }
      return {
        staffAccountId: null,
        beauticianExternalId: null,
        dealerExternalId: input.dealerExternalId,
        dealerPath: path as Prisma.InputJsonValue,
        storeId: explicitStoreId,
        userId: input.userId ?? null,
      };
    }

    // ④ 无具体目标：按会话范围落本店/本级（无主任务；dealerPath 落创建人完整上级链）
    const creator = await this.prisma.staffAccount
      .findUnique({
        where: { id: staff.accountId },
        select: { dealerId: true, dealerPath: true },
      })
      .catch(() => null);
    const creatorPath = toNumberArray(creator?.dealerPath) ?? [staff.dealerId];
    if (staff.scope === 'STORE') {
      return {
        staffAccountId: null,
        beauticianExternalId: null,
        dealerExternalId: staff.dealerId,
        dealerPath: creatorPath as Prisma.InputJsonValue,
        storeId: await this.resolveStoreId(staff.dealerId),
        userId: input.userId ?? null,
      };
    }
    if (staff.scope === 'DEALER') {
      return {
        staffAccountId: null,
        beauticianExternalId: null,
        dealerExternalId: staff.dealerId,
        dealerPath: creatorPath as Prisma.InputJsonValue,
        storeId: null,
        userId: input.userId ?? null,
      };
    }
    // HQ 无目标：不落范围标记（全辖区可见）
    return {
      staffAccountId: null,
      beauticianExternalId: null,
      dealerExternalId: null,
      dealerPath: Prisma.JsonNull,
      storeId: explicitStoreId,
      userId: input.userId ?? null,
    };
  }

  /** 催办（店长/经销商）：提优先级 + 记录催办次数，不改任务结果 */
  async urge(staff: StaffIdentity, id: string, note?: string) {
    if (staff.scope === 'SELF') throw new ForbiddenException('本人身份不可催办');
    const task = await this.get(staff, id);
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const urgeCount = (typeof payload.urgeCount === 'number' ? payload.urgeCount : 0) + 1;
    await this.prisma.copilotTask.update({
      where: { id },
      data: {
        priority: Math.min(100, task.priority + 10),
        payload: {
          ...payload,
          urgeCount,
          lastUrgedAt: new Date().toISOString(),
          lastUrgedBy: staff.accountId,
          ...(note ? { urgeNote: note } : {}),
        } as Prisma.InputJsonValue,
      },
    });
    return this.get(staff, id);
  }

  /**
   * 汇总（M5-T 契约，对齐 staffapp mock SUMMARY）：
   * - summary：SELF=个人型 {type:'self',done,total,foot}；STORE=个人型+按员工 rows（本店）；
   *   DEALER/HQ={type:'people'} 按门店/辖区聚合 rows；
   * - monthly：今日到期 / 本月完成 / 当前待处理 / 本月累计（my.vue 统计卡）。
   * 个人与 monthly 口径 = 任务列表范围（scope.with）；STORE people rows = 本店全量
   * （店长要看每个人手上多少活，列表口径「派给我或无主」看不到别人任务，汇总须放宽到本店标记）。
   */
  async stats(staff: StaffIdentity) {
    const listWhere = this.scope.with(staff);
    const now = new Date();
    const day = dayRange(now);
    const month = monthRange(now);

    const personalWhere = (extra: Prisma.CopilotTaskWhereInput): Prisma.CopilotTaskWhereInput => ({
      AND: [listWhere, extra],
    });

    // ── monthly 四计数（my.vue 统计卡；口径见 StaffMonthlyStatsSchema 注释）──
    const monthly = {
      todayTasks: await this.prisma.copilotTask.count({
        where: personalWhere({ status: 'PENDING', triggerAt: { gte: day.start, lt: day.end } }),
      }),
      completedTasks: await this.prisma.copilotTask.count({
        where: personalWhere({ status: 'DONE', doneAt: { gte: month.start, lt: month.end } }),
      }),
      pendingTasks: await this.prisma.copilotTask.count({
        where: personalWhere({ status: 'PENDING' }),
      }),
      monthlyTasks: await this.prisma.copilotTask.count({
        where: personalWhere({ createdAt: { gte: month.start, lt: month.end } }),
      }),
    };

    const summary = await this.buildSummary(staff, listWhere, now);
    const response: StaffStatsResponse = { summary, monthly };
    return response;
  }

  /** summary 组装：个人型（SELF/STORE）+ STORE people rows + DEALER/HQ 门店聚合 */
  private async buildSummary(
    staff: StaffIdentity,
    listWhere: Prisma.CopilotTaskWhereInput,
    now: Date,
  ): Promise<StaffStatsSummary> {
    // 个人型公共段（工作池 = PENDING+DONE；foot = 复购单数，echo mock「回访带来复购 3 单」）
    const poolWhere: Prisma.CopilotTaskWhereInput = {
      AND: [listWhere, { status: { in: ['PENDING', 'DONE'] } }],
    };
    const [done, total, repurchased] = await Promise.all([
      this.prisma.copilotTask.count({ where: { AND: [poolWhere, { status: 'DONE' }] } }),
      this.prisma.copilotTask.count({ where: poolWhere }),
      this.prisma.copilotTask.count({
        where: { AND: [listWhere, { outcome: 'REPURCHASED' }] },
      }),
    ]);
    const selfPart = {
      type: 'self' as const,
      title: '我的任务',
      done,
      total,
      foot: `复购 ${repurchased} 单`,
    };

    if (staff.scope === 'SELF') return selfPart;

    if (staff.scope === 'STORE') {
      return { ...selfPart, title: '按员工汇总', rows: await this.storePeopleRows(staff) };
    }
    return {
      type: 'people' as const,
      title: '按门店汇总',
      rows: await this.dealerStoreRows(staff, now),
    };
  }

  /** STORE 按员工汇总：本店全量任务（店标记命中）按指派人聚合 todo/done */
  private async storePeopleRows(staff: StaffIdentity) {
    const storeId = await this.resolveStoreId(staff.dealerId);
    const storeWhere: Prisma.CopilotTaskWhereInput = {
      surface: 'STAFFAPP',
      OR: [
        { dealerExternalId: staff.dealerId },
        { dealerPath: { array_contains: [staff.dealerId] } },
        ...(storeId ? [{ storeId }] : []),
      ],
    };
    const grouped = await this.prisma.copilotTask.groupBy({
      by: ['staffAccountId', 'beauticianExternalId', 'status'],
      where: { AND: [storeWhere, { status: { in: ['PENDING', 'DONE'] } }] },
      _count: { _all: true },
    });

    // 聚合键：staffAccountId 优先，其次 beauticianExternalId；无指派任务不进 people rows
    const counters = new Map<string, { todo: number; done: number }>();
    const staffAccountIds = new Set<string>();
    const beauticianIds = new Set<number>();
    for (const row of grouped) {
      const key =
        row.staffAccountId ??
        (row.beauticianExternalId != null ? `b:${row.beauticianExternalId}` : null);
      if (!key) continue;
      const bucket = counters.get(key) ?? { todo: 0, done: 0 };
      if (row.status === 'DONE') bucket.done += row._count._all;
      else bucket.todo += row._count._all;
      counters.set(key, bucket);
      if (row.staffAccountId) staffAccountIds.add(row.staffAccountId);
      if (row.beauticianExternalId != null) beauticianIds.add(row.beauticianExternalId);
    }

    // 名字解析：影子行（staffAccountId / staffExtId 双域）+ 门店美容师缓存
    const accounts = await this.prisma.staffAccount.findMany({
      where: {
        OR: [{ id: { in: [...staffAccountIds] } }, { staffExtId: { in: [...beauticianIds] } }],
      },
      select: { id: true, staffExtId: true, name: true, roles: true },
    });
    const byAccountId = new Map(accounts.map((a) => [a.id, a]));
    const byStaffExtId = new Map(accounts.map((a) => [a.staffExtId, a]));
    const missingBeauticians = [...beauticianIds].filter((id) => !byStaffExtId.has(id));
    const experts = missingBeauticians.length
      ? await this.prisma.storeStaff.findMany({
          where: { externalId: { in: missingBeauticians } },
          select: { externalId: true, name: true },
        })
      : [];
    const byExpertId = new Map(experts.map((e) => [e.externalId, e]));

    return [...counters.entries()].map(([key, bucket]) => {
      if (key.startsWith('b:')) {
        const extId = Number(key.slice(2));
        const expert = byExpertId.get(extId);
        const account = byStaffExtId.get(extId);
        return {
          name: expert?.name ?? account?.name ?? `美容师 #${extId}`,
          sub: '美容师',
          todo: bucket.todo,
          done: bucket.done,
          pct: pctOf(bucket.todo, bucket.done),
        };
      }
      const account = byAccountId.get(key);
      const roles = Array.isArray(account?.roles) ? (account?.roles as string[]) : [];
      return {
        name: account?.name ?? '未知员工',
        sub: roles[0] ?? '员工',
        todo: bucket.todo,
        done: bucket.done,
        pct: pctOf(bucket.todo, bucket.done),
      };
    });
  }

  /** DEALER/HQ 按门店/辖区聚合：叶子节点 dealerExternalId 分组，channel_dealers 解析门店名与店长 */
  private async dealerStoreRows(staff: StaffIdentity, _now: Date) {
    const grouped = await this.prisma.copilotTask.groupBy({
      by: ['dealerExternalId', 'status'],
      where: {
        AND: [this.scope.with(staff), { status: { in: ['PENDING', 'DONE'] } }],
      },
      _count: { _all: true },
    });

    const counters = new Map<number, { todo: number; done: number }>();
    for (const row of grouped) {
      if (row.dealerExternalId == null) continue; // 无范围标记（HQ 手建等）不进门店 rows
      const bucket = counters.get(row.dealerExternalId) ?? { todo: 0, done: 0 };
      if (row.status === 'DONE') bucket.done += row._count._all;
      else bucket.todo += row._count._all;
      counters.set(row.dealerExternalId, bucket);
    }

    const nodeIds = [...counters.keys()];
    if (nodeIds.length === 0) return [];
    const dealers = await this.prisma.dealer.findMany({
      where: { externalId: { in: nodeIds } },
      select: { externalId: true, name: true, level: true },
    });
    const byExternalId = new Map(dealers.map((d) => [d.externalId, d]));
    // 店长快照（有登录过才有影子行；没有回落节点 level 标签）
    const managers = await this.prisma.staffAccount.findMany({
      where: { dealerId: { in: nodeIds }, isStore: true },
      select: { dealerId: true, name: true },
    });
    const managerByNode = new Map(managers.map((m) => [m.dealerId, m.name]));

    return nodeIds.map((externalId) => {
      const bucket = counters.get(externalId)!;
      const dealer = byExternalId.get(externalId);
      const manager = managerByNode.get(externalId);
      return {
        name: dealer?.name ?? `节点 #${externalId}`,
        sub: manager ? `店长 ${manager}` : (dealer?.level ?? '经销商'),
        todo: bucket.todo,
        done: bucket.done,
        pct: pctOf(bucket.todo, bucket.done),
      };
    });
  }
}

// ============================================
// 任务详情纯函数（单测直构）：rows 组装 / 顾客要点装配 / 话术降级模板
// ============================================

/**
 * 非顾客类任务的单据/事务明细（payload → 中文键值行）：
 * 只输出有值的行（字符串 trim / 数值转字符串），顺序固定；CUSTOMER 由调用方固定 []。
 */
export function buildTaskRows(taskType: string, payload: unknown): StaffTaskDetailRow[] {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const rows: StaffTaskDetailRow[] = [];
  const text = (v: unknown): string | null => {
    if (typeof v === 'string') {
      const t = v.trim();
      return t || null;
    }
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return null;
  };
  const add = (label: string, v: unknown) => {
    const t = text(v);
    if (t) rows.push({ label, value: t });
  };

  switch (taskType) {
    case 'RECEIVE_PENDING':
    case 'RECEIVE_AUTO_SOON': {
      add('流转单号', p.transferNo);
      add('发货方', p.fromDealerName);
      add('收货方', p.toDealerName);
      add('产品数', p.productCount);
      add('箱数', p.boxCount);
      add('发货人', p.senderName);
      add('收货人', p.receiverName);
      add('收货方式', p.receiptMode);
      if (typeof p.expectedConfirmDays === 'number' && Number.isFinite(p.expectedConfirmDays)) {
        add('期望确认天数', `${p.expectedConfirmDays} 天`);
      }
      add('发出时间', p.startTime);
      break;
    }
    case 'RECEIPT_ABNORMAL': {
      add('流转单号', p.transferNo);
      add('异常描述', p.description);
      add('少扫数', p.underScannedCount);
      add('多扫数', p.extraCodesCount);
      add('上报人', p.reporterName);
      const resolvedCount =
        typeof p.resolvedCount === 'number' && Number.isFinite(p.resolvedCount)
          ? p.resolvedCount
          : null;
      const resolvedAll = typeof p.resolvedAll === 'boolean' ? p.resolvedAll : null;
      if (resolvedCount != null) {
        add(
          '处理进度',
          `${resolvedCount} 条${resolvedAll === true ? ' · 已全部解决' : resolvedAll === false ? ' · 待补齐' : ''}`,
        );
      } else if (resolvedAll === true) {
        add('处理进度', '已全部解决');
      } else if (resolvedAll === false) {
        add('处理进度', '尚未全部解决');
      }
      break;
    }
    case 'RETURN_VISIT':
    case 'RETURN_ESCALATION': {
      add('退货单号', p.returnNo);
      add('产品', p.productName);
      add('码', p.codeValue);
      add('销售方', p.soldDealerName);
      add('操作人', p.operatorName);
      if (p.qualityIssue === true) add('质量问题', '是');
      else if (p.qualityIssue === false) add('质量问题', '否');
      else add('质量问题', p.qualityIssue);
      break;
    }
    case 'STOCK_WARNING':
    case 'STOCK_MIXED_CHECK': {
      add('产品', p.productName);
      const kind = typeof p.warningKind === 'string' ? p.warningKind.trim() : '';
      if (kind) add('预警类型', WARNING_KIND_LABELS[kind] ?? kind);
      add('经销商', p.dealerName);
      add('说明', p.detail);
      break;
    }
    case 'PERFORMANCE_DEADLINE': {
      add('商品', p.productName);
      add('登记码', p.codeValue);
      add('到期日', p.expiryDate);
      break;
    }
    default: {
      add('说明', p.note ?? p.description);
      break;
    }
  }
  return rows;
}

export interface CustomerPointsSource {
  memories: Array<{ type: string; subject?: string | null; content?: string | null }>;
  skinReport: { skinType?: string | null; concerns?: unknown; summary?: string | null } | null;
  orders: Array<{ status: string; itemSummary: string }>;
  binding: { storeName?: string | null; staffName?: string | null } | null;
  levelName?: string | null;
  pointsBalance?: number | null;
}

/**
 * 顾客要点装配（≤5 条简洁中文短句）：优先级
 * 禁忌/过敏类记忆（≤2）> 其他记忆（记忆总数 ≤3）> 测肤关注点/摘要 > 最近订单 > 绑定门店·美容师 > 等级/积分。
 * 所有文本清洗 wx_ 占位并掩码 11 位手机号，绝不输出完整手机号。
 */
export function buildCustomerPoints(src: CustomerPointsSource): string[] {
  const points: string[] = [];
  const clean = (v: string): string => {
    const scrubbed = scrubWechatPlaceholder(v) ?? '';
    return scrubbed
      .replace(/1[3-9]\d{9}/g, (m) => maskPhone(m) ?? '****')
      .replace(/\s+/g, ' ')
      .trim();
  };
  const push = (label: string, value: string) => {
    const v = clean(value);
    if (v) points.push(`${label}：${v}`);
  };

  const memories = src.memories.filter((m) => m.content?.trim());
  const isTaboo = (m: { type: string; subject?: string | null; content?: string | null }) =>
    m.type === 'TABOO' || /过敏|禁忌/.test(`${m.subject ?? ''}${m.content ?? ''}`);
  const taboo = memories.filter(isTaboo).slice(0, 2);
  const others = memories.filter((m) => !isTaboo(m));
  let memoryCount = 0;
  for (const m of taboo) {
    push(m.subject?.trim() || '禁忌', m.content!.trim());
    memoryCount++;
  }
  for (const m of others) {
    if (memoryCount >= 3) break;
    push(m.subject?.trim() || '备注', m.content!.trim());
    memoryCount++;
  }

  if (src.skinReport) {
    const skinType = src.skinReport.skinType?.trim() || '';
    const concerns = toStringArray(src.skinReport.concerns)
      .map((c) => c.trim())
      .filter(Boolean);
    const summary = src.skinReport.summary?.trim() || '';
    const details: string[] = [];
    if (skinType) details.push(skinType);
    if (concerns.length) details.push(`关注 ${concerns.slice(0, 3).join('、')}`);
    if (summary) details.push(summary.length > 24 ? `${summary.slice(0, 24)}…` : summary);
    if (details.length) push('测肤', details.join('，'));
  }

  const latestOrder = src.orders[0];
  if (latestOrder?.itemSummary?.trim()) {
    push(
      '近期购买',
      `${latestOrder.itemSummary.trim()}（${STAFF_ORDER_STATUS_LABELS[latestOrder.status] ?? latestOrder.status}）`,
    );
  }

  if (src.binding && (src.binding.storeName?.trim() || src.binding.staffName?.trim())) {
    const parts = [
      src.binding.storeName?.trim() ? `门店 ${src.binding.storeName.trim()}` : '',
      src.binding.staffName?.trim() ? `美容师 ${src.binding.staffName.trim()}` : '',
    ].filter(Boolean);
    push('绑定', parts.join(' · '));
  }

  if (src.levelName?.trim() || typeof src.pointsBalance === 'number') {
    const parts = [
      src.levelName?.trim() || '普通会员',
      typeof src.pointsBalance === 'number' ? `积分 ${src.pointsBalance}` : '',
    ].filter(Boolean);
    push('会员', parts.join('，'));
  }

  return points.slice(0, 5);
}

/**
 * 话术降级静态模板（按任务类型分化；不拼任务标题；每段 ≤80 字）：
 * 主版/备版明显不同角度，combine 服务人员称呼与门店名（如有）。
 */
export function buildScriptFallbacks(
  taskType: string,
  ctx: { customerName?: string | null; staffName?: string | null; storeName?: string | null },
): { main: string; alt: string } {
  const name = sanitizeCustomerName(ctx.customerName) ?? '';
  const hi = name ? `${name}您好` : '您好';
  const staffName = ctx.staffName?.trim();
  const me = staffName ? `我是${staffName}，` : '';
  const store = ctx.storeName?.trim();
  const storeHint = store ? `（${store}）` : '';
  const pick = (main: string, alt: string) => ({
    main: main.slice(0, 80),
    alt: alt.slice(0, 80),
  });
  switch (taskType) {
    case 'RECEPTION_PREP':
      return pick(
        `${hi}，${me}欢迎到店${storeHint}，您的接待我们已经提前安排好了，到店时记得带上券码，有任何需要随时告诉我。`,
        `${hi}，到店前想和您确认一下预约时间，${store ? `我们${store}` : '门店'}这边已准备好接待，记得出示券码核销，期待您的到来。`,
      );
    case 'AFTERSALE_VISIT':
      return pick(
        `${hi}，${me}想了解一下您这几天的使用感受和皮肤状态，如果有任何不适或疑问随时告诉我，我们一起调整护理建议。`,
        `${hi}，上次护理体验还顺利吗？${me}这边先做个回访，有任何不舒服的地方都可以跟我说说～`,
      );
    case 'NEW_CUSTOMER_VISIT':
      return pick(
        `${hi}，${me}感谢您第一次到店体验，想听听您的整体感受，有任何问题或想法随时找我。`,
        `${hi}，欢迎您成为我们的新朋友，初体验还适应吗？${store ?? '门店'}这边随时为您提供帮助。`,
      );
    case 'REPURCHASE_REMIND':
    case 'REPURCHASE':
      return pick(
        `${hi}，${me}看您之前的产品应该用得差不多了，帮您留意了适合的补货方案，需要的话随时跟我说。`,
        `${hi}，最近护理效果还满意吗？${me}这边准备了复购小提醒，有需要我帮您安排补货～`,
      );
    case 'PERFORMANCE_VISIT':
      return pick(
        `${hi}，${me}您的服务项目已经登记好了，最近的状态怎么样？有需要随时找我聊聊。`,
        `${hi}，提醒您一下本次服务已经记录完成，${me}想听听您的反馈，方便时联系我。`,
      );
    case 'SKIN_TEST_VISIT':
      return pick(
        `${hi}，${me}您的测肤报告已经出来了，方便的时候我帮您解读一下报告里的关注点，并给您一些日常护理建议。`,
        `${hi}，${me}看到您完成了测肤，报告里有一些值得注意的地方，想约您聊聊接下来的护理重点～`,
      );
    case 'SHIPMENT_FOLLOWUP':
      return pick(
        `${hi}，${me}您购买的商品已经发出，记得查收物流并核对包装，收到后使用上有任何问题随时联系我。`,
        `${hi}，您的包裹在路上了～收到货后可以先检查一下商品是否完好，${me}随时为您解答物流和使用问题。`,
      );
    case 'RETURN_VISIT':
      return pick(
        `${hi}，${me}您的退货我们已经收到并跟进处理，想跟您确认一下退回商品的情况，感谢您的理解与配合。`,
        `${hi}，关于您的退货申请，${me}这边想回访一下具体原因和处理进度，有任何疑问都可以随时告诉我。`,
      );
    default:
      return pick(
        `${hi}，${me}想跟您确认一下最近的情况${storeHint}，有任何需要或疑问随时联系我。`,
        `${hi}，${store ?? '我们'}这边一直记挂着您，${me}想了解下您近期的感受，方便时回复我一下～`,
      );
  }
}
