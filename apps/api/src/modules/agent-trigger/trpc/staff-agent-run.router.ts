import { z } from 'zod';
import { permissionProcedure, router } from '../../../trpc/trpc';
import { NotFoundBusinessException } from '../../../core/exceptions';
import type { PrismaService } from '../../../prisma/prisma.service';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDateBound(raw: string | undefined, endOfDay: boolean): Date | undefined {
  if (!raw?.trim()) return undefined;
  const s = raw.trim();
  const d = DATE_ONLY_RE.test(s)
    ? new Date(`${s}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
    : new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function parseToolNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export const staffAgentRunListSchema = z
  .object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    status: z.enum(['SUCCESS', 'ERROR', 'DEGRADED']).optional(),
    sceneKey: z.string().trim().min(1).optional(),
    staffAccountId: z.string().min(1).optional(),
    keyword: z.string().trim().min(1).optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
  })
  .optional();

export type StaffAgentRunListInput = z.infer<typeof staffAgentRunListSchema>;

/** 员工端「小芬」AI 运行审计列表（绝不返回 StaffAccount.phone） */
export async function listStaffAgentRuns(prisma: PrismaService, input?: StaffAgentRunListInput) {
  const page = input?.page ?? 1;
  const pageSize = input?.pageSize ?? 20;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (input?.status) where.status = input.status;
  if (input?.sceneKey) where.sceneKey = input.sceneKey;
  if (input?.staffAccountId) where.staffAccountId = input.staffAccountId;

  const gte = parseDateBound(input?.startDate, false);
  const lte = parseDateBound(input?.endDate, true);
  if (gte || lte) {
    where.createdAt = {
      ...(gte ? { gte } : {}),
      ...(lte ? { lte } : {}),
    };
  }

  if (input?.keyword) {
    const kw = input.keyword;
    const orList: Record<string, unknown>[] = [
      { sceneKey: { contains: kw, mode: 'insensitive' } },
      { resultSummary: { contains: kw, mode: 'insensitive' } },
      { error: { contains: kw, mode: 'insensitive' } },
      {
        staffAccount: {
          OR: [
            { name: { contains: kw, mode: 'insensitive' } },
            { dealerName: { contains: kw, mode: 'insensitive' } },
          ],
        },
      },
    ];
    if (/^\d+$/.test(kw)) {
      const num = Number(kw);
      if (Number.isSafeInteger(num)) {
        orList.push({ staffExtId: num });
      }
    }
    where.OR = orList;
  }

  const [rows, total] = await Promise.all([
    prisma.staffAgentRun.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ createdAt: 'desc' }],
      select: {
        id: true,
        staffAccountId: true,
        staffExtId: true,
        sceneKey: true,
        status: true,
        toolNames: true,
        inputTokens: true,
        outputTokens: true,
        latencyMs: true,
        resultSummary: true,
        error: true,
        refType: true,
        refId: true,
        createdAt: true,
        staffAccount: {
          select: {
            id: true,
            name: true,
            scope: true,
            dealerName: true,
            brandName: true,
            staffExtId: true,
          },
        },
        _count: {
          select: { actions: true },
        },
      },
    }),
    prisma.staffAgentRun.count({ where }),
  ]);

  const items = rows.map((row) => ({
    id: row.id,
    staffAccountId: row.staffAccountId,
    staffExtId: row.staffExtId,
    staffAccount: row.staffAccount,
    sceneKey: row.sceneKey,
    status: row.status,
    toolNames: parseToolNames(row.toolNames),
    actionCount: row._count.actions,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    latencyMs: row.latencyMs,
    resultSummary: row.resultSummary,
    error: row.error,
    refType: row.refType,
    refId: row.refId,
    createdAt: row.createdAt,
  }));

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

/** 员工端「小芬」单条运行审计详情（含完整 StaffAgentAction 动作链） */
export async function getStaffAgentRunDetail(prisma: PrismaService, id: string) {
  const row = await prisma.staffAgentRun.findUnique({
    where: { id },
    select: {
      id: true,
      staffAccountId: true,
      staffExtId: true,
      sceneKey: true,
      status: true,
      toolNames: true,
      inputTokens: true,
      outputTokens: true,
      latencyMs: true,
      resultSummary: true,
      error: true,
      refType: true,
      refId: true,
      createdAt: true,
      staffAccount: {
        select: {
          id: true,
          name: true,
          scope: true,
          dealerName: true,
          brandName: true,
          staffExtId: true,
        },
      },
      actions: {
        orderBy: [{ createdAt: 'asc' }],
        select: {
          id: true,
          runId: true,
          toolName: true,
          args: true,
          status: true,
          result: true,
          error: true,
          confirmedAt: true,
          createdAt: true,
        },
      },
    },
  });

  if (!row) {
    throw new NotFoundBusinessException('StaffAgentRun', id);
  }

  return {
    ...row,
    toolNames: parseToolNames(row.toolNames),
    actionCount: row.actions.length,
  };
}

export const staffAgentRunRouter = router({
  list: permissionProcedure('agentrun', 'read')
    .input(staffAgentRunListSchema)
    .query(({ ctx, input }) => listStaffAgentRuns(ctx.prisma, input)),

  getOne: permissionProcedure('agentrun', 'read')
    .input(z.object({ id: z.string().min(1) }))
    .query(({ ctx, input }) => getStaffAgentRunDetail(ctx.prisma, input.id)),
});
