import type { ChannelBinding } from '@/api/channel'
import type { SkinReportView } from '@/api/skin'

/**
 * 我的页合并区块纯逻辑：
 * - 皮肤档案 + AI 测肤合并卡（最新报告摘要）
 * - 我的门店 + 专属美容师合并卡（渠道绑定快照，首页美容师卡同源复用）
 */

/** 肌肤卡展示态：hasReport=false 时用 hint 引导测肤 */
export interface MineSkinPanelView {
  hasReport: boolean
  summary: string
  hint: string
}

const SKIN_EMPTY_HINT = '完成 AI 测肤，生成专属肌肤报告'

/** 最新测肤报告 → 肌肤卡摘要（肤质 · 首个主要关注；无报告给引导文案） */
export function resolveSkinPanel(
  latest: Pick<SkinReportView, 'skinType' | 'concerns'> | null | undefined,
): MineSkinPanelView {
  const skinType = latest?.skinType?.trim() ?? ''
  if (!skinType) {
    return { hasReport: false, summary: '', hint: SKIN_EMPTY_HINT }
  }
  const concern = latest?.concerns?.[0]?.trim() ?? ''
  const summary = concern ? `${skinType} · ${concern}` : skinType
  return { hasReport: true, summary, hint: summary }
}

/** 门店 + 专属美容师展示态 */
export interface MineStoreStaffView {
  bound: boolean
  storeName: string
  storeAddress: string
  staff: {
    name: string
    title: string
    avatar: string
    initial: string
  } | null
  /** 主按钮文案 */
  actionText: string
  /** 无绑定/无美容师时的引导文案 */
  hint: string
}

/** 渠道绑定 → 门店与美容师合并卡快照（profile 合并卡与首页美容师卡共用，保证口径一致） */
export function resolveMineStoreStaffView(
  binding: ChannelBinding | null | undefined,
): MineStoreStaffView {
  const store = binding?.store ?? null
  if (!store) {
    return {
      bound: false,
      storeName: '',
      storeAddress: '',
      staff: null,
      actionText: '去领取到店券',
      hint: '领取到店券并绑定门店，即可匹配专属美容师',
    }
  }
  const rawStaff = binding?.storeStaff ?? null
  const staff = rawStaff
    ? {
        name: rawStaff.name,
        title: rawStaff.title?.trim() ?? '',
        avatar: rawStaff.avatar?.trim() ?? '',
        initial: rawStaff.name.trim().slice(0, 1) || '美',
      }
    : null
  return {
    bound: true,
    storeName: store.name,
    storeAddress: store.address ?? '',
    staff,
    actionText: '查看门店与到店券',
    hint: staff ? '到店出示券码，专属美容师接待' : '绑定门店美容师后，到店有人接待',
  }
}
