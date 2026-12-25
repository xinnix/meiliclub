import { z } from 'zod';
import { router, permissionProcedure, getNotifyService } from '../../../trpc/trpc';
import { isCardFallbackTextError } from '../wecom-app-message.sender';

/** 附加 degradedToText 标记：卡片被拒降级纯文本的记录（error 带 FALLBACK_TEXT 前缀） */
function withDegradedFlag<T extends { error: string | null }>(
  row: T,
): T & { degradedToText: boolean } {
  return { ...row, degradedToText: isCardFallbackTextError(row.error) };
}

const listInputSchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().max(200).optional(),
    pageSize: z.number().int().positive().max(200).optional(),
    bizType: z.string().optional(),
    status: z.enum(['PENDING', 'SENT', 'SKIPPED', 'FAILED', 'READ']).optional(),
    wecomUserid: z.string().optional(),
    recipientType: z.string().optional(),
    where: z.any().optional(),
  })
  .optional();

const pickField = (input: Record<string, any> | undefined, key: string): unknown => {
  if (!input) return undefined;
  const direct = input[key];
  if (direct !== undefined && direct !== '') return direct;
  const whereVal = input.where?.[key];
  if (whereVal && typeof whereVal === 'object' && 'eq' in whereVal) return whereVal.eq;
  if (whereVal !== undefined && whereVal !== '') return whereVal;
  return undefined;
};

/**
 * 通知推送记录（管理端，2026-12-21 通知中心 P0）。
 * list 只读；retry 单条重发；testSend 给指定企微 userid 发测试卡片（真机验证 pagepath）。
 * 权限：notify:read 查看、notify:update 重试/测试发送。
 */
export const notifyRouter = router({
  list: permissionProcedure('notify', 'read')
    .input(listInputSchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 20;
      const bizType = pickField(input as Record<string, any>, 'bizType');
      const status = pickField(input as Record<string, any>, 'status');
      const wecomUserid = pickField(input as Record<string, any>, 'wecomUserid');
      const recipientType = pickField(input as Record<string, any>, 'recipientType');

      const where: Record<string, unknown> = {};
      if (typeof bizType === 'string' && bizType) where.bizType = bizType;
      if (typeof status === 'string' && status) where.status = status;
      if (typeof wecomUserid === 'string' && wecomUserid) {
        where.wecomUserid = { contains: wecomUserid, mode: 'insensitive' };
      }
      if (typeof recipientType === 'string' && recipientType) where.recipientType = recipientType;

      const [items, total] = await Promise.all([
        ctx.prisma.notification.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: { createdAt: 'desc' },
        }),
        ctx.prisma.notification.count({ where }),
      ]);
      return {
        items: items.map(withDegradedFlag),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      };
    }),

  retry: permissionProcedure('notify', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ input }) => withDegradedFlag(await getNotifyService().retryOne(input.id))),

  testSend: permissionProcedure('notify', 'update')
    .input(
      z.object({
        wecomUserid: z.string().trim().min(1).max(64),
        title: z.string().trim().max(100).optional(),
        body: z.string().trim().max(500).optional(),
        page: z.string().trim().max(255).optional(),
      }),
    )
    .mutation(({ input }) => getNotifyService().testSend(input)),
});
