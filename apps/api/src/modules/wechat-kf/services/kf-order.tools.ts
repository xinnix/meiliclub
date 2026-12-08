import { z } from 'zod';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderService } from '../../product/services/order.service';
import type { AgentToolDef, ToolExecContext } from '../../agent-runtime/tools/types';
import { money } from '../../agent-runtime/tools/format';
import { KfToolExecContext } from './kf-customer.tools';

/** 打包建单工具名（防双卡守卫据此跳过 sendPaymentLink 单商品订单卡） */
export const KF_PACKAGE_ORDER_TOOL = 'create_package_order';

/** 打包商品种数上限（工具层比服务层 MAX_ORDER_ITEMS=10 更紧：客服推荐组合场景够用） */
const KF_PACKAGE_MAX_ITEMS = 5;
const MAX_ITEM_QUANTITY = 99;

/** 打包单防重哨兵：metadata.packagedBy 标记（同会话未过期 PENDING 打包单复用不重建） */
const PACKAGE_META_KEY = 'packagedBy';
const PACKAGE_META_VALUE = 'kf_package_tool';

function asKfCtx(ctx: ToolExecContext): KfToolExecContext {
  return ctx as KfToolExecContext;
}

/**
 * KF 打包建单工具（S3 拆分：工具只做业务——建单；卡片发送上移到通道适配器，
 * 由 KfReplyActionsService.sendCardForToolCall 在回复发送阶段投递）。
 * 身份硬绑定（入参零身份参数，contactId/sessionId 全部来自执行上下文）；
 * 金额服务端按商品现价快照计算，LLM 不可定价（红线 7：不自动破例）。
 */
export function createKfOrderTools(
  prisma: PrismaService,
  orderService: OrderService,
): AgentToolDef[] {
  return [
    {
      name: KF_PACKAGE_ORDER_TOOL,
      label: '打包建单',
      platform: 'meiliclub',
      description:
        '把顾客确定要一起购买的多个商品（1-5 种，可带数量）打包成一张待支付订单，系统会自动向顾客发送小程序订单卡片，顾客点卡片可一次支付全部商品。' +
        '顾客明确表示多个商品一起买/一起下单时调用；同一商品不要重复传，无法确定商品时先确认。' +
        '调用成功后不要把 sendPaymentLink 置为 true，reply 中自然告知顾客订单已打包好、卡片稍后自动弹出即可。',
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              slug: z.string().min(1).describe('商品 slug（产品标识）'),
              quantity: z.number().int().min(1).max(99).optional().describe('购买数量，默认 1'),
            }),
          )
          .min(1)
          .max(KF_PACKAGE_MAX_ITEMS)
          .describe('打包商品清单'),
      }),
      execute: async (args, ctx) => {
        const input = args as { items: { slug: string; quantity?: number }[] };
        const identity = asKfCtx(ctx);

        // 归一化：数量 clamp、同 slug 去重累加（累加总量再 clamp）、条数 clamp
        const merged = new Map<string, number>();
        for (const item of input.items.slice(0, KF_PACKAGE_MAX_ITEMS)) {
          const quantity = Math.min(MAX_ITEM_QUANTITY, Math.max(1, Math.trunc(item.quantity ?? 1)));
          merged.set(item.slug, (merged.get(item.slug) ?? 0) + quantity);
        }
        for (const [slug, total] of merged) {
          merged.set(slug, Math.min(MAX_ITEM_QUANTITY, total));
        }
        const items = [...merged.entries()].map(([slug, quantity]) => ({ slug, quantity }));

        // 防重哨兵：本会话已有未过期 PENDING 打包单 → 复用同单（适配器重发卡片），不重复建单
        const pendingPackages = await prisma.order.findMany({
          where: {
            sessionId: identity.sessionId,
            contactId: identity.contactId,
            status: 'PENDING',
            expireAt: { gt: new Date() },
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
          include: {
            items: { include: { product: { select: { name: true, slug: true } } } },
          },
        });
        const reused = pendingPackages.find(
          (o) => (o.metadata as any)?.[PACKAGE_META_KEY] === PACKAGE_META_VALUE,
        );
        if (reused) {
          return {
            reused: true,
            orderNo: reused.orderNo,
            totalAmount: money(reused.totalAmountFen),
            totalAmountFen: reused.totalAmountFen,
            message: '该会话已有待支付的打包订单，未重复建单',
          };
        }

        // 建单（PENDING，归因 Contact + 挂会话；userId 有值直接归属可跳过领取步）
        const order = await orderService.createOrder({
          contactId: identity.contactId,
          items: items.map((i) => ({ productId: i.slug, quantity: i.quantity })),
          sessionId: identity.sessionId,
          userId: identity.userId ?? undefined,
          metadata: { [PACKAGE_META_KEY]: PACKAGE_META_VALUE },
        });

        return {
          reused: false,
          orderNo: order.orderNo,
          items: (order.items ?? []).map((i) => ({
            name: i.product?.name ?? '商品',
            quantity: i.quantity,
            price: money(i.unitPriceFen),
          })),
          totalAmount: money(order.totalAmountFen),
          totalAmountFen: order.totalAmountFen,
          message: '订单已打包好，订单卡片稍后自动发送给顾客，点击卡片可一次支付全部商品',
        };
      },
    },
  ];
}
