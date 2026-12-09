import { z } from 'zod';
import type { AgentToolDef, ToolExecContext } from '../../agent-runtime/tools/types';
import type { StaffIdentity } from '../staff.tokens';
import type { StaffTasksService } from '../services/staff-tasks.service';

/**
 * 员工端写操作工具（M5-T）：create_tasks——AI 对话建任务。
 *
 * 底线：
 * - 服务端强制 = StaffTasksService.create 的角色×任务矩阵（SELF 一律 403，店长/经销商
 *   类型白名单与指派范围校验都在 service），工具层不做第二套判定；
 * - 工具描述注明「仅店长及以上可建任务」：模型对美容师先礼貌拒答，服务端 403 兜底
 *   （注册表把异常以 isError 回喂模型，模型据此向用户解释）；
 * - 指派参数只有目标线索（staffAccountId/beauticianExternalId），无范围自由度——
   范围标记一律服务端按会话解析落库。
 */
export function buildStaffTaskTools(tasks: StaffTasksService): AgentToolDef[] {
  return [createTasksTool(tasks)];
}

/** 从执行上下文构造会话身份（守卫经 staff-agent 注入）；缺失即编程错误，直接抛 */
function staffIdentityFromCtx(ctx: ToolExecContext): StaffIdentity {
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
