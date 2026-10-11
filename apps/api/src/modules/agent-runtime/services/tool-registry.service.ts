import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { AgentToolDef, ToolExecContext } from '../tools/types';

/** OpenAI tools 协议的 function 规格（也兼容未来 MCP tools/list 映射） */
export interface ToolFunctionSpec {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/**
 * 业务工具注册表（MCP tool spec 形状，进程内直执行）。
 *
 * 单一职责：登记 AgentToolDef → 派生 LLM 侧规格 → 校验并执行。
 * 入参 parse 失败返回 isError 结果（LLM 可自纠重试），不 throw 断流。
 * 所有调用经 audit 日志（vision 红线 8：可解释/可审计）。
 */
@Injectable()
export class ToolRegistryService {
  private readonly logger = new Logger(ToolRegistryService.name);
  private readonly tools = new Map<string, AgentToolDef>();

  register(defs: AgentToolDef[]): void {
    for (const def of defs) {
      if (this.tools.has(def.name)) {
        throw new Error(`工具名重复: ${def.name}`);
      }
      this.tools.set(def.name, def);
    }
  }

  list(): AgentToolDef[] {
    return [...this.tools.values()];
  }

  /** OpenAI tools 协议规格（zod → JSON Schema 派生）；allow = 工具白名单，undefined/省略 = 全量（存量行为） */
  toToolSpecs(allow?: readonly string[]): ToolFunctionSpec[] {
    const set = allow ? new Set(allow) : null;
    return this.list()
      .filter((def) => !set || set.has(def.name))
      .map((def) => ({
        type: 'function' as const,
        function: {
          name: def.name,
          description: def.description,
          parameters: z.toJSONSchema(def.inputSchema) as Record<string, unknown>,
        },
      }));
  }

  /** 校验并执行；返回给 LLM 的 content 字符串 + 结构化结果。allow = 工具白名单（双保险：防 LLM 幻觉调用未授权工具） */
  async execute(
    name: string,
    rawArgs: unknown,
    ctx: ToolExecContext,
    allow?: readonly string[],
  ): Promise<{ ok: boolean; content: string; result: Record<string, unknown> }> {
    const def = this.tools.get(name);
    if (!def) {
      return {
        ok: false,
        content: `未知工具: ${name}`,
        result: { isError: true, error: `未知工具: ${name}` },
      };
    }
    if (allow && !allow.includes(name)) {
      this.logger.warn(`[tool] admin=${ctx.adminId} tool=${name} 不在白名单内，拒绝执行`);
      return {
        ok: false,
        content: `工具不在当前场景授权清单内: ${name}`,
        result: { isError: true, error: `工具不在当前场景授权清单内: ${name}` },
      };
    }

    const startedAt = Date.now();
    let args: unknown;
    try {
      args = def.inputSchema.parse(rawArgs ?? {});
    } catch (err) {
      const issue =
        err instanceof z.ZodError
          ? err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
          : String(err);
      this.logger.warn(`[tool] admin=${ctx.adminId} tool=${name} 参数校验失败: ${issue}`);
      return {
        ok: false,
        content: `参数校验失败: ${issue}`,
        result: { isError: true, error: `参数校验失败: ${issue}` },
      };
    }

    try {
      const result = await def.execute(args, ctx);
      this.logger.log(
        `[tool] admin=${ctx.adminId} tool=${name} ok=true ms=${Date.now() - startedAt} args=${JSON.stringify(args).slice(0, 500)}`,
      );
      return { ok: true, content: JSON.stringify(result), result };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `[tool] admin=${ctx.adminId} tool=${name} ok=false ms=${Date.now() - startedAt} error=${message}`,
      );
      return {
        ok: false,
        content: `工具执行失败: ${message}`,
        result: { isError: true, error: message },
      };
    }
  }
}
