import { z } from 'zod';
import type { AgentToolDef, ToolExecContext } from '../../agent-runtime/tools/types';
import { staffIdentityFromCtx } from './staff-task.tools';
import type { StaffPerformanceDraftService } from '../services/staff-performance-draft.service';

/**
 * 员工端口述业绩草稿工具（M4-C，L2 草稿）。
 *
 * 底线与 create_tasks 同款：
 * - inputSchema **绝不含范围参数**（staffExtId/scope/dealerId）——会话身份由 execute
 *   从 ctx 取（守卫挂载），模型不可传；产品字典也按会话 staffExtId 服务端拉取；
 * - 只出草稿不落库：execute 只调 StaffPerformanceDraftService（LLM 整理），不写任何
 *   业务表；登记提交永远由员工在业绩登记页人工核对后走 mono 原接口；
 * - 手机号不进模型：入参只有口述文本与页面线索（码/产品名），出参无私密字段。
 */
export function buildStaffPerformanceTools(drafts: StaffPerformanceDraftService): AgentToolDef[] {
  return [draftPerformanceTool(drafts)];
}

function draftPerformanceTool(drafts: StaffPerformanceDraftService): AgentToolDef {
  return {
    name: 'draft_performance',
    label: '业绩口述草稿',
    platform: 'meiliclub',
    description:
      '把员工口述的业绩登记内容整理成结构化草稿（产品码/产品名/笔数/顾客称呼/备注）。只出草稿不落库：草稿供员工在业绩登记页核对回填，正式登记必须员工本人扫码/核对后在页面手动提交，本工具绝不代替提交。适用：员工说「帮我登记一下业绩」「今天给王女士做了焕颜精华，你整理一下」这类口述整理请求；员工直接问数据或要求登记提交时不要调用。',
    inputSchema: z.object({
      text: z.string().min(2).max(1000).describe('口述原文（逐字保留，不要改写）'),
      code: z.string().max(64).optional().describe('对话/页面里已知的产品码（仅在明确出现时传）'),
      productName: z.string().max(64).optional().describe('对话里明确提到的产品名（可省略）'),
    }),
    execute: async (args, ctx) => {
      const { text, code, productName } = (args ?? {}) as {
        text?: string;
        code?: string;
        productName?: string;
      };
      if (!text || text.trim().length < 2) {
        throw new Error('口述内容太短，请让员工完整说一遍');
      }
      const staff = staffIdentityFromCtx(ctx);
      const response = await drafts.draft(staff, {
        text,
        ...(code ? { code } : {}),
        ...(productName ? { productName } : {}),
      });
      const d = response.draft;
      const summary = response.degraded
        ? (response.issues[0] ?? 'AI 没能整理口述，请在业绩登记页手动填写')
        : d.codeValue
          ? `草稿已出（码 ${d.codeValue}${d.productName ? ` · ${d.productName}` : ''}），请在业绩登记页核对后手动提交`
          : `草稿已出但缺产品码（${response.missing[0] ?? '请扫码或手输'}），请在业绩登记页补码后提交`;
      return {
        summary,
        ...response,
      };
    },
  };
}
