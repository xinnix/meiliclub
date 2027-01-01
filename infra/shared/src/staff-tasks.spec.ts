import { describe, expect, it } from 'vitest';
import {
  AgentProfileSceneKeySchema,
  CreateCopilotTaskSchema,
  EVENT_CATALOG,
  ITEMCODE_EVENT_TYPES,
  LlmSceneKeyLabels,
  StaffRoleTaskRuleSchema,
  StaffScriptTaskSchema,
  STAFF_LOCAL_RULE_EVENTS,
  STAFF_ROLE_TASK_MATRIX,
  STAFF_TASK_OUTCOME_LABELS,
  STAFF_TASK_RULE_DEFS,
  StaffStatsResponseSchema,
  resolveStaffTaskCategory,
  staffTaskResultOptions,
} from './index.js';

/**
 * D1 契约守护（推进计划 §六 陷阱 2/3/9）：
 * - 货事件类型必须先登记进 EVENT_CATALOG，否则 EventService.emit 静默丢弃；
 * - 新场景 key 三处（枚举 / 对照表 / seed）齐全；
 * - 货事件名 = OUTBOX_EVENT_TYPES 本名（无别名）。
 */
describe('D1 事件目录登记（陷阱 2：未登记静默丢弃）', () => {
  it('八条规范货事件键全部登记', () => {
    for (const type of ITEMCODE_EVENT_TYPES) {
      expect(EVENT_CATALOG[type], `缺登记: ${type}`).toBeDefined();
      expect(EVENT_CATALOG[type].source).toBe('itemcode');
    }
  });

  it('本地两条顾客事件仍在目录内（立即生效）', () => {
    for (const type of STAFF_LOCAL_RULE_EVENTS) {
      expect(EVENT_CATALOG[type]).toBeDefined();
    }
  });

  it('规则白名单 = 本地四条 + 入站事件（除收件箱直处理两条），(eventType, taskType) 复合唯一', () => {
    const pairs = STAFF_TASK_RULE_DEFS.map((d) => `${d.eventType}/${d.taskType ?? ''}`);
    // M3-R：同事件多规则靠 taskType 区分，(eventType, taskType) 复合键唯一
    expect(new Set(pairs).size).toBe(pairs.length);
    const eventTypes: readonly string[] = STAFF_TASK_RULE_DEFS.map((d) => d.eventType);
    // 收件箱直处理、不建规则：staff.deactivated（停用）/ staff.points_changed（D5-A 员工积分入账）
    // / org.projection（P1 组织人员主数据投影）
    const DIRECT_PROCESSED = ['staff.deactivated', 'staff.points_changed', 'org.projection'];
    for (const t of [...STAFF_LOCAL_RULE_EVENTS, ...ITEMCODE_EVENT_TYPES]) {
      if (DIRECT_PROCESSED.includes(t)) continue;
      expect(eventTypes).toContain(t);
    }
    // 同事件多规则共存实例：核销领分 → 售后回访 + 复购提醒
    expect(
      STAFF_TASK_RULE_DEFS.filter((d) => d.eventType === 'customer.points_claimed').map(
        (d) => d.taskType,
      ),
    ).toEqual(['AFTERSALE_VISIT', 'REPURCHASE_REMIND']);
  });
});

describe('D1 场景 key 三处登记（陷阱 3）', () => {
  it('staff_today / staff_script 在场景枚举内', () => {
    expect(AgentProfileSceneKeySchema.safeParse('staff_today').success).toBe(true);
    expect(AgentProfileSceneKeySchema.safeParse('staff_script').success).toBe(true);
    expect(AgentProfileSceneKeySchema.safeParse('staff_info_digest').success).toBe(true);
  });

  it('对照表 LlmSceneKeyLabels 覆盖每个场景键', () => {
    for (const key of AgentProfileSceneKeySchema.options) {
      expect(LlmSceneKeyLabels[key], `缺标签: ${key}`).toBeTruthy();
    }
    expect(LlmSceneKeyLabels.staff_today).toBe('员工端早报');
  });
});

/**
 * M5-T 契约守护：角色×任务矩阵（拍板：SELF 一刀切禁建）+ stats 响应形态。
 */
describe('M5-T 角色×任务矩阵', () => {
  it('SELF 无白名单（一刀切禁建）且不可指派', () => {
    expect(STAFF_ROLE_TASK_MATRIX.SELF.creatableTaskTypes).toHaveLength(0);
    expect(STAFF_ROLE_TASK_MATRIX.SELF.assignableScope).toBe('NONE');
  });

  it('STORE/DEALER/HQ 仅可建 STAFF_FOLLOW_UP（强类型任务只由事件规则生成）', () => {
    for (const scope of ['STORE', 'DEALER', 'HQ'] as const) {
      expect(STAFF_ROLE_TASK_MATRIX[scope].creatableTaskTypes).toEqual(['STAFF_FOLLOW_UP']);
    }
  });

  it('可指派范围语义：STORE=本店 / DEALER=本级+下级 / HQ=任意', () => {
    expect(STAFF_ROLE_TASK_MATRIX.STORE.assignableScope).toBe('OWN_STORE');
    expect(STAFF_ROLE_TASK_MATRIX.DEALER.assignableScope).toBe('DEALER_SUBTREE');
    expect(STAFF_ROLE_TASK_MATRIX.HQ.assignableScope).toBe('ANY');
  });

  it('矩阵条目过 zod 校验（StaffRoleTaskRuleSchema）', () => {
    for (const scope of ['SELF', 'STORE', 'DEALER', 'HQ'] as const) {
      expect(StaffRoleTaskRuleSchema.safeParse(STAFF_ROLE_TASK_MATRIX[scope]).success).toBe(true);
    }
    expect(StaffRoleTaskRuleSchema.safeParse({ creatableTaskTypes: ['NOPE'] }).success).toBe(false);
  });
});

describe('M5-T stats 响应契约（StaffStatsResponseSchema）', () => {
  it('解析 SELF 个人型形态', () => {
    const parsed = StaffStatsResponseSchema.parse({
      summary: { type: 'self', title: '我的任务', done: 18, total: 21, foot: '复购 3 单' },
      monthly: { todayTasks: 5, completedTasks: 3, pendingTasks: 2, monthlyTasks: 156 },
    });
    expect(parsed.summary.type).toBe('self');
  });

  it('解析 STORE 个人型+按员工 rows 形态（rows 字段名：todo/done/pct）', () => {
    const parsed = StaffStatsResponseSchema.parse({
      summary: {
        type: 'self',
        title: '按员工汇总',
        done: 6,
        total: 9,
        foot: '复购 1 单',
        rows: [{ name: '王倩', sub: '美导', todo: 6, done: 3, pct: 33.3 }],
      },
      monthly: { todayTasks: 5, completedTasks: 3, pendingTasks: 2, monthlyTasks: 156 },
    });
    expect(parsed.summary.rows?.[0]).toMatchObject({ name: '王倩', done: 3 });
  });

  it('解析 DEALER/HQ people 型形态（无个人字段也合法）', () => {
    const parsed = StaffStatsResponseSchema.parse({
      summary: {
        type: 'people',
        title: '按门店汇总',
        rows: [{ name: '拱墅店', sub: '店长 黄敏', todo: 14, done: 6, pct: 30 }],
      },
      monthly: { todayTasks: 0, completedTasks: 0, pendingTasks: 0, monthlyTasks: 0 },
    });
    expect(parsed.summary.type).toBe('people');
  });

  it('拒绝坏形态（缺 monthly / rows 缺字段 / 未知 type）', () => {
    expect(
      StaffStatsResponseSchema.safeParse({ summary: { type: 'self', title: 'x' } }).success,
    ).toBe(false);
    expect(
      StaffStatsResponseSchema.safeParse({
        summary: { type: 'self', title: 'x', rows: [{ name: 'x' }] },
        monthly: { todayTasks: 0, completedTasks: 0, pendingTasks: 0, monthlyTasks: 0 },
      }).success,
    ).toBe(false);
    expect(
      StaffStatsResponseSchema.safeParse({
        summary: { type: 'nope', title: 'x' },
        monthly: { todayTasks: 0, completedTasks: 0, pendingTasks: 0, monthlyTasks: 0 },
      }).success,
    ).toBe(false);
  });

  it('CreateCopilotTaskSchema：WECOM_SIDEBAR 缺 contactId 拒绝；STAFFAPP 放开且 taskType 限白名单', () => {
    expect(
      CreateCopilotTaskSchema.safeParse({ taskType: 'FOLLOW_UP', title: '跟进' }).success,
    ).toBe(false);
    const sidebar = CreateCopilotTaskSchema.safeParse({
      contactId: 'c1',
      taskType: 'FOLLOW_UP',
      title: '跟进',
    });
    expect(sidebar.success).toBe(true);
    if (sidebar.success) expect(sidebar.data.surface).toBe('WECOM_SIDEBAR');

    expect(
      CreateCopilotTaskSchema.safeParse({
        surface: 'STAFFAPP',
        taskType: 'RECEIVE_PENDING', // 强类型任务不开放 admin 手建
        title: '跟进',
      }).success,
    ).toBe(false);
    const staffapp = CreateCopilotTaskSchema.safeParse({
      surface: 'STAFFAPP',
      taskType: 'STAFF_FOLLOW_UP',
      title: '门店跟进',
      staffAccountId: 'acct_1',
      beauticianExternalId: 301,
      storeId: 'store_1',
      dealerExternalId: 88,
    });
    expect(staffapp.success).toBe(true);
  });
});

describe('员工端任务详情契约（分类 / 结果选项 / script 入参）', () => {
  it('分类：PERFORMANCE_DEADLINE 优先 PERFORMANCE（即使挂 userId/USER）', () => {
    expect(
      resolveStaffTaskCategory({
        taskType: 'PERFORMANCE_DEADLINE',
        userId: 'u_1',
        subjectType: 'USER',
      }),
    ).toBe('PERFORMANCE');
  });

  it('分类：顾客任务类型全部归 CUSTOMER（含 RETURN_VISIT，不含 ESCALATION）', () => {
    for (const taskType of [
      'RECEPTION_PREP',
      'AFTERSALE_VISIT',
      'NEW_CUSTOMER_VISIT',
      'REPURCHASE_REMIND',
      'PERFORMANCE_VISIT',
      'SKIN_TEST_VISIT',
      'SHIPMENT_FOLLOWUP',
      'RETURN_VISIT',
      'REPURCHASE',
      'FOLLOW_UP',
    ]) {
      expect(resolveStaffTaskCategory({ taskType }), taskType).toBe('CUSTOMER');
    }
    expect(resolveStaffTaskCategory({ taskType: 'ESCALATION' })).toBe('GENERIC');
  });

  it('分类：任意 userId 非空且 subjectType USER/CONTACT → CUSTOMER（含手建 STAFF_FOLLOW_UP）', () => {
    expect(
      resolveStaffTaskCategory({
        taskType: 'STAFF_FOLLOW_UP',
        userId: 'u_1',
        subjectType: 'CONTACT',
      }),
    ).toBe('CUSTOMER');
    expect(resolveStaffTaskCategory({ taskType: 'STAFF_FOLLOW_UP', subjectType: 'OTHER' })).toBe(
      'GENERIC',
    );
    expect(resolveStaffTaskCategory({ taskType: 'UNKNOWN_TYPE', userId: null })).toBe('GENERIC');
  });

  it('分类：货物/单据类归 GOODS', () => {
    for (const taskType of [
      'RECEIVE_PENDING',
      'RECEIVE_AUTO_SOON',
      'RECEIPT_ABNORMAL',
      'RETURN_ESCALATION',
      'STOCK_WARNING',
      'STOCK_MIXED_CHECK',
    ]) {
      expect(resolveStaffTaskCategory({ taskType }), taskType).toBe('GOODS');
    }
  });

  it('结果选项：CUSTOMER 四值；其余三值；标签中文齐全', () => {
    expect(staffTaskResultOptions('CUSTOMER').map((o) => o.value)).toEqual([
      'NOT_REACHED',
      'CONTACTED',
      'INTERESTED',
      'REPURCHASED',
    ]);
    for (const c of ['GOODS', 'PERFORMANCE', 'GENERIC'] as const) {
      expect(staffTaskResultOptions(c)).toEqual([
        { value: 'IN_PROGRESS', label: '进行中' },
        { value: 'COMPLETED', label: '已完成' },
        { value: 'CANCELLED', label: '已取消' },
      ]);
    }
    expect(STAFF_TASK_OUTCOME_LABELS.IN_PROGRESS).toBe('进行中');
    expect(STAFF_TASK_OUTCOME_LABELS.COMPLETED).toBe('已完成');
    expect(STAFF_TASK_OUTCOME_LABELS.CANCELLED).toBe('已取消');
  });

  it('StaffScriptTaskSchema：空对象与 {shift} 合法，未知字段拒绝', () => {
    expect(StaffScriptTaskSchema.safeParse({}).success).toBe(true);
    expect(StaffScriptTaskSchema.safeParse({ shift: true }).success).toBe(true);
    expect(StaffScriptTaskSchema.safeParse({ foo: 1 }).success).toBe(false);
  });
});
