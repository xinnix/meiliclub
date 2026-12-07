import { z } from 'zod';
import { router, permissionProcedure, getChannelPairingService } from '../../../trpc/trpc';

/**
 * 渠道绑定管理端接口（C1 只提供美容师配对能力，页面在 C4）：
 * - pairingReport：在册美容师已配对/未配对明细
 * - autoPair：按手机号自动配对一轮，返回本次结果与最新报表
 * 手机号同步入口在 employee.syncPhonesFromWecom（走企微通讯录）。
 */
export const channelRouter = router({
  pairingReport: permissionProcedure('employee', 'read')
    .input(z.object({}).optional())
    .query(() => getChannelPairingService().getReport()),

  autoPair: permissionProcedure('employee', 'update')
    .input(z.object({}).optional())
    .mutation(() => getChannelPairingService().autoPair()),
});
