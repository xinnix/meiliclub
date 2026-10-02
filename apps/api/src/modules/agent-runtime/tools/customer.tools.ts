import { z } from 'zod';
import type { PrismaService } from '../../../prisma/prisma.service';
import { SidebarProfileService } from '../../sidebar/services/sidebar-profile.service';
import type { AgentToolDef, ToolExecContext } from './types';

/**
 * 企微客户画像工具。⚠️ SidebarProfileService.getProfile 查不到 Contact 会自动建档
 * （侧边栏语境的正确行为）——只读查询工具必须绕开：先自行 findUnique/findFirst，
 * 查不到返回 found:false，绝不进 create 路径。
 */
export function createCustomerTools(
  prisma: PrismaService,
  sidebarProfileService: SidebarProfileService,
): AgentToolDef[] {
  return [
    {
      name: 'query_customer_profile',
      label: '客户画像',
      description:
        '查询企微客户的 360° 画像：客户来源/渠道、意向等级、标签、关联小程序用户的完整订单历史、积分、最近会话摘要。入参用企微 externalUserId（也可传 KF openId）。回答「XX 客户什么情况」「这个客户买过什么」用这个。',
      inputSchema: z.object({
        externalUserId: z.string().min(1).describe('企微外部联系人 ID 或 KF openId'),
      }),
      execute: async (args, ctx: ToolExecContext) => {
        const input = z.object({ externalUserId: z.string().min(1) }).parse(args);

        // 只读守卫：不存在的客户直接返回 found:false（getProfile 会自动建档，这里不能触发）
        const contact =
          (await prisma.contact.findUnique({ where: { externalUserId: input.externalUserId } })) ??
          (await prisma.contact.findFirst({ where: { openId: input.externalUserId } }));
        if (!contact) {
          return {
            found: false,
            message: '未找到该客户，请确认 externalUserId/openId 是否正确（系统不会自动建档）',
          };
        }

        // corpId 取首个启用配置（fetchExternalDetail 软校验失败自动降级自有画像，不阻断）
        const corpId =
          (
            await prisma.wecomConfig.findFirst({
              where: { isActive: true },
              select: { corpId: true },
            })
          )?.corpId ?? '';

        const profile = await sidebarProfileService.getProfile(input.externalUserId, {
          userId: ctx.adminId,
          corpId,
        });
        return { found: true, profile };
      },
    },
  ];
}
