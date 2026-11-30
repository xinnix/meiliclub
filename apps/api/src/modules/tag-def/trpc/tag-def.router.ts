import { z } from 'zod';
import { TAG_NAME_MAX } from '@meiliclub/shared';
import { createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import { TagDefService } from '../services/tag-def.service';

const CreateTagDefSchema = z.object({
  name: z.string().trim().min(1).max(TAG_NAME_MAX),
  note: z.string().trim().max(100).optional(),
});

const UpdateTagDefSchema = z.object({
  // 词表只增不减：不提供改名（ACTIVE 词改名必致 Contact.tags 历史漂移），仅备注可改
  note: z.string().trim().max(100).optional(),
});

/**
 * 客户标签词表（TagDef）管理 router：
 * - getMany/getOne = contacttag:read（词表查看）
 * - create/update = contacttag:write（手动建词、改备注；create 覆盖版带重名校验 + 操作人）
 * - approve/reject = contacttag:review（待审词批准/拒绝）
 * - registerExisting = contacttag:write（存量自由词批量收录）
 * 删除不开放：词表只增不减，PENDING 走 reject，ACTIVE 不删（见 TagDefService 注释）。
 */
export const tagDefRouter = createCrudRouterWithCustom(
  'TagDef',
  { create: CreateTagDefSchema, update: UpdateTagDefSchema },
  () => ({
    /** 覆盖默认 create：重名校验 + createdById 注入（入参同通用格式 {data}；权限同 write） */
    create: permissionProcedure('contacttag', 'write')
      .input(z.object({ data: CreateTagDefSchema }))
      .mutation(({ ctx, input }) =>
        ctx.app.get(TagDefService).createManual(input.data.name, input.data.note, ctx.user?.id),
      ),

    approve: permissionProcedure('contacttag', 'review')
      .input(z.object({ id: z.string() }))
      .mutation(({ ctx, input }) => ctx.app.get(TagDefService).approve(input.id, ctx.user?.id)),

    reject: permissionProcedure('contacttag', 'review')
      .input(z.object({ id: z.string() }))
      .mutation(({ ctx, input }) => ctx.app.get(TagDefService).reject(input.id)),

    registerExisting: permissionProcedure('contacttag', 'write')
      .input(z.object({ names: z.array(z.string().min(1)).min(1).max(200) }))
      .mutation(({ ctx, input }) =>
        ctx.app
          .get(TagDefService)
          .ensureActive(input.names, ctx.user?.id)
          .then(() => ({ ok: true })),
      ),
  }),
  {
    includeDelete: false,
    includeDeleteMany: false,
    permissions: {
      getMany: { resource: 'contacttag', action: 'read' },
      getOne: { resource: 'contacttag', action: 'read' },
      create: { resource: 'contacttag', action: 'write' },
      update: { resource: 'contacttag', action: 'write' },
    },
    searchFields: ['name'],
    filterableFields: ['status', 'origin'],
  },
);
