import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';
import type { StaffIdentity } from '../staff.tokens';

export interface StaffAgentRunDraft {
  staff: StaffIdentity;
  sceneKey: string;
  status: 'SUCCESS' | 'ERROR' | 'DEGRADED';
  latencyMs: number;
  toolNames?: string[];
  inputTokens?: number | null;
  outputTokens?: number | null;
  resultSummary?: string | null;
  error?: string | null;
  refType?: string | null;
  refId?: string | null;
  /** 工具调用审计行（只读工具执行 = EXECUTED；确认类动作 = PENDING，留 M2） */
  actions?: Array<{
    toolName: string;
    args?: unknown;
    status?: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED' | 'EXECUTED';
    result?: string | null;
    error?: string | null;
  }>;
}

/**
 * 员工端 agent 运行审计（拆分方案 §4.5）：StaffAgentService 每次运行落一条。
 *
 * 只记谁/场景/工具/耗时/用量/结果摘要，不落 prompt 全文（隐私红线）。
 * 写入 best-effort：审计失败绝不改变 chat/today 返回值或异常行为
 * （LlmTraceService 同款；单测直构时依赖可缺省，静默跳过）。
 */
@Injectable()
export class StaffAgentAuditService {
  private readonly logger = new Logger(StaffAgentAuditService.name);

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async recordRun(draft: StaffAgentRunDraft): Promise<string | null> {
    if (!this.prisma) return null;
    try {
      const run = await this.prisma.staffAgentRun.create({
        data: {
          staffAccountId: draft.staff.accountId,
          staffExtId: draft.staff.staffExtId,
          sceneKey: draft.sceneKey,
          status: draft.status,
          latencyMs: draft.latencyMs,
          toolNames: (draft.toolNames ?? []) as Prisma.InputJsonValue,
          inputTokens: draft.inputTokens ?? null,
          outputTokens: draft.outputTokens ?? null,
          resultSummary: draft.resultSummary?.slice(0, 1000) ?? null,
          error: draft.error?.slice(0, 1000) ?? null,
          refType: draft.refType ?? null,
          refId: draft.refId ?? null,
          ...(draft.actions?.length
            ? {
                actions: {
                  create: draft.actions.map((a) => ({
                    toolName: a.toolName,
                    args: (a.args ?? Prisma.JsonNull) as Prisma.InputJsonValue,
                    status: a.status ?? 'EXECUTED',
                    result: a.result?.slice(0, 1000) ?? null,
                    error: a.error?.slice(0, 1000) ?? null,
                  })),
                },
              }
            : {}),
        },
        select: { id: true },
      });
      return run.id;
    } catch (err) {
      this.logger.warn(`[staff-audit] 运行审计落库失败: ${(err as Error).message}`);
      return null;
    }
  }
}
