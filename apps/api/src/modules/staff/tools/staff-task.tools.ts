import { z } from 'zod';
import type { AgentToolDef, ToolExecContext } from '../../agent-runtime/tools/types';
import type { StaffIdentity } from '../staff.tokens';
import type { StaffTasksService } from '../services/staff-tasks.service';

/**
 * 员工端写操作工具（M5-T create_tasks + M4-A urge_task/reschedule_task）。
 *
 * 底线：
 * - 服务端强制 = StaffTasksService 的角色矩阵/范围校验（SELF 一律 403，店长/经销商
 *   类型白名单、指派范围与任务可见性都在 service），工具层不做第二套判定；
 * - 工具描述注明「仅店长及以上可用」：模型对美容师先礼貌拒答，服务端 403 兜底
 *   （注册表把异常以 isError 回喂模型，模型据此向用户解释）；
 * - 指派/范围参数只有目标线索（create_tasks 的 staffAccountId/beauticianExternalId），
 *   无范围自由度——范围标记一律服务端按会话解析落库；urge/reschedule 连目标线索都
 *   不收（只有 taskId），任务可见性由服务端按会话范围过滤（越权 id 按 404 处理）；
 * - 确认流照 create_tasks 现行机制：直接执行，无 PENDING 审计动作；执行成败都由
 *   StaffAgentService 落 staff_agent_runs.actions（result 含 isError 即失败有痕）。
 */
export function buildStaffTaskTools(tasks: StaffTasksService): AgentToolDef[] {
  return [createTasksTool(tasks), urgeTaskTool(tasks), rescheduleTaskTool(tasks)];
}

/** 从执行上下文构造会话身份（守卫经 staff-agent 注入）；缺失即编程错误，直接抛。
 *  M4-C 起供同目录其他写/草稿工具复用（staff-performance.tools）。 */
export function staffIdentityFromCtx(ctx: ToolExecContext): StaffIdentity {
  if (
    !ctx.adminId ||
    typeof ctx.staffExtId !== 'number' ||
    !ctx.staffScope ||
    typeof ctx.staffDealerId !== 'number'
  ) {
    throw new Error('员工会话上下文缺失（staffScope/staffDealerId）');
  }
  return {
    accountId: ctx.adminId,
    staffExtId: ctx.staffExtId,
    scope: ctx.staffScope,
    dealerId: ctx.staffDealerId,
    name: ctx.staffName ?? '',
    identities: ctx.staffIdentities ?? [],
  };
}

function createTasksTool(tasks: StaffTasksService): AgentToolDef {
  return {
    name: 'create_tasks',
    label: '建任务',
    platform: 'meiliclub',
    description:
      '创建跟进任务并可派给本店/辖区员工。仅店长及以上角色可用：当前用户是美容师（本人身份）时不能建任务，请礼貌说明暂不支持自己给自己建任务，不要调用本工具。任务标题要具体可执行（如「回访王女士，确认护理效果」）。',
    inputSchema: z.object({
      title: z.string().min(1).max(120).describe('任务标题（具体、可执行）'),
      note: z.string().max(500).optional().describe('补充说明（背景/要求），可省略'),
      triggerAt: z
        .string()
        .max(40)
        .optional()
        .describe('期望触发时间（ISO 8601 字符串）；省略 = 立即'),
      staffAccountId: z
        .string()
        .max(191)
        .optional()
        .describe('指派给某位员工的会话账号 id（仅在上下文中有明确目标时传）'),
      beauticianExternalId: z
        .number()
        .int()
        .optional()
        .describe('指派给某位美容师的外部 id（仅在上下文中有明确目标时传）'),
    }),
    execute: async (args, ctx) => {
      const { title, note, triggerAt, staffAccountId, beauticianExternalId } = (args ?? {}) as {
        title?: string;
        note?: string;
        triggerAt?: string;
        staffAccountId?: string;
        beauticianExternalId?: number;
      };
      if (!title) {
        throw new Error('任务标题不能为空');
      }
      let trigger: Date | undefined;
      if (triggerAt) {
        trigger = new Date(triggerAt);
        if (Number.isNaN(trigger.getTime())) {
          throw new Error('triggerAt 格式不正确，请传 ISO 8601 时间字符串');
        }
      }
      const staff = staffIdentityFromCtx(ctx);
      const task = await tasks.create(staff, {
        title,
        taskType: 'STAFF_FOLLOW_UP',
        subjectType: 'OTHER',
        priority: 0,
        note,
        triggerAt: trigger,
        staffAccountId,
        beauticianExternalId,
      });
      return {
        summary: `已创建任务「${task.title ?? title}」${task.staffAccountId || task.beauticianExternalId ? '（已指派）' : ''}`,
        taskId: task.id,
        taskType: task.taskType,
        status: task.status,
        triggerAt: task.triggerAt,
        assigned: Boolean(task.staffAccountId || task.beauticianExternalId),
      };
    },
  };
}

/** 催办任务（M4-A）：提优先级 + 计数，服务端范围过滤（SELF 403 / 范围外 404 都在 service） */
function urgeTaskTool(tasks: StaffTasksService): AgentToolDef {
  return {
    name: 'urge_task',
    label: '催办任务',
    platform: 'meiliclub',
    description:
      '催办一条跟进任务：把任务优先级调高并记录催办痕迹，适合任务临期未办、他人跟进慢或顾客追问进度时使用。仅店长及以上角色可用：当前用户是美容师（本人身份）时不能催办，请礼貌说明暂不支持，不要调用本工具。需要任务的 id（先从任务列表/详情拿到）；催办不会改变任务的结果状态。',
    inputSchema: z.object({
      taskId: z.string().min(1).max(64).describe('要催办的任务 id'),
      note: z
        .string()
        .max(200)
        .optional()
        .describe('催办备注（如「顾客今天到店，请优先处理」），可省略'),
    }),
    execute: async (args, ctx) => {
      const { taskId, note } = (args ?? {}) as { taskId?: string; note?: string };
      if (!taskId) {
        throw new Error('taskId 不能为空');
      }
      const staff = staffIdentityFromCtx(ctx);
      const task = await tasks.urge(staff, taskId, note);
      const payload = (task.payload ?? {}) as Record<string, unknown>;
      const urgeCount = typeof payload.urgeCount === 'number' ? payload.urgeCount : undefined;
      return {
        summary: `已催办「${task.title ?? taskId}」${urgeCount != null ? `（累计催办 ${urgeCount} 次）` : ''}，优先级已提高到 ${task.priority}`,
        taskId: task.id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        urgeCount,
      };
    },
  };
}

/** 任务改期（M4-A）：只动 triggerAt，服务端范围过滤同上 */
function rescheduleTaskTool(tasks: StaffTasksService): AgentToolDef {
  return {
    name: 'reschedule_task',
    label: '任务改期',
    platform: 'meiliclub',
    description:
      '把一条跟进任务改期到新的触发时间（只改时间，不改任务内容）。仅店长及以上角色可用：当前用户是美容师（本人身份）时不能改期，请礼貌说明暂不支持，不要调用本工具。需要任务 id 与新的触发时间 triggerAt（ISO 8601 字符串，如 2026-12-12T10:00:00+08:00），可附一句改期原因；用户说「改到周五」这类模糊时间时先换算成具体日期时间再调用。',
    inputSchema: z.object({
      taskId: z.string().min(1).max(64).describe('要改期的任务 id'),
      triggerAt: z.string().min(1).max(40).describe('新的触发时间（ISO 8601 字符串）'),
      reason: z.string().max(200).optional().describe('改期原因，可省略'),
    }),
    execute: async (args, ctx) => {
      const { taskId, triggerAt, reason } = (args ?? {}) as {
        taskId?: string;
        triggerAt?: string;
        reason?: string;
      };
      if (!taskId) {
        throw new Error('taskId 不能为空');
      }
      if (!triggerAt) {
        throw new Error('triggerAt 不能为空，请传 ISO 8601 时间字符串');
      }
      const trigger = new Date(triggerAt);
      if (Number.isNaN(trigger.getTime())) {
        throw new Error('triggerAt 格式不正确，请传 ISO 8601 时间字符串');
      }
      const staff = staffIdentityFromCtx(ctx);
      const task = await tasks.reschedule(staff, taskId, { triggerAt: trigger, reason });
      return {
        summary: `已把「${task.title ?? taskId}」改期到 ${task.triggerAt}`,
        taskId: task.id,
        title: task.title,
        status: task.status,
        triggerAt: task.triggerAt,
      };
    },
  };
}
