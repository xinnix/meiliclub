import { z } from 'zod';
import { createCrudRouter, createCrudRouterWithCustom } from '../../../trpc/trpc.helper';
import { permissionProcedure } from '../../../trpc/trpc';
import {
  UpdateContactSchema,
  UpdateConversationSessionSchema,
  UpdateContactMemorySchema,
  SaveContactMemorySchema,
} from '@meiliclub/shared';
import {
  getWechatKfApiService,
  getCustomerProfileService,
  getContactMemoryService,
  getSettingsService,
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

    /**
     * 待接入/升级队列（只读视图）：kfServiceState 2(待接入池)/3(人工接待) 的会话，
     * 附升级原因（本轮最新一条带 escalationReason 的消息）与等待时长。
     * 等待锚点与 reclaimIfHumanIdle 语义一致：本轮（resetAt 起）最近一条人工侧消息
     * （servicerUserId 非空或 SERVICER 身份落库，含转接话术），排队场景兜底本轮首条
     * 顾客消息（企微侧直接入池、本地无人工侧消息）；无锚点（状态与台账不同步）→
     * waitingSince=null，保守不标超期。dueForReclaim = 空闲已超回收阈值——顾客下次
     * 发消息将触发自动回收，本视图只标记不动作。POOL 回落的会话 servicerUserId 为 null
     * （trans(2) 不指定接待人），页面显示「-」。
     */
    escalationQueue: permissionProcedure('kf', 'read')
      .input(
        z
          .object({ limit: z.number().int().positive().max(200).optional().default(100) })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const limit = input?.limit ?? 100;
        // ctx.prisma 是 $extends 后的 client，select 载荷推断退化（既有先例：metadata 强转），结果显式还原类型
        const sessions = (await ctx.prisma.conversationSession.findMany({
          where: { kfServiceState: { in: [2, 3] } },
          orderBy: { lastActiveAt: 'desc' },
          take: limit,
          select: {
            id: true,
            openKfId: true,
            sessionKey: true,
            state: true,
            kfServiceState: true,
            servicerUserId: true,
            sessionRound: true,
            resetAt: true,
            lastActiveAt: true,
            contact: { select: { id: true, nickname: true, openId: true } },
          },
        })) as Array<{
          id: string;
          openKfId: string | null;
          sessionKey: string;
          state: string;
          kfServiceState: number | null;
          servicerUserId: string | null;
          sessionRound: number;
          resetAt: Date | null;
          lastActiveAt: Date;
          contact: { id: string; nickname: string | null; openId: string } | null;
        }>;

        // 回收阈值与 reclaimIfHumanIdle 同源设置键；<=0/非法 = 回收关闭 → 不标超期
        const thresholdMinutes = Number(
          getSettingsService().get('KF_HUMAN_IDLE_RECLAIM_MINUTES') ?? '10',
        );
        const reclaimEnabled = Number.isFinite(thresholdMinutes) && thresholdMinutes > 0;
        const now = Date.now();

        // 升级原因批量取：各会话最新一条带 escalationReason 的消息（升级消息量少，一次查询）
        const sessionIds = sessions.map((s) => s.id);
        const resetById = new Map(sessions.map((s) => [s.id, s.resetAt] as const));
        // ctx.prisma 是 $extends 后的 client，select 载荷推断退化，结果显式还原类型
        const escalationMsgs = sessionIds.length
          ? ((await ctx.prisma.conversationMessage.findMany({
              where: { sessionId: { in: sessionIds }, escalationReason: { not: null } },
              orderBy: { sendTime: 'desc' },
              select: { sessionId: true, escalationReason: true, sendTime: true },
              take: 500,
            })) as Array<{
              sessionId: string;
              escalationReason: string | null;
              sendTime: Date | null;
            }>)
          : [];
        const reasonBySession = new Map<string, string>();
        for (const m of escalationMsgs) {
          // 只认本轮（resetAt 起）的原因，上一轮的历史原因不误导当前队列
          const reset = resetById.get(m.sessionId);
          if (reset && m.sendTime && m.sendTime.getTime() <= reset.getTime()) continue;
          if (!reasonBySession.has(m.sessionId) && m.escalationReason) {
            reasonBySession.set(m.sessionId, m.escalationReason);
          }
        }

        const items = await Promise.all(
          sessions.map(async (s) => {
            const since = s.resetAt ?? new Date(0);
            let anchor = await ctx.prisma.conversationMessage.findFirst({
              where: {
                sessionId: s.id,
                sendTime: { gt: since },
                // 与回收主锚点同源（reclaimIfHumanIdle）：欢迎语哨兵（TEXT 能力介绍 /
                // B3 活码图行 _livecode，前缀匹配）不算人工侧响应，
                // internalNote 须显式含 null（Prisma not 对 NULL 行为 UNKNOWN）
                OR: [
                  { servicerUserId: { not: null } },
                  {
                    origin: 'SERVICER',
                    OR: [
                      { internalNote: null },
                      { internalNote: { not: { startsWith: 'enter_session_welcome' } } },
                    ],
                  },
                ],
              },
              orderBy: { sendTime: 'desc' },
              select: { sendTime: true },
            });
            if (!anchor) {
              anchor = await ctx.prisma.conversationMessage.findFirst({
                where: { sessionId: s.id, origin: 'CUSTOMER', sendTime: { gt: since } },
                orderBy: { sendTime: 'asc' },
                select: { sendTime: true },
              });
            }
            const idleMinutes = anchor
              ? Math.floor((now - anchor.sendTime.getTime()) / 60_000)
              : null;
            return {
              id: s.id,
              sessionKey: s.sessionKey,
              openKfId: s.openKfId,
              state: s.state,
              kfServiceState: s.kfServiceState,
              servicerUserId: s.servicerUserId,
              sessionRound: s.sessionRound,
              lastActiveAt: s.lastActiveAt,
              contact: s.contact,
              escalationReason: reasonBySession.get(s.id) ?? null,
              waitingSince: anchor ? anchor.sendTime.toISOString() : null,
              waitingMinutes: idleMinutes,
              dueForReclaim:
                reclaimEnabled && idleMinutes !== null && idleMinutes >= thresholdMinutes,
            };
          }),
        );

        // 等待最久的排最前（比 lastActiveAt 更贴近「谁最该被接」）
        items.sort((a, b) => (b.waitingMinutes ?? -1) - (a.waitingMinutes ?? -1));

        return { items, reclaimThresholdMinutes: reclaimEnabled ? thresholdMinutes : null };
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
/**
 * 接待人员变更（add/del 共用壳）：顶层 errcode 由企微 post helper 统一抛错；
 * result_list 逐人结果归一为 { ok, failed } 供管理端区分全量成功/部分失败展示
 */
const mutateServicers = (action: 'add' | 'del') =>
  permissionProcedure('kf', 'write')
    .input(
      z.object({
        openKfid: z.string().min(1),
        userids: z.array(z.string().min(1)).min(1).max(100),
      }),
    )
    .mutation(async ({ input }) => {
      const kfApi = getWechatKfApiService();
      const result =
        action === 'add'
          ? await kfApi.addKfServicerList(input.openKfid, input.userids)
          : await kfApi.delKfServicerList(input.openKfid, input.userids);
      const resultList: Array<{ userid?: string; errcode?: number; errmsg?: string }> =
        result?.result_list ?? [];
      const failed = resultList.filter((r) => (r.errcode ?? 0) !== 0);
      return {
        ok: failed.length === 0,
        failed: failed.map((r) => ({ userid: r.userid ?? '', errmsg: r.errmsg ?? '未知错误' })),
      };
    });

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
  /**
   * 客服账号总览：企微账号列表 + 本地在用推断 + 各账号接待人员（映射员工表显示名）。
   * 在用口径：有同步游标（接过回调）∪ 有会话记录 ∪ 平台参数默认客服账号。
   * 单账号接待列表拉取失败只降级该账号（servicers 置空），不影响整体。
   */
  getKfAccountOverview: permissionProcedure('kf', 'read').query(async ({ ctx }) => {
    const kfApi = getWechatKfApiService();
    const result = await kfApi.getKfAccountList(0, 100);
    const accounts: Array<{ open_kfid: string; name: string; avatar?: string }> =
      result?.account_list ?? [];

    const [cursorKfids, sessionKfids] = await Promise.all([
      ctx.prisma.kfSyncCursor.findMany({ select: { openKfId: true } }),
      ctx.prisma.conversationSession.findMany({
        where: { openKfId: { not: null } },
        distinct: ['openKfId'],
        select: { openKfId: true },
      }),
    ]);
    const defaultKfid = getSettingsService().get('WX_WORK_KF_OPEN_KFID') ?? '';
    const inUseKfids = new Set<string>([
      ...cursorKfids.map((r) => r.openKfId),
      ...sessionKfids.map((s) => s.openKfId as string),
      ...(defaultKfid ? [defaultKfid] : []),
    ]);

    const servicerLists = await Promise.all(
      accounts.map((a) =>
        kfApi
          .getKfServicerList(a.open_kfid)
          .then((list) => [a.open_kfid, list] as const)
          .catch(() => [a.open_kfid, [] as Array<{ userid: string; status: number }>] as const),
      ),
    );
    const allUserids = [...new Set(servicerLists.flatMap(([, list]) => list.map((s) => s.userid)))];
    const employees = allUserids.length
      ? await ctx.prisma.employee.findMany({
          where: { wecomUserid: { in: allUserids } },
          select: { name: true, wecomUserid: true },
        })
      : [];
    const nameByUserid = new Map(employees.map((e) => [e.wecomUserid, e.name]));

    return {
      account_list: accounts.map((a) => {
        const servicers = servicerLists.find(([kfid]) => kfid === a.open_kfid)?.[1] ?? [];
        return {
          ...a,
          inUse: inUseKfids.has(a.open_kfid),
          servicers: servicers.map((s) => ({
            userid: s.userid,
            status: s.status,
            name: nameByUserid.get(s.userid) ?? s.userid,
          })),
        };
      }),
    };
  }),
  addServicers: mutateServicers('add'),
  removeServicers: mutateServicers('del'),
  /**
   * 客服账号链接（kf/add_contact_way 返回的权威链接）：扫码二维码/外部分享用。
   * 不能由 open_kfid 手拼——企微后台接入链接是 kf 形态，与 open_kfid 的 wk 形态不同源
   * （2026-11-20 实证：手拼链接客户扫码报「客服账号不存在或系统异常」）
   */
  getContactWay: permissionProcedure('kf', 'read')
    .input(z.object({ openKfid: z.string().min(1), scene: z.string().max(32).optional() }))
    .query(async ({ input }) => ({
      url: await getWechatKfApiService().getKfContactWayUrl(input.openKfid, input.scene),
    })),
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
