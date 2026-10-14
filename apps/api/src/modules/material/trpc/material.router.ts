import { z } from 'zod';
import { getWechatService, permissionProcedure, router } from '../../../trpc/trpc';

/**
 * 增长物料：带参数小程序码生成（工具页，即生成即下载，不落库）。
 * page 必须为已发布小程序版本中存在的路径，故映射收敛在服务端，
 * admin 只选语义项不暴露裸路径。
 */
const MATERIAL_TARGET_PAGES: Record<string, { page: string; label: string }> = {
  // 包裹卡受众 = 已购未核销的公域用户，直落抖音订单核销页（mvp 步骤 1 主链路）
  PACKAGE_CARD: { page: 'pages/order/external/redeem', label: '包裹卡' },
  HOME: { page: 'pages/index/index', label: '首页' },
};

export const materialRouter = router({
  /** 生成带参小程序码：scene=c=<campaign>（≤32 可见字符），落地页消费 c 做渠道归因 */
  generateQr: permissionProcedure('material', 'read')
    .input(
      z.object({
        target: z.enum(['PACKAGE_CARD', 'HOME']),
        campaign: z
          .string()
          .regex(/^[a-zA-Z0-9_-]{1,16}$/, '活动标识仅限字母/数字/下划线/中划线，最多 16 字符'),
      }),
    )
    .mutation(async ({ input }) => {
      const target = MATERIAL_TARGET_PAGES[input.target];
      if (!target) throw new Error(`未知物料目标: ${input.target}`);

      const scene = `c=${input.campaign}`;
      const buffer = await getWechatService().generateMiniProgramCode(scene, target.page);
      return { base64: buffer.toString('base64'), scene, page: target.page };
    }),
});
