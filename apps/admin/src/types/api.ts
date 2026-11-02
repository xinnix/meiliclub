// Type bridge for AppRouter
// Using any to avoid tRPC type checking issues in monorepo setup
/* eslint-disable @typescript-eslint/no-explicit-any -- 全仓唯一豁免点:tRPC 边界弱类型出口(Known Issue: AppRouter=any)。根治 = 打通真实 AppRouter,见 CLAUDE.md Known Issues */
export type AppRouter = any;

/**
 * tRPC 弱类型别名:业务代码确需弱类型时一律引用它,禁止裸 any(eslint 规则已是 error)。
 * grep LooseValue 即可枚举全部弱类型位点,待真实 AppRouter 打通后逐点收敛成真实类型。
 */
export type LooseValue = any;
