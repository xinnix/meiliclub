import { z } from 'zod';
import { CreateWecomConfigSchema, UpdateWecomConfigSchema } from '@wesale/shared';
import { createCrudRouter, createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure, protectedProcedure, getSettingsService } from '../../../trpc/trpc';

const maskSecret = (value: string): string => {
  if (!value || value.length <= 4) return '****';
  return `${value.slice(0, 4)}****`;
};

/** 脱敏 EncodingAESKey 并附上由 PUBLIC_API_URL 派生的回调 URL（与应用配置页复制的一致） */
const maskConfig = (record: any): any => {
  if (!record) return record;
  const base = getSettingsService().get('PUBLIC_API_URL');
  return {
    ...record,
    encodingAESKey: maskSecret(record.encodingAESKey),
    callbackUrl: base ? `${base.replace(/\/+$/, '')}/api/wecom/callback/${record.id}` : '',
  };
};

const maskConfigs = (records: any[]): any[] => records.map(maskConfig);

// WecomConfig CRUD Router
const configRouter = createCrudRouterWithCustom(
  'WecomConfig',
  {
    create: CreateWecomConfigSchema,
    update: UpdateWecomConfigSchema,
  },
  () => ({
    getMany: protectedProcedure
      .input(
        z
          .object({
            page: z.number().int().positive().optional(),
            limit: z.number().int().positive().optional(),
            pageSize: z.number().int().positive().optional(),
            search: z.string().optional(),
            where: z.any().optional(),
            orderBy: z.any().optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const page = input?.page ?? 1;
        const pageSize = input?.limit ?? input?.pageSize ?? 10;
        const skip = (page - 1) * pageSize;

        const where: any =
          input?.where && typeof input.where === 'object' ? { ...input.where } : {};

        if (input?.search) {
          where.OR = [
            { name: { contains: input.search, mode: 'insensitive' } },
            { corpId: { contains: input.search, mode: 'insensitive' } },
          ];
        }

        const [items, total] = await Promise.all([
          ctx.prisma.wecomConfig.findMany({
            where,
            skip,
            take: pageSize,
            orderBy: input?.orderBy || { createdAt: 'desc' },
          }),
          ctx.prisma.wecomConfig.count({ where }),
        ]);

        return {
          items: maskConfigs(items),
          total,
          page,
          pageSize,
          totalPages: Math.ceil(total / pageSize),
        };
      }),

    getOne: permissionProcedure('wecom_config', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        const config = await ctx.prisma.wecomConfig.findUnique({
          where: { id: input.id },
        });
        return maskConfig(config);
      }),

    create: permissionProcedure('wecom_config', 'create')
      .input(
        z.object({
          data: CreateWecomConfigSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.wecomConfig.create({
          data: {
            ...input.data,
            createdById: ctx.user?.id,
            updatedById: ctx.user?.id,
          },
          include: input.include,
          select: input.select,
        });
      }),

    update: permissionProcedure('wecom_config', 'update')
      .input(
        z.object({
          id: z.string(),
          data: UpdateWecomConfigSchema,
          include: z.any().optional(),
          select: z.any().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.wecomConfig.update({
          where: { id: input.id },
          data: {
            ...input.data,
            updatedById: ctx.user?.id,
          },
          include: input.include,
          select: input.select,
        });
      }),

    delete: permissionProcedure('wecom_config', 'delete')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        await ctx.prisma.wecomConfig.delete({ where: { id: input.id } });
        return { success: true };
      }),
  }),
  {
    includeGetMany: false,
    includeGetOne: false,
    includeCreate: false,
    includeUpdate: false,
    includeDelete: false,
    includeDeleteMany: false,
  },
);

// WecomMessage 只读 Router —— 日志类数据，挂 event:read（与「系统设置 → 运维」页对齐）
const messageRouter = createCrudRouter(
  'WecomMessage',
  {},
  {
    includeCreate: false,
    includeUpdate: false,
    includeDelete: false,
    includeDeleteMany: false,
    permissions: {
      getMany: { resource: 'event', action: 'read' },
      getOne: { resource: 'event', action: 'read' },
    },
  },
);

// WecomEvent 只读 Router —— 同上
const eventRouter = createCrudRouter(
  'WecomEvent',
  {},
  {
    includeCreate: false,
    includeUpdate: false,
    includeDelete: false,
    includeDeleteMany: false,
    permissions: {
      getMany: { resource: 'event', action: 'read' },
      getOne: { resource: 'event', action: 'read' },
    },
  },
);

// 主 Router
export const wecomRouter = {
  config: configRouter,
  message: messageRouter,
  event: eventRouter,
};
