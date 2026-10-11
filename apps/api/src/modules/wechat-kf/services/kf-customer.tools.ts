import { z } from 'zod';
import { PrismaService } from '../../../prisma/prisma.service';
import { PointsService } from '../../points/services/points.service';
import type { AgentToolDef, ToolExecContext } from '../../agent-runtime/tools/types';
import { clampLimit, money } from '../../agent-runtime/tools/format';
import { PAID_LIKE_STATUSES } from '@wesale/shared';

/**
 * KF 顾客侧工具（区别于 boss 工具的「顾客只能查自己」约束）：
 * - 输入 schema 不含任何身份参数——zod parse 自动剥离未知键，
 *   即使 LLM 传入 userId/contactId 也不会生效；
 * - 身份由服务端从会话链路（ConversationSession → Contact → User）解析后
 *   经执行上下文硬绑定注入，工具内不做任何身份参数接受。
 */
export interface KfToolExecContext extends ToolExecContext {
  /** 审计归属复用 adminId 槽位，填 `kf:${externalUserId}` */
  externalUserId: string;
  /** 会话归属 Contact，恒有（KF 建单挂 contactId） */
  contactId: string;
  /** OneID 关联的小程序用户；null = 未绑定（积分不可查） */
  userId: string | null;
  /** 发卡通道：订单卡小程序消息目标（打包建单工具用） */
  openKfId: string;
  /** 会话归属：建单挂 session + 打包单防重哨兵检索 */
  sessionId: string;
}

/** 从注册表透传的 ToolExecContext 取回顾客身份（注册表仅透传，类型收窄在此收敛） */
function asKfCtx(ctx: ToolExecContext): KfToolExecContext {
  return ctx as KfToolExecContext;
}

/** 顾客订单查询的统一身份口径：KF 建单挂 contactId、小程序单挂 userId（OneID 打通后两端合并） */
function identityWhere(ctx: KfToolExecContext) {
  return {
    OR: [{ contactId: ctx.contactId }, ...(ctx.userId ? [{ userId: ctx.userId }] : [])],
  };
}

export function createKfCustomerTools(
  prisma: PrismaService,
  pointsService: PointsService,
): AgentToolDef[] {
  return [
    {
      name: 'query_my_orders',
      label: '我的订单',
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
        const identity = asKfCtx(ctx);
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
      description:
        '查询当前咨询顾客本人的积分余额、累计消费与会员等级。顾客问「我的积分」「积分有多少」「会员等级」时调用。' +
        '入参无需也不能传顾客标识，系统自动定位当前咨询顾客本人。',
      inputSchema: z.object({}),
      execute: async (_args, ctx) => {
        const identity = asKfCtx(ctx);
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
      description:
        '查询当前咨询顾客本人在本店的消费汇总（累计消费金额、订单数、各状态单数、最近付款时间）。' +
        '顾客问「我消费了多少」「买过几次」「累计花了多少钱」时调用。' +
        '入参无需也不能传顾客标识，系统自动定位当前咨询顾客本人。',
      inputSchema: z.object({}),
      execute: async (_args, ctx) => {
        const identity = asKfCtx(ctx);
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
