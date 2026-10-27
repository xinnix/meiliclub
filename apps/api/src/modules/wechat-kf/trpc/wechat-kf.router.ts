import { z } from 'zod';
import { createCrudRouter, createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import {
  UpdateContactSchema,
  UpdateConversationSessionSchema,
  UpdateContactMemorySchema,
  SaveContactMemorySchema,
} from '@wesale/shared';
import {
  getWechatKfApiService,
  getCustomerProfileService,
  getContactMemoryService,
} from '../../../trpc/trpc';

// ============================================
// Contact 子路由 — 访客管理
// ============================================
const contactRouter = createCrudRouterWithCustom(
  'Contact',
  {
    update: UpdateContactSchema,
  },
  () => ({
    /**
     * 画像查看/编辑/锁定/再生（vision §8 精神：人工可查改删）：
     * - profileSummary 传值则覆盖写；lock=true 锁定（metadata.profileLockedAt，自动更新跳过）；
     *   lock=false 解锁；regenerate=true 后台重生成（不阻塞返回）
     * - metadata 读改写合并（防整体覆盖抹掉 liveCodeId 等既有键）
     */
    updateProfile: permissionProcedure('kf', 'write')
      .input(
        z.object({
          contactId: z.string().min(1),
          profileSummary: z.string().max(2000).nullable().optional(),
          lock: z.boolean().optional(),
          regenerate: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const contact = await ctx.prisma.contact.findUnique({
          where: { id: input.contactId },
          select: { id: true, metadata: true },
        });
        if (!contact) throw new Error('客户不存在');

        const meta = { ...((contact.metadata as Record<string, unknown>) ?? {}) };
        if (input.lock === true) meta.profileLockedAt = new Date().toISOString();
        if (input.lock === false) delete meta.profileLockedAt;

        await ctx.prisma.contact.update({
          where: { id: input.contactId },
          data: {
            metadata: meta,
            ...(input.profileSummary !== undefined ? { profileSummary: input.profileSummary } : {}),
          },
        });

        if (input.regenerate) {
          void getCustomerProfileService()
            .regenerate({ contactId: input.contactId, trigger: 'admin' })
            .catch(() => {});
        }
        return { ok: true };
      }),
  }),
  {
    searchFields: ['openId', 'nickname', 'phone'],
    filterableFields: ['status', 'intentLevel'],
    includeCreate: false,
    includeDelete: false,
    includeDeleteMany: false,
    // 客户主数据读写沿用 contact 资源；画像重建等副作用动作按 kf:write（见 updateProfile）
    permissions: {
      getMany: { resource: 'contact', action: 'read' },
      getOne: { resource: 'contact', action: 'read' },
      update: { resource: 'contacttag', action: 'write' },
    },
  },
);

// ============================================
// Session 子路由 — 会话管理
// ============================================
export const sessionRouter = createCrudRouterWithCustom(
  'ConversationSession',
  {
    update: UpdateConversationSessionSchema,
  },
  () => ({
    getMany: permissionProcedure('kf', 'read')
      .input(
        z.object({
          page: z.number().int().positive().optional().default(1),
          limit: z.number().int().positive().optional().default(10),
          search: z
            .object({
              keyword: z.string().optional(),
              fields: z.array(z.string()).optional(),
            })
            .optional(),
          filter: z
            .array(
              z.object({
                field: z.string(),
                operator: z
                  .enum(['eq', 'ne', 'contains', 'gte', 'lte', 'in'])
                  .optional()
                  .default('eq'),
                value: z.any(),
              }),
            )
            .optional(),
          where: z.any().optional(),
          orderBy: z.any().optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        const { page, limit, search, filter, where: inputWhere, orderBy } = input;
        const skip = (page - 1) * limit;

        const where: any = inputWhere ? { ...inputWhere } : {};

        if (search?.keyword) {
          where.OR = [
            { contact: { nickname: { contains: search.keyword, mode: 'insensitive' } } },
            { contact: { openId: { contains: search.keyword, mode: 'insensitive' } } },
            { sessionKey: { contains: search.keyword, mode: 'insensitive' } },
          ];
        }

        if (filter?.length) {
          for (const f of filter) {
            if (['state', 'intentLevel', 'openKfId'].includes(f.field)) {
              where[f.field] = f.operator === 'eq' ? f.value : { [f.operator]: f.value };
            }
          }
        }

        const [items, total] = await Promise.all([
          ctx.prisma.conversationSession.findMany({
            where,
            skip,
            take: limit,
            orderBy: orderBy || { lastActiveAt: 'desc' },
            include: { contact: true },
          }),
          ctx.prisma.conversationSession.count({ where }),
        ]);

        return { items, total, page, pageSize: limit, totalPages: Math.ceil(total / limit) };
      }),

    getOne: permissionProcedure('kf', 'read')
      .input(z.object({ id: z.string() }))
      .query(async ({ ctx, input }) => {
        return ctx.prisma.conversationSession.findUnique({
          where: { id: input.id },
          include: {
            contact: true,
            messages: {
              orderBy: { sendTime: 'asc' },
            },
          },
        });
      }),

    update: permissionProcedure('kf', 'write')
      .input(
        z.object({
          id: z.string(),
          data: UpdateConversationSessionSchema,
        }),
      )
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.conversationSession.update({
          where: { id: input.id },
          data: input.data,
          include: { contact: true },
        });
      }),

    takeOver: permissionProcedure('kf', 'write')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        const session = await ctx.prisma.conversationSession.findUnique({
          where: { id: input.id },
          include: { contact: true },
        });
        if (!session) throw new Error('会话不存在');

        try {
          await getWechatKfApiService().transKfServiceState(
            session.openKfId,
            session.contact.openId,
            3,
          );
        } catch (e) {
          console.error('transKfServiceState failed:', e);
        }

        return ctx.prisma.conversationSession.update({
          where: { id: input.id },
          data: { state: 'ESCALATED' },
          include: { contact: true },
        });
      }),

    closeSession: permissionProcedure('kf', 'write')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ ctx, input }) => {
        const session = await ctx.prisma.conversationSession.findUnique({
          where: { id: input.id },
          include: { contact: true },
        });
        if (!session) throw new Error('会话不存在');

        // 结束企微侧接待（service_state=4）。只在企微侧结束，session_status_change(finish)
        // 事件才会回写，否则企微仍按人工接待（3）处理，管理端列表状态永久滞留「人工接待中」
        try {
          await getWechatKfApiService().transKfServiceState(
            session.openKfId,
            session.contact.openId,
            4,
          );
        } catch (e) {
          console.error('transKfServiceState failed:', e);
        }

        // 本地镜像同步写 4（best-effort：即便企微 trans 失败，管理端也即时对齐关闭态；
        // 下一轮入站消息 executeAutoReply 会从企微实时状态重新校准）
        return ctx.prisma.conversationSession.update({
          where: { id: input.id },
          data: { state: 'TIMED_OUT', kfServiceState: 4, servicerUserId: null },
          include: { contact: true },
        });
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

// ============================================
// Message 子路由 — 消息管理
// ============================================
const messageRouter = createCrudRouterWithCustom(
  'ConversationMessage',
  {},
  () => ({
    getMany: permissionProcedure('kf', 'read')
      .input(
        z.object({
          sessionId: z.string().min(1),
          page: z.number().int().positive().optional().default(1),
          limit: z.number().int().positive().optional().default(50),
        }),
      )
      .query(async ({ ctx, input }) => {
        const { sessionId, page, limit } = input;
        const skip = (page - 1) * limit;

        const [items, total] = await Promise.all([
          ctx.prisma.conversationMessage.findMany({
            where: { sessionId },
            skip,
            take: limit,
            orderBy: { sendTime: 'asc' },
          }),
          ctx.prisma.conversationMessage.count({ where: { sessionId } }),
        ]);

        return { items, total, page, pageSize: limit, totalPages: Math.ceil(total / limit) };
      }),

    sendText: permissionProcedure('kf', 'write')
      .input(
        z.object({
          sessionId: z.string().min(1),
          content: z.string().min(1),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const session = await ctx.prisma.conversationSession.findUnique({
          where: { id: input.sessionId },
          include: { contact: true },
        });
        if (!session) throw new Error('会话不存在');

        await getWechatKfApiService().sendText(
          session.openKfId,
          session.contact.openId,
          input.content,
        );

        const message = await ctx.prisma.conversationMessage.create({
          data: {
            sessionId: input.sessionId,
            role: 'assistant',
            type: 'TEXT',
            origin: 'SERVICER',
            content: input.content,
            openKfId: session.openKfId,
            externalUserId: session.contact.openId,
            servicerUserId: (ctx as any).user?.id || 'admin',
            sendTime: new Date(),
          },
        });

        await ctx.prisma.conversationSession.update({
          where: { id: input.sessionId },
          data: { lastActiveAt: new Date() },
        });

        return message;
      }),

    sendLink: permissionProcedure('kf', 'write')
      .input(
        z.object({
          sessionId: z.string().min(1),
          title: z.string().min(1),
          desc: z.string().optional(),
          url: z.string().min(1),
          thumbUrl: z.string().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const session = await ctx.prisma.conversationSession.findUnique({
          where: { id: input.sessionId },
          include: { contact: true },
        });
        if (!session) throw new Error('会话不存在');

        await getWechatKfApiService().sendLink(session.openKfId, session.contact.openId, {
          title: input.title,
          desc: input.desc || '',
          url: input.url,
          thumb_url: input.thumbUrl,
        });

        const message = await ctx.prisma.conversationMessage.create({
          data: {
            sessionId: input.sessionId,
            role: 'assistant',
            type: 'LINK_CARD',
            origin: 'SERVICER',
            content: JSON.stringify({
              title: input.title,
              desc: input.desc,
              url: input.url,
              thumbUrl: input.thumbUrl,
            }),
            openKfId: session.openKfId,
            externalUserId: session.contact.openId,
            servicerUserId: (ctx as any).user?.id || 'admin',
            sendTime: new Date(),
          },
        });

        await ctx.prisma.conversationSession.update({
          where: { id: input.sessionId },
          data: { lastActiveAt: new Date() },
        });

        return message;
      }),

    addNote: permissionProcedure('kf', 'write')
      .input(
        z.object({
          sessionId: z.string().min(1),
          content: z.string().min(1),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        return ctx.prisma.conversationMessage.create({
          data: {
            sessionId: input.sessionId,
            role: 'assistant',
            type: 'SYSTEM_NOTE',
            origin: 'SYSTEM',
            content: input.content,
            internalNote: input.content,
            servicerUserId: (ctx as any).user?.id || 'admin',
            sendTime: new Date(),
          },
        });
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

// ============================================
// Account 子路由 — 客服账号
// ============================================
const accountRouter = {
  getKfAccounts: permissionProcedure('kf', 'read')
    .input(
      z.object({
        offset: z.number().int().min(0).optional().default(0),
        limit: z.number().int().min(1).max(100).optional().default(100),
      }),
    )
    .query(async ({ input }) => {
      return await getWechatKfApiService().getKfAccountList(input.offset, input.limit);
    }),
};

// ============================================
// ContactMemory 子路由 — 客户结构化记忆（vision §8：可查改删 + 行级锁）
// ============================================
const contactMemoryRouter = createCrudRouterWithCustom(
  'ContactMemory',
  { update: UpdateContactMemorySchema },
  () => ({
    /** 人工新建/编辑（自动上锁：人工条目免疫 LLM 合并） */
    save: permissionProcedure('kf', 'write')
      .input(SaveContactMemorySchema)
      .mutation(async ({ input }) => {
        return getContactMemoryService().upsertManual(
          {
            contactId: input.contactId,
            id: input.id,
            type: input.type,
            subject: input.subject,
            content: input.content,
            confidence: input.confidence,
          },
          { type: 'admin' },
        );
      }),
    /** 待确认 → 已确认 */
    confirm: permissionProcedure('kf', 'write')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => getContactMemoryService().confirm(input.id)),
    /** 行级锁切换（锁定 = LLM 不可改不可废；解锁 = 重新交还自动化） */
    setLock: permissionProcedure('kf', 'write')
      .input(z.object({ id: z.string(), lock: z.boolean() }))
      .mutation(async ({ input }) => getContactMemoryService().setLock(input.id, input.lock)),
    /** 人工删除：软墓碑 RETIRED（留审计） */
    remove: permissionProcedure('kf', 'write')
      .input(z.object({ id: z.string() }))
      .mutation(async ({ input }) => getContactMemoryService().remove(input.id)),
  }),
  {
    searchFields: ['subject', 'content'],
    filterableFields: ['status', 'type', 'contactId'],
    includeCreate: false,
    includeDelete: false,
    includeDeleteMany: false,
    // 客户记忆与客户详情同权限（页面 /kf/memories 挂 contact:read）
    permissions: {
      getMany: { resource: 'contact', action: 'read' },
      getOne: { resource: 'contact', action: 'read' },
      update: { resource: 'kf', action: 'write' },
    },
  },
);

// ============================================
// 主 Router
// ============================================
export const wechatKfRouter = {
  contact: contactRouter,
  contactMemory: contactMemoryRouter,
  session: sessionRouter,
  message: messageRouter,
  account: accountRouter,
};
