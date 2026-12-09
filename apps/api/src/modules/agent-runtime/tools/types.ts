import type { z } from 'zod';

/** 工具执行上下文：审计归属（vision 红线 8）；写操作工具经 staff* 字段取员工会话身份 */
export interface ToolExecContext {
  adminId: string;
  /** 员工场景（staff 模块独立注册表）专有：操作人一物一码 staff_staff.id；admin 场景不设 */
  staffExtId?: number;
  /** 员工写操作扩展（M5-T create_tasks）：会话 tier / 辖区节点 / 姓名，构造 StaffIdentity 用 */
  staffScope?: 'HQ' | 'DEALER' | 'STORE' | 'SELF';
  staffDealerId?: number;
  staffName?: string;
  /** P1 角色化：业务身份（guide/expert，影子记录带出）随 ctx 进构造的 StaffIdentity */
  staffIdentities?: Array<'guide' | 'expert'>;
}

/**
 * 业务工具定义（MCP tool spec 形状）。
 *
 * - name/description/inputSchema 与 MCP `tools/list` 一一对应；
 *   未来暴露真 MCP server 时，同一份定义直接映射 @modelcontextprotocol/sdk，
 *   注册表是唯一改动点。
 * - inputSchema 用 zod（项目验证 SSOT）；注册表负责 z.toJSONSchema() 派生
 *   跨界 JSON Schema（OpenAI tools / MCP）。**禁用 transform/catch**（纯声明式），
 *   保证 zod → JSON Schema 无损。
 * - execute 返回扁平 JSON（金额同时给 Fen 原值 + amountYuan 字符串，避免 LLM 做算术）。
 */
export interface AgentToolDef {
  /** MCP 形状：snake_case 全局唯一 */
  name: string;
  /** 中文短名（前端工具徽章展示） */
  label: string;
  /** 数据平台归属（展示元数据，仅管理端工具清单/白名单分组用，不进 LLM 规格）：
   *  meiliclub = 品牌商城本地；itemcode = 一物一码（签名通道跨平台查） */
  platform: 'meiliclub' | 'itemcode';
  /** 给 LLM 的用途说明（何时该调用、返回什么） */
  description: string;
  /** 纯声明式 zod object（无 transform/catch） */
  inputSchema: z.ZodType<unknown>;
  execute: (args: unknown, ctx: ToolExecContext) => Promise<Record<string, unknown>>;
}
