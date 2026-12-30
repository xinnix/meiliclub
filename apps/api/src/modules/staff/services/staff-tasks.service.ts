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
  StaffTaskListQuery,
} from '@meiliclub/shared';
import {
  COPILOT_TASK_TYPE_META,
  STAFF_ROLE_TASK_MATRIX,
  sanitizeCustomerName,
  scrubWechatPlaceholder,
} from '@meiliclub/shared';
import type {
  StaffStatsResponse,
  StaffStatsSummary,
  StaffTaskDetail,
  StaffTaskView,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { StaffAiTextService } from './staff-ai-text.service';
import { StaffTaskScopeService } from './staff-task-scope.service';
import { StaffAgentAuditService } from './staff-agent-audit.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { UserServiceProfileService } from '../../service-desk/services/user-service-profile.service';
import { KfComplianceService } from '../../conversation/services/kf-compliance.service';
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
    const task = await this.prisma.copilotTask.findFirst({
      where: this.scope.with(staff, { id }),
      select: TASK_SELECT,
    });
    if (!task) throw new NotFoundException('任务不存在');
    const externalUserId = await this.resolveCustomerExternalUserId(task.userId);
    return { ...toView(task), externalUserId };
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

  /** 登记结果（未接通/已联系/有意向/已复购），仅 PENDING 可流转 */
  async complete(staff: StaffIdentity, id: string, input: StaffCompleteTaskInput) {
    const task = await this.get(staff, id);
    if (task.status !== 'PENDING') throw new ForbiddenException('任务已处理');
    const { count } = await this.prisma.copilotTask.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: 'DONE',
        outcome: input.outcome,
        doneAt: new Date(),
        handledBy: `staff:${staff.accountId}`,
        ...(input.note
          ? {
              payload: {
                ...((task.payload as object) ?? {}),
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
   * 生成回访话术（staff_script 场景）：点开任务卡才生成，生成后缓存在任务 payload.suggestText。
   * M3-C 上下文升级：任务挂了顾客（userId）时注入顾客要点 + 可注入记忆行（抄侧栏 prepare 模式，
   * 双预算截断）；手机号永不进模型上下文（红线 1）。
   * 违禁词（照 remix 先例）：LLM 产物过 KfComplianceService.checkWords——命中自动重写一次
   * （提示词注入命中词），仍命中 422 且不写缓存；降级模板文案为静态安全文案，不过词表。
   * 模型故障退模板文案；命中缓存不再调模型（拆分方案 §4.3 通用约定）。
   */
  async script(staff: StaffIdentity, id: string) {
    const task = await this.get(staff, id);
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    if (typeof payload.suggestText === 'string' && payload.suggestText.trim()) {
      return { script: payload.suggestText, cached: true, degraded: false };
    }
    const fallback = `${task.title ?? '顾客跟进'}：您好，想跟您确认一下最近的使用感受，有需要随时找我。`;
    const baseSystemPrompt =
      '你是门店美容师的回访助手。写一段 80 字以内的中文回访话术，礼貌、具体、不承诺疗效、不索要隐私信息。只依据给定的任务标题。';
    const customerContext = task.userId
      ? await this.buildCustomerScriptContext(task.userId).catch(() => null)
      : null;
    const systemPrompt = customerContext
      ? `${baseSystemPrompt}\n\n## 顾客要点（内部参考，写进话术时不得出现手机号等隐私信息，也绝不逐字罗列要点）\n${customerContext}`
      : baseSystemPrompt;
    const userContent = JSON.stringify({
      title: task.title,
      taskType: task.taskType,
      subjectType: task.subjectType,
    });
    let built = await this.ai.generate({
      sceneKey: 'staff_script',
      staff,
      systemPrompt,
      userContent,
      fallbackText: fallback,
      refType: 'copilotTask',
      refId: id,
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
            title: task.title,
            taskType: task.taskType,
            subjectType: task.subjectType,
            bannedWords: firstCheck.words,
            rewriteRequirement: '改写或删除上述不合规表述，改后不得再出现',
          }),
          fallbackText: fallback,
          refType: 'copilotTask',
          refId: id,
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

    await this.prisma.copilotTask.update({
      where: { id },
      data: { payload: { ...payload, suggestText: built.text } as Prisma.InputJsonValue },
    });
    return { script: built.text, cached: false, degraded: built.degraded };
  }

  /**
   * 顾客要点上下文（话术注入，控制长度）：资料一行 + 绑定一行 + 近 3 单一行 + 记忆段
   * （buildMemorySection：自述偏好 + 记忆卡，双预算截断；aiPersonalization 关闸时记忆段为空）。
   * 手机号绝不进上下文——select 不取 phone。
   */
  private async buildCustomerScriptContext(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        nickname: true,
        pointsBalance: true,
        level: { select: { name: true } },
      },
    });
    if (!user) return null;
    const [binding, orders, memoryRows] = await Promise.all([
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
    const memorySection = await this.userProfile
      .buildMemorySection(userId, { contactMemories: memoryRows })
      .catch(() => undefined);

    const lines = [
      `顾客：${sanitizeCustomerName(user.nickname) ?? '顾客'}（${user.level?.name ?? '无等级'}，积分 ${user.pointsBalance}）`,
      binding
        ? `绑定：${binding.store?.name ?? '未绑门店'}${binding.storeStaff?.name ? ` · 美容师 ${binding.storeStaff.name}` : ''}`
        : '绑定：未绑定门店',
      orders.length
        ? `近期订单：${orders
            .map(
              (o) =>
                `${o.items.map((i) => i.product.name).join('、') || o.product?.name || '商品'}（${o.status === 'COMPLETED' ? '已完成' : o.status === 'PAID' ? '已支付' : o.status === 'SHIPPED' ? '已发货' : '进行中'}）`,
            )
            .join('；')}`
        : '近期订单：暂无',
    ];
    return [lines.join('\n'), memorySection].filter(Boolean).join('\n').slice(0, 1200);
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
