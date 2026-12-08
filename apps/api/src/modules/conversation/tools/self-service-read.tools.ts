import { z } from 'zod';
import { PrismaService } from '../../../prisma/prisma.service';
import { PointsService } from '../../points/services/points.service';
import type { AgentToolDef, ToolExecContext } from '../../agent-runtime/tools/types';
import { clampLimit, money } from '../../agent-runtime/tools/format';
import { PAID_LIKE_STATUSES } from '@meiliclub/shared';
import type { SelfServiceToolContext } from '../types';

/**
 * 通道自助查询工具（S3 自 wechat-kf/kf-customer.tools 泛化上移，KF/Mall 双端共用）：
 * - 输入 schema 不含任何身份参数——zod parse 自动剥离未知键，
 *   即使 LLM 传入 userId/contactId 也不会生效；
 * - 身份由服务端从会话链路解析后经执行上下文硬绑定注入，工具内不做任何身份参数接受；
 * - 身份口径 OR[contactId, userId]（KF 建单挂 contactId、小程序单挂 userId，OneID 打通后两端合并）；
 *   双空（mall 未登录）→ bound:false，引导登录。
 */
export function asSelfServiceCtx(ctx: ToolExecContext): SelfServiceToolContext {
  return ctx as SelfServiceToolContext;
}

/** 未绑定/匿名会话的统一返回语义（工具自兜底，不 throw） */
export function unboundResult(): { bound: false; message: string } {
  return {
    bound: false,
    message: '顾客未绑定小程序账号，无法查询；可引导顾客进入小程序登录后自动关联',
  };
}

/** 顾客订单/消费查询的统一身份口径：contactId/userId 双可空（mall 未登录双空 → 调用方前置 guard） */
function identityWhere(ctx: SelfServiceToolContext) {
  return {
    OR: [
      ...(ctx.contactId ? [{ contactId: ctx.contactId }] : []),
      ...(ctx.userId ? [{ userId: ctx.userId }] : []),
    ],
  };
}

/** 双空身份 guard（匿名会话直查无归属数据）：KF 恒有 contactId 不触发，mall 未登录触发 */
function hasIdentity(ctx: SelfServiceToolContext): boolean {
  return Boolean(ctx.contactId || ctx.userId);
}

export function createSelfServiceReadTools(
  prisma: PrismaService,
  pointsService: PointsService,
): AgentToolDef[] {
  return [
    {
      name: 'query_my_orders',
      label: '我的订单',
      platform: 'meiliclub',
      description:
        '查询当前咨询顾客本人的订单列表（含待付款/待发货/已发货状态、物流公司与物流单号）。' +
        '顾客问「我的订单」「发货了吗」「物流到哪了」「多久到货」时调用。' +
        '入参无需也不能传顾客标识，系统自动定位当前咨询顾客本人。',
      inputSchema: z.object({
        onlyShipped: z.boolean().optional().describe('填 true 时仅查已发货（待收货）的订单'),
        limit: z.number().int().optional().describe('返回条数，默认 10，最多 20'),
      }),
      execute: async (args, ctx) => {
        const input = args as { onlyShipped?: boolean; limit?: number };
        const identity = asSelfServiceCtx(ctx);
        if (!hasIdentity(identity)) return unboundResult();
        const orders = await prisma.order.findMany({
          where: {
            AND: [
              identityWhere(identity),
              ...(input.onlyShipped ? [{ status: 'SHIPPED' as const }] : []),
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: clampLimit(input.limit),
          select: {
            orderNo: true,
            status: true,
            quantity: true,
            totalAmountFen: true,
            createdAt: true,
            paidAt: true,
            shippedAt: true,
            shipCompany: true,
            shipNo: true,
            product: { select: { name: true } },
            gift: { select: { name: true } },
            items: { select: { quantity: true, product: { select: { name: true } } } },
          },
        });
        return {
          total: orders.length,
          items: orders.map((o) => ({
            orderNo: o.orderNo,
            status: o.status,
            // 多商品合单透出明细概要；单商品/存量单回落 product/gift 名
            orderItems: o.items.length
              ? o.items.map((i) => ({ name: i.product?.name ?? '商品', quantity: i.quantity }))
              : undefined,
            productName: o.items[0]?.product?.name ?? o.product?.name ?? o.gift?.name ?? null,
            quantity: o.quantity,
            amount: money(o.totalAmountFen),
            createdAt: o.createdAt.toISOString(),
            paidAt: o.paidAt?.toISOString() ?? null,
            shippedAt: o.shippedAt?.toISOString() ?? null,
            shipCompany: o.shipCompany,
            shipNo: o.shipNo,
          })),
        };
      },
    },
    {
      name: 'query_my_points',
      label: '我的积分',
      platform: 'meiliclub',
      description:
        '查询当前咨询顾客本人的积分余额、累计消费与会员等级。顾客问「我的积分」「积分有多少」「会员等级」时调用。' +
        '入参无需也不能传顾客标识，系统自动定位当前咨询顾客本人。',
      inputSchema: z.object({}),
      execute: async (_args, ctx) => {
        const identity = asSelfServiceCtx(ctx);
        if (!identity.userId) {
          return {
            bound: false,
            message: '顾客未绑定小程序账号，无法查询积分；可引导顾客进入小程序登录后自动关联',
          };
        }
        // getSummaryForUser 对不存在用户 throw；此处降级为未绑定语义（OneID 悬挂引用防护）
        const summary = await pointsService.getSummaryForUser(identity.userId).catch(() => null);
        if (!summary) {
          return {
            bound: false,
            message: '顾客账号信息异常，无法查询积分；建议引导顾客重新登录小程序',
          };
        }
        return {
          bound: true,
          pointsBalance: summary.pointsBalance,
          totalPaid: money(summary.totalPaidFen),
          levelName: summary.level?.name ?? null,
          nextLevelName: summary.nextLevel?.name ?? null,
          nextLevelGap: summary.nextLevelGapFen != null ? money(summary.nextLevelGapFen) : null,
        };
      },
    },
    {
      name: 'query_my_spending',
      label: '我的消费',
      platform: 'meiliclub',
      description:
        '查询当前咨询顾客本人在本店的消费汇总（累计消费金额、订单数、各状态单数、最近付款时间）。' +
        '顾客问「我消费了多少」「买过几次」「累计花了多少钱」时调用。' +
        '入参无需也不能传顾客标识，系统自动定位当前咨询顾客本人。',
      inputSchema: z.object({}),
      execute: async (_args, ctx) => {
        const identity = asSelfServiceCtx(ctx);
        if (!hasIdentity(identity)) return unboundResult();
        const orders = await prisma.order.findMany({
          where: { AND: [identityWhere(identity), { status: { in: [...PAID_LIKE_STATUSES] } }] },
          select: { status: true, totalAmountFen: true, paidAt: true },
        });
        const totalPaidFen = orders.reduce((sum, o) => sum + o.totalAmountFen, 0);
        const lastPaidAt = orders
          .map((o) => o.paidAt)
          .filter((d): d is Date => d != null)
          .sort((a, b) => b.getTime() - a.getTime())[0];
        const byStatus: Record<string, number> = {};
        for (const o of orders) {
          byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
        }
        return {
          totalPaid: money(totalPaidFen),
          paidOrderCount: orders.length,
          byStatus,
          lastPaidAt: lastPaidAt?.toISOString() ?? null,
        };
      },
    },
  ];
}
