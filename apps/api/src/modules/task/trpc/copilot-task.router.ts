import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import type { Prisma } from '@meiliclub/database';
import { router, permissionProcedure, getCopilotTaskService } from '../../../trpc/trpc';
import type { PrismaService } from '../../../prisma/prisma.service';
import { CreateCopilotTaskSchema, STAFF_TASK_SURFACES } from '@meiliclub/shared';

const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    search: z.string().optional(),
    /** 展示面过滤：缺省 WECOM_SIDEBAR（员工端任务不混进 admin 列表，M5-T 面隔离） */
    surface: z.enum(STAFF_TASK_SURFACES).optional(),
    where: z.any().optional(),
    orderBy: z.any().optional(),
  })
  .optional();

/**
 * admin 下发员工端任务（M5-T）：surface=STAFFAPP 的目标范围标记服务端解析。
 * admin=总部语义（矩阵 HQ=ANY）：目标存在即合法，不做辖区校验。
 * 指派目标解析优先级与员工端一致：staffAccountId 影子行 → beauticianExternalId
 * （channel_store_staff.externalId 域）→ 显式 dealerExternalId（上溯链落 dealerPath）。
 */
export async function createStaffappTask(
  prisma: PrismaService,
  data: z.infer<typeof CreateCopilotTaskSchema>,
): Promise<{ id: string }> {
  let staffAccountId: string | null = null;
  let beauticianExternalId: number | null = null;
  let dealerExternalId: number | null = data.dealerExternalId ?? null;
  let dealerPath: number[] | null = null;
  let storeId: string | null = data.storeId ?? null;

  if (data.staffAccountId) {
    const account = await prisma.staffAccount.findUnique({ where: { id: data.staffAccountId } });
    if (!account || !account.isActive) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: '指派目标员工不存在或已停用' });
    }
    staffAccountId = account.id;
    dealerExternalId ??= account.dealerId;
    dealerPath = Array.isArray(account.dealerPath)
      ? (account.dealerPath as number[])
      : [account.dealerId];
    if (!storeId && account.isStore) {
      storeId =
        (
          await prisma.store
            .findUnique({ where: { externalId: account.dealerId }, select: { id: true } })
            .catch(() => null)
        )?.id ?? null;
    }
  } else if (data.beauticianExternalId != null) {
    beauticianExternalId = data.beauticianExternalId;
    const expert = await prisma.storeStaff
      .findUnique({ where: { externalId: data.beauticianExternalId } })
      .catch(() => null);
    if (expert) {
      if (expert.storeExternalId != null) {
        dealerExternalId ??= expert.storeExternalId;
        dealerPath ??= [expert.storeExternalId];
      }
      storeId ??= expert.storeId ?? null;
    }
  }

  if (dealerExternalId != null && !dealerPath) {
    // 显式范围无目标：dealerPath 落该节点上级链（上级可见性与员工端一致）
    const chain: number[] = [];
    let cursor: number | null = dealerExternalId;
    for (let depth = 0; cursor != null && depth < 10; depth++) {
      const node = await prisma.dealer
        .findUnique({
          where: { externalId: cursor },
          select: { externalId: true, parentExternalId: true },
        })
        .catch(() => null);
      if (!node) break;
      chain.push(node.externalId);
      cursor = node.parentExternalId ?? null;
    }
    dealerPath = chain.length > 0 ? chain.reverse() : [dealerExternalId];
  }

  const task = await prisma.copilotTask.create({
    data: {
      surface: 'STAFFAPP',
      taskType: data.taskType,
      status: 'PENDING',
      sourceType: 'ADMIN_MANUAL',
      sourceId: null,
      title: data.title,
      triggerAt: data.triggerAt ?? new Date(),
      subjectType: 'OTHER',
      subjectRef: null,
      priority: 0,
      payload: { note: data.note ?? null, createdByAdmin: true } as Prisma.InputJsonValue,
      staffAccountId,
      beauticianExternalId,
      dealerExternalId,
      dealerPath: (dealerPath ?? null) as Prisma.InputJsonValue | typeof Prisma.JsonNull,
      storeId,
    },
    select: { id: true },
  });
  return { id: task.id };
}

/**
 * 面隔离（M5-T）：admin 列表默认只看企微侧栏任务，员工端 STAFFAPP 任务不混进列表；
 * 显式 surface 参数（或 where.surface）可切换查看另一面。
 */
export function resolveSurfaceFilter(
  explicit: string | undefined,
  where: Record<string, unknown>,
): string {
  const whereSurface = where && typeof where.surface === 'string' ? where.surface : undefined;
  return explicit ?? whereSurface ?? 'WECOM_SIDEBAR';
}

/**
 * 销售任务管理（通用任务引擎的 admin 面）
 * 任务来源：系统事件钩子（ORDER）自动排期 + admin 手建（ADMIN_MANUAL）；
 * 派单一律从 Contact 归属销售解析（WECOM_SIDEBAR 面）。M5-T：
 * surface=STAFFAPP 下发员工端任务（范围标记服务端解析）；getMany 默认按面隔离。
 */
export const copilotTaskRouter = router({
  create: permissionProcedure('copilottask', 'write')
    .input(z.object({ data: CreateCopilotTaskSchema }))
    .mutation(async ({ ctx, input }) => {
      if (input.data.surface === 'STAFFAPP') {
        return createStaffappTask(ctx.prisma, input.data);
      }
      return getCopilotTaskService().createTask({
        contactId: input.data.contactId!,
        taskType: input.data.taskType as 'REPURCHASE' | 'FOLLOW_UP' | 'ESCALATION',
        sourceType: 'ADMIN_MANUAL',
        sourceId: null,
        title: input.data.title,
        triggerAt: input.data.triggerAt,
        payload: { note: input.data.note ?? null },
      });
    }),

  getMany: permissionProcedure('copilottask', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const where: any = input?.where && typeof input.where === 'object' ? { ...input.where } : {};
      // 面隔离（M5-T）：默认只看企微侧栏任务，员工端 STAFFAPP 任务不混进 admin 列表
      where.surface = resolveSurfaceFilter(input?.surface, where);
      // StandardListPage 的搜索字段经 dataProvider 落在 where.search（contains），剥离后转客户条件
      const search =
        input?.search ?? (typeof where.search === 'string' ? where.search : where.search?.contains);
      delete where.search;
      if (search) {
        where.contact = {
          OR: [
            { nickname: { contains: search, mode: 'insensitive' } },
            { phone: { contains: search } },
          ],
        };
      }

      const [items, total] = await Promise.all([
        ctx.prisma.copilotTask.findMany({
          where,
          include: {
            contact: { select: { id: true, nickname: true, phone: true } },
            assignee: { select: { id: true, name: true, wecomUserid: true } },
          },
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: input?.orderBy || [{ triggerAt: 'desc' }],
        }),
        ctx.prisma.copilotTask.count({ where }),
      ]);
      return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }),

  getOne: permissionProcedure('copilottask', 'read')
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.prisma.copilotTask.findUnique({
        where: { id: input.id },
        include: {
          contact: { select: { id: true, nickname: true, phone: true } },
          assignee: { select: { id: true, name: true, wecomUserid: true } },
        },
      });
    }),

  /** 代处理：仅 PENDING 可流转（条件更新保证并发安全），handledBy 记 admin: 前缀 */
  setStatus: permissionProcedure('copilottask', 'write')
    .input(
      z.object({
        id: z.string(),
        action: z.enum(['sent', 'dismissed']),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const status = input.action === 'sent' ? 'DONE' : 'DISMISSED';
      const { count } = await ctx.prisma.copilotTask.updateMany({
        where: { id: input.id, status: 'PENDING' },
        data: { status, handledBy: `admin:${ctx.user?.id ?? ''}`, doneAt: new Date() },
      });
      if (count === 0) {
        throw new Error('任务不存在或已处理');
      }
      return { status };
    }),
});
