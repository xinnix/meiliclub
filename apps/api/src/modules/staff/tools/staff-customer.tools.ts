import { z } from 'zod';
import type { AgentToolDef, ToolExecContext } from '../../agent-runtime/tools/types';
import type { StaffIdentity } from '../staff.tokens';
import type { StaffCustomersService } from '../services/staff-customers.service';

/**
 * 员工端顾客工具（M3-C）：search_customers / get_customer / query_customer_activity（只读）
 * + save_memory（写操作，落待确认，确认后才生效）。
 *
 * 底线（照 staff-mono/staff-task 工具先例）：
 * - inputSchema **绝不含范围参数与真实手机号**——范围服务端按会话解析，
 *   顾客手机号服务端按 customerId 解析（mono 签名通道传输，模型不可见）；
 * - 输出手机号一律打码（maskPhone），任务/记忆内容不夹带明文号码；
 * - save_memory 落「待确认」（staff_agent_actions PENDING），确认后才可注入，
 *   工具描述注明该语义，模型需向用户说明「已记录，待您确认」。
 */
export function buildStaffCustomerTools(customers: StaffCustomersService): AgentToolDef[] {
  return [
    searchCustomersTool(customers),
    getCustomerTool(customers),
    saveMemoryTool(customers),
    queryCustomerActivityTool(customers),
  ];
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

const MEMORY_TYPE_ENUM = [
  'PREFERENCE',
  'TABOO',
  'CYCLE',
  'HISTORY',
  'CONTEXT',
  'AUTHORIZATION',
] as const;

const memoryTypeDescription =
  '记忆类型：PREFERENCE=偏好 / TABOO=禁忌（过敏、健康类，需用户二次确认）/ CYCLE=周期 / HISTORY=历史 / CONTEXT=场景 / AUTHORIZATION=授权偏好';

function searchCustomersTool(customers: StaffCustomersService): AgentToolDef {
  return {
    name: 'search_customers',
    label: '搜顾客',
    platform: 'meiliclub',
    description:
      '在「我的顾客」范围内搜索顾客（数据范围由服务端按您的身份解析，无需也不能指定）。keyword 传昵称片段或手机号后 4 位数字；输出手机号已打码。',
    inputSchema: z.object({
      keyword: z
        .string()
        .max(32)
        .optional()
        .describe('昵称关键字或手机号后 4 位，不需要筛选时省略'),
    }),
    execute: async (args, ctx) => {
      const { keyword } = (args ?? {}) as { keyword?: string };
      const result = await customers.searchForTool(staffIdentityFromCtx(ctx), keyword);
      return {
        summary:
          result.total === 0
            ? '您的顾客范围内没有匹配的顾客。'
            : `匹配到 ${result.total} 位顾客，展示前 ${result.rows.length} 位（手机号已打码）。`,
        total: result.total,
        rows: result.rows,
      };
    },
  };
}

function getCustomerTool(customers: StaffCustomersService): AgentToolDef {
  return {
    name: 'get_customer',
    label: '查顾客',
    platform: 'meiliclub',
    description:
      '查看某位顾客的全貌摘要（等级、积分、绑定门店/美容师、最近订单、测肤摘要、记忆要点、待办任务数）。customerId 从 search_customers 的结果里取；仅限您范围内的顾客，范围外直接说明没有该顾客。',
    inputSchema: z.object({
      customerId: z.string().min(1).max(64).describe('顾客 id（search_customers 返回的 id）'),
    }),
    execute: async (args, ctx) => {
      const { customerId } = (args ?? {}) as { customerId?: string };
      if (!customerId) throw new Error('customerId 不能为空');
      const result = await customers.getForTool(staffIdentityFromCtx(ctx), customerId);
      return {
        summary: `顾客「${result.profile.nickname ?? result.profile.phoneMasked ?? '未知'}」：${result.profile.levelName ?? '无等级'}，积分 ${result.profile.pointsBalance}，待办任务 ${result.pendingTaskCount} 件。`,
        ...result,
      };
    },
  };
}

function saveMemoryTool(customers: StaffCustomersService): AgentToolDef {
  return {
    name: 'save_memory',
    label: '记要点',
    platform: 'meiliclub',
    description:
      '把对话中获得的重要顾客信息存为顾客记忆（如过敏史、偏好、复购周期）。写入后为「待确认」状态，需员工在顾客详情页确认后才会生效用于后续话术；回复用户时要说明「已记录，待您确认后生效」。TABOO（过敏/健康）类内容必须与用户核对准确后再写入。',
    inputSchema: z.object({
      customerId: z.string().min(1).max(64).describe('顾客 id（search_customers 返回的 id）'),
      type: z.enum(MEMORY_TYPE_ENUM).describe(memoryTypeDescription),
      subject: z
        .string()
        .min(1)
        .max(12)
        .optional()
        .describe('主题词（如「过敏原」「香型偏好」），省略时按类型取默认主题'),
      content: z.string().min(1).max(200).describe('一句话结论，≤200 字'),
    }),
    execute: async (args, ctx) => {
      const { customerId, type, subject, content } = (args ?? {}) as {
        customerId?: string;
        type?: (typeof MEMORY_TYPE_ENUM)[number];
        subject?: string;
        content?: string;
      };
      if (!customerId || !type || !content) {
        throw new Error('customerId/type/content 不能为空');
      }
      const { memoryId } = await customers.createAiMemory(staffIdentityFromCtx(ctx), customerId, {
        type,
        subject,
        content,
      });
      return {
        summary:
          type === 'TABOO'
            ? '已记录该禁忌要点（待确认）；这是过敏/健康类信息，请提醒员工核对内容后在顾客页确认。'
            : '已记录该要点（待确认），员工在顾客页确认后生效。',
        memoryId,
        status: 'PENDING_CONFIRM',
        type,
      };
    },
  };
}

function queryCustomerActivityTool(customers: StaffCustomersService): AgentToolDef {
  return {
    name: 'query_customer_activity',
    label: '查码记录',
    platform: 'itemcode',
    description:
      '查询某位顾客的一物一码活动摘要（扫码领分/售出核销/业绩登记，按时间倒序）。customerId 从 search_customers 的结果里取；仅限您范围内的顾客。需要顾客手机号已授权，服务端自动解析。',
    inputSchema: z.object({
      customerId: z.string().min(1).max(64).describe('顾客 id（search_customers 返回的 id）'),
    }),
    execute: async (args, ctx) => {
      const { customerId } = (args ?? {}) as { customerId?: string };
      if (!customerId) throw new Error('customerId 不能为空');
      const result = await customers.activityForTool(staffIdentityFromCtx(ctx), customerId);
      return result;
    },
  };
}
