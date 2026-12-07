/**
 * 演示 mock 数据（对齐 1204 会议十五屏演示）。
 *
 * ⚠️ 这里集中收口所有「界面先行、后端未立」的演示数据，替换点逐项标注：
 * - 门店 / 美容师 / 到店券 → A-P3（M3 渠道绑定与到店单），见 docs/customer-app-demo-gap.md §二.1–2
 * - 满减券 → A-P4（M4 企微发券与满减券，闸门 G4 未拍板），见 §二.3
 *
 * 约定：页面只从本模块读演示数据，不在业务层散落 if (mock)；接真实接口时
 * 删掉对应导出、把调用点换成 API 即可。
 */

/** 演示门店（A-P3 前的门店字典替身；坐标用于真实 uni.openLocation 导航） */
export interface DemoStore {
  id: string
  name: string
  address: string
  /** 与定位点的演示距离文案 */
  distanceText: string
  staffCount: number
  openUntil: string
  /** 演示坐标（杭州滨江，仅供导航预览） */
  lat: number
  lng: number
  phone: string
}

export const DEMO_STORES: DemoStore[] = [
  {
    id: 'shiguang-bj',
    name: '拾光美肌 · 滨江店',
    address: '江南大道 228 号 3 层',
    distanceText: '850 m',
    staffCount: 3,
    openUntil: '营业至 21:00',
    lat: 30.2084,
    lng: 120.2119,
    phone: '0571-87654321',
  },
  {
    id: 'muyan-wxc',
    name: '慕颜护肤 · 万象城店',
    address: '江虹路 558 号 B1',
    distanceText: '1.8 km',
    staffCount: 2,
    openUntil: '营业至 22:00',
    lat: 30.2008,
    lng: 120.1932,
    phone: '0571-87654322',
  },
  {
    id: 'yunzhi-xg',
    name: '芸之美 · 星光店',
    address: '闻涛路 88 号 2 层',
    distanceText: '3.2 km',
    staffCount: 1,
    openUntil: '营业至 20:30',
    lat: 30.2205,
    lng: 120.2216,
    phone: '0571-87654323',
  },
]

/** 演示专属美容师（随默认门店；A-P3 绑定关系落地后由渠道数据给出） */
export const DEMO_ADVISOR = {
  name: '陈静',
  role: '美容师',
  /** 头像占位：姓氏字 + lilac 底（与演示 ava 一致） */
  avatarText: '陈',
} as const

/** 报告联动的到店券（演示 s-store 两张票；A-P3 后由券中心发放） */
export const DEMO_TICKETS = {
  service: { name: '屏障修护护理', spec: '到店体验 · 60 分钟', valueText: '¥398' },
  sample: { name: '修护精华小样', spec: '到店领取 · 3 支', valueText: '¥69' },
} as const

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

/* ---- 绑定态（演示 s-bound）：A-P3 前落设备本地，接渠道接口后删除 ---- */

const BOUND_STORE_KEY = 'demo_bound_store'

export function readDemoStore(): DemoStore | null {
  try {
    const stored = uni.getStorageSync(BOUND_STORE_KEY) as DemoStore | ''
    return stored && stored.id ? stored : null
  } catch {
    return null
  }
}

export function bindDemoStore(store: DemoStore): void {
  uni.setStorageSync(BOUND_STORE_KEY, store)
  // 演示券码在绑定时生成一次，之后稳定（A-P3 后由到店单发码）
  uni.setStorageSync(
    'demo_redeem_code',
    `LH-DEMO-${store.id.toUpperCase().slice(0, 6)}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
  )
}

export function readDemoRedeemCode(): string {
  return (uni.getStorageSync('demo_redeem_code') as string) || 'LH-DEMO-CODE'
}
