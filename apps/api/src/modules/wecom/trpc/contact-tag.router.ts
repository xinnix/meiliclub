import { z } from 'zod';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { TagDefService } from '../../tag-def/services/tag-def.service';

/**
 * Contact.tags 条目（画像 SSOT 结构，与 sidebar-tags.service TagItem 对齐）
 * source：CHANNEL（注册来源）/ LIVECODE（活码归因）/ BEHAVIOR（行为/意图）/ MANUAL（运营手动打标）
 */
export interface ContactTagItem {
  name: string;
  source: string;
  refId?: string;
  at?: string;
}

export interface TagAggRow {
  name: string;
  sources: string[];
  customers: number;
  latestAt: string | null;
}

/** 内存聚合 Contact.tags → 标签字典（SSOT 在 Json 字段；B2B 私域量级下 V1 可接受） */
export function aggregateTags(rows: { tags: unknown }[]): TagAggRow[] {
  const byName = new Map<
    string,
    { sources: Set<string>; customers: number; latestAt: string | null }
  >();
  for (const row of rows) {
    const tags = Array.isArray(row.tags) ? (row.tags as ContactTagItem[]) : [];
    // 同一客户同名标签只计一次
    const names = [...new Set(tags.map((t) => t.name).filter(Boolean))];
    for (const name of names) {
      let agg = byName.get(name);
      if (!agg) {
        agg = { sources: new Set(), customers: 0, latestAt: null };
        byName.set(name, agg);
      }
      agg.customers += 1;
      for (const t of tags) {
        if (t.name !== name) continue;
        if (t.source) agg.sources.add(t.source);
        const at = t.at ?? '';
        if (at && (!agg.latestAt || at > agg.latestAt)) agg.latestAt = at;
      }
    }
  }
  return [...byName.entries()]
    .map(([name, agg]) => ({
      name,
      sources: [...agg.sources],
      customers: agg.customers,
      latestAt: agg.latestAt,
    }))
    .sort((a, b) => b.customers - a.customers);
}

/** 应用 StandardListPage 传来的 where（search → name.contains / select → source eq） */
export function applyTagWhere(rows: TagAggRow[], where: any): TagAggRow[] {
  let out = rows;
  const nameCond = where?.name;
  if (nameCond !== undefined) {
    const kw = typeof nameCond === 'object' && nameCond !== null ? nameCond.contains : nameCond;
    if (kw) out = out.filter((r) => r.name.toLowerCase().includes(String(kw).toLowerCase()));
  }
  if (where?.source) {
    out = out.filter((r) => r.sources.includes(where.source));
  }
  return out;
}

const listQuerySchema = z
  .object({
    page: z.number().int().positive().optional(),
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().positive().optional(),
    where: z.any().optional(),
  })
  .optional();

/**
 * 客户标签（Contact.tags 聚合视图 + 运营手动打标）
 * 标签无独立字典表：SSOT 是 Contact.tags Json（PRD 双写拍板）；行为标签由订单实时推导，
 * 渠道/活码标签由归因回调写入 —— 本 router 只管理 MANUAL 来源的增删。
 * 企微原生标签双写 V1 仅覆盖带 tagId 的自动标签（见 external-contact.trySyncWecomTags），
 * 手动标签缺 tagId 映射，暂只写自有画像（与 F8 自动标签的既有缺口一致）。
 */
export const contactTagRouter = router({
  getMany: permissionProcedure('contacttag', 'read')
    .input(listQuerySchema)
    .query(async ({ ctx, input }) => {
      const page = input?.page ?? 1;
      const pageSize = input?.limit ?? input?.pageSize ?? 10;

      const rows = await ctx.prisma.contact.findMany({ select: { tags: true } });
      const all = applyTagWhere(aggregateTags(rows), input?.where);
      return {
        items: all.slice((page - 1) * pageSize, page * pageSize),
        total: all.length,
        page,
        pageSize,
        totalPages: Math.ceil(all.length / pageSize),
      };
    }),

  /** 查看打某标签的客户（标签详情 Drawer） */
  listContacts: permissionProcedure('contacttag', 'read')
    .input(
      z.object({
        name: z.string().min(1),
        page: z.number().int().positive().optional(),
        pageSize: z.number().int().positive().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const page = input.page ?? 1;
      const pageSize = input.pageSize ?? 10;
      const rows = await ctx.prisma.contact.findMany({
        select: {
          id: true,
          nickname: true,
          phone: true,
          status: true,
          intentLevel: true,
          createdAt: true,
          tags: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      const matched = rows.filter((r) =>
        (Array.isArray(r.tags) ? (r.tags as ContactTagItem[]) : []).some(
          (t) => t.name === input.name,
        ),
      );
      return {
        items: matched
          .slice((page - 1) * pageSize, page * pageSize)
          .map(({ tags: _tags, ...rest }) => rest),
        total: matched.length,
        page,
        pageSize,
        totalPages: Math.ceil(matched.length / pageSize),
      };
    }),

  /** 手动打标：同名去重后写入 source=MANUAL 条目；新词自动注册 ACTIVE 词表（受控运营轴） */
  addTags: permissionProcedure('contacttag', 'write')
    .input(z.object({ contactId: z.string(), names: z.array(z.string().min(1)).min(1) }))
    .mutation(async ({ ctx, input }) => {
      const contact = await ctx.prisma.contact.findUnique({
        where: { id: input.contactId },
        select: { id: true, tags: true },
      });
      if (!contact) {
        throw new Error('客户不存在');
      }
      const existing = Array.isArray(contact.tags) ? (contact.tags as ContactTagItem[]) : [];
      const at = new Date().toISOString();
      const added = input.names
        .filter((name) => !existing.some((t) => t.name === name))
        .map((name) => ({ name, source: 'MANUAL', at }));
      if (added.length === 0) {
        return { added: 0 };
      }
      await ctx.prisma.contact.update({
        where: { id: contact.id },
        data: { tags: [...existing, ...added] },
      });
      // 手动打标天然受控（运营自输即运营意图），自动注册进词表供分群枚举/打标联想
      await ctx.app
        .get(TagDefService)
        .ensureActive(
          added.map((t) => t.name),
          ctx.user?.id,
        )
        .catch(() => undefined);
      return { added: added.length };
    }),

  /** 移除标签：仅 MANUAL 条目可移除（渠道/行为标签非运营资产，行为标签会重新推导） */
  removeTag: permissionProcedure('contacttag', 'write')
    .input(z.object({ contactId: z.string(), name: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      return removeManualTagFromContact(ctx.prisma, input.contactId, input.name);
    }),

  /** 批量移除：对所有打此 MANUAL 标签的客户移除（标签页行操作） */
  removeTagEverywhere: permissionProcedure('contacttag', 'write')
    .input(z.object({ name: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const rows = await ctx.prisma.contact.findMany({ select: { id: true, tags: true } });
      let removed = 0;
      for (const row of rows) {
        const tags = Array.isArray(row.tags) ? (row.tags as ContactTagItem[]) : [];
        if (tags.some((t) => t.name === input.name && t.source === 'MANUAL')) {
          await removeManualTagFromContact(ctx.prisma, row.id, input.name);
          removed += 1;
        }
      }
      return { removed };
    }),

  /** 存量自由词（未进词表的 Contact.tags 聚合词）——标签页「收录存量」Drawer 数据源 */
  orphans: permissionProcedure('contacttag', 'read').query(async ({ ctx }) => {
    const [rows, tagDefs] = await Promise.all([
      ctx.prisma.contact.findMany({ select: { tags: true } }),
      ctx.prisma.tagDef.findMany({ select: { name: true } }),
    ]);
    const registered = new Set(tagDefs.map((t) => t.name));
    return aggregateTags(rows).filter((r) => !registered.has(r.name));
  }),

  /** 全量标签客户数映射（词表页富化：{name: customers}，B2B 量级内存聚合与旧页同口径） */
  stats: permissionProcedure('contacttag', 'read').query(async ({ ctx }) => {
    const rows = await ctx.prisma.contact.findMany({ select: { tags: true } });
    const out: Record<string, number> = {};
    for (const r of aggregateTags(rows)) out[r.name] = r.customers;
    return out;
  }),
});

/** 从单个客户移除 MANUAL 同名条目（非手动来源报错拒绝） */
async function removeManualTagFromContact(
  prisma: any,
  contactId: string,
  name: string,
): Promise<{ removed: number }> {
  const contact = await prisma.contact.findUnique({
    where: { id: contactId },
    select: { id: true, tags: true },
  });
  if (!contact) throw new Error('客户不存在');

  const tags = Array.isArray(contact.tags) ? (contact.tags as ContactTagItem[]) : [];
  const target = tags.find((t) => t.name === name);
  if (!target) return { removed: 0 };
  if (target.source !== 'MANUAL') {
    throw new Error(`标签「${name}」来源为 ${target.source}，仅手动标签可移除`);
  }

  await prisma.contact.update({
    where: { id: contactId },
    data: { tags: tags.filter((t) => !(t.name === name && t.source === 'MANUAL')) },
  });
  return { removed: 1 };
}
