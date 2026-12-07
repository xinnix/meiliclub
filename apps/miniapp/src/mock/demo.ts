/**
 * 演示 mock 数据（对齐 1204 会议十五屏演示）。
 *
 * ⚠️ 这里集中收口所有「界面先行、后端未立」的演示数据，替换点逐项标注：
 * - 满减券 → A-P4（M4 企微发券与满减券，闸门 G4 未拍板），见 docs/customer-app-demo-gap.md §二.3
 *
 * 约定：页面只从本模块读演示数据，不在业务层散落 if (mock)；接真实接口时
 * 删掉对应导出、把调用点换成 API 即可。
 */

/**
 * 满减券（演示 s-order 券开关行）。
 * enabled 默认关闭：真实支付页不展示假优惠；演示时置 true 或给 confirm 页带
 * ?demoCoupon=1 进入。G4 券语义拍板后由 A-P4 真实券替换。
 */
export const DEMO_COUPON = {
  enabled: false,
  name: '新人专享',
  label: '满 399 减 80',
  thresholdFen: 39900,
  discountFen: 8000,
} as const
