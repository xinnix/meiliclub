import { z } from 'zod';
import type { PrismaService } from '../../../prisma/prisma.service';
import { PointsService } from '../../points/services/points.service';
import type { AgentToolDef } from './types';
import { clampLimit, maskPhone, money } from './format';

/** 用户查询工具组（小程序顾客）。select 白名单最小化数据面；phone 一律尾号遮蔽 */
export function createUserTools(
  prisma: PrismaService,
  pointsService: PointsService,
): AgentToolDef[] {
  const userSelect = {
    id: true,
    nickname: true,
    phone: true,
    pointsBalance: true,
    totalPaidFen: true,
    createdAt: true,
    lastLoginAt: true,
  } as const;

  const toDto = (u: {
    id: string;
    nickname: string | null;
    phone: string | null;
    pointsBalance: number;
    totalPaidFen: number;
    createdAt: Date;
    lastLoginAt: Date | null;
  }) => ({
    id: u.id,
    nickname: u.nickname,
    phone: maskPhone(u.phone),
    pointsBalance: u.pointsBalance,
    totalPaid: money(u.totalPaidFen),
    registeredAt: u.createdAt.toISOString().slice(0, 10),
    lastLoginAt: u.lastLoginAt?.toISOString().slice(0, 10) ?? null,
  });

  return [
    {
      name: 'search_users',
      label: '搜索用户',
      platform: 'meiliclub',
      description:
        '按关键词搜索小程序注册用户（匹配昵称/手机号），返回昵称、手机号（脱敏）、积分余额、累计消费。回答「找一下叫 XX 的客户」「这个手机号的顾客」用这个。',
      inputSchema: z.object({
        keyword: z.string().min(1).describe('昵称或手机号关键词'),
        limit: z.number().int().optional().describe('返回条数，默认 10，最大 20'),
      }),
      execute: async (args) => {
        const input = z
          .object({ keyword: z.string().min(1), limit: z.number().int().optional() })
          .parse(args);
        const users = await prisma.user.findMany({
          where: {
            deletedAt: null,
            OR: [{ nickname: { contains: input.keyword } }, { phone: { contains: input.keyword } }],
          },
          select: userSelect,
          take: clampLimit(input.limit),
          orderBy: { createdAt: 'desc' },
        });
        return { total: users.length, items: users.map(toDto) };
      },
    },
    {
      name: 'query_user_profile',
      label: '用户详情',
      platform: 'meiliclub',
      description:
        '查询单个小程序用户的完整画像：基础信息、会员等级与进度、积分余额、最近 10 笔订单（含商品与金额）。先 search_users 拿到用户 id 再用这个。',
      inputSchema: z.object({
        userId: z.string().min(1).describe('用户 ID（search_users 返回的 id）'),
      }),
      execute: async (args) => {
        const input = z.object({ userId: z.string().min(1) }).parse(args);
        const user = await prisma.user.findUnique({
          where: { id: input.userId },
          select: userSelect,
        });
        if (!user) return { found: false, message: '用户不存在' };

        const [summary, orders] = await Promise.all([
          pointsService.getSummaryForUser(input.userId).catch(() => null),
          prisma.order.findMany({
            where: { userId: input.userId },
            select: {
              orderNo: true,
              status: true,
              totalAmountFen: true,
              createdAt: true,
              product: { select: { name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          }),
        ]);

        return {
          found: true,
          user: toDto(user),
          membership: summary
            ? {
                levelName: summary.level?.name ?? null,
                cycleGrowthValue: summary.cycleGrowthValue,
                nextLevelName: summary.nextLevel?.name ?? null,
                nextGapGrowth: summary.nextGapGrowth,
              }
            : null,
          recentOrders: orders.map((o) => ({
            orderNo: o.orderNo,
            status: o.status,
            productName: o.product?.name ?? null,
            amount: money(o.totalAmountFen),
            createdAt: o.createdAt.toISOString().slice(0, 10),
          })),
        };
      },
    },
    {
      name: 'query_top_customers',
      label: '消费排行',
      platform: 'meiliclub',
      description:
        '查询累计消费 Top N 的小程序用户排行（按累计付费金额降序）。回答「消费最高的客户是谁」「大客户排行」用这个。',
      inputSchema: z.object({
        limit: z.number().int().optional().describe('排行条数，默认 10，最大 20'),
      }),
      execute: async (args) => {
        const input = z.object({ limit: z.number().int().optional() }).parse(args);
        const users = await prisma.user.findMany({
          where: { deletedAt: null, totalPaidFen: { gt: 0 } },
          select: userSelect,
          orderBy: { totalPaidFen: 'desc' },
          take: clampLimit(input.limit),
        });
        return {
          total: users.length,
          items: users.map((u, i) => ({ rank: i + 1, ...toDto(u) })),
        };
      },
    },
  ];
}
