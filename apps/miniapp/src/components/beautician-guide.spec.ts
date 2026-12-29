/**
 * 美容师引导卡纯逻辑单测（绑门店补全 B2 验收项）：
 * 三态判定 + 高亮频控 7 天边界（今天 dismiss → 高亮消失，第 8 天 → 恢复）
 * 与读写降级路径。卡渲染本身走 H5 走查（截图验收），此处覆盖判定逻辑。
 */
import type { ChannelLiveCode, ChannelStoreStaff } from '@/api/channel'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BEAUTICIAN_GUIDE_DISMISSED_KEY,
  dismissBeauticianGuide,
  isBeauticianGuideSuppressed,
  parseCompactDate,
  resolveBeauticianGuideState,
  toCompactDate,
} from './beautician-guide'

const BASE_TIME = new Date(2026, 11, 10, 9, 30).getTime()

const staff: ChannelStoreStaff = { id: 's1', name: '小芬', phone: null, avatar: null, title: null }
const activeLiveCode: ChannelLiveCode = {
  id: 'lc1',
  name: '门店活码',
  qrUrl: 'https://x/q.png',
  status: 'ACTIVE',
}

function makeUniMock(storage: Record<string, unknown> = {}) {
  return {
    getStorageSync: vi.fn((key: string) => storage[key]),
    setStorageSync: vi.fn((key: string, value: unknown) => {
      storage[key] = value
    }),
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: BASE_TIME })
  vi.stubGlobal('uni', makeUniMock())
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('resolveBeauticianGuideState（三态判定）', () => {
  it('有美容师 → staff（默认已加企微，活码状态不影响）', () => {
    expect(resolveBeauticianGuideState(staff, null)).toBe('staff')
    expect(resolveBeauticianGuideState(staff, activeLiveCode)).toBe('staff')
    expect(resolveBeauticianGuideState(staff, null, { staffWecomAdded: true })).toBe('staff')
  })

  it('有美容师但未加企微（如商品分享继承）→ staff_pending_wecom', () => {
    expect(resolveBeauticianGuideState(staff, null, { staffWecomAdded: false })).toBe(
      'staff_pending_wecom',
    )
    expect(
      resolveBeauticianGuideState(staff, activeLiveCode, {
        staffWecomAdded: false,
        staffDelivery: { mode: 'QR', qrUrl: 'https://x/emp.png', buttonText: '添加专属美容师' },
      }),
    ).toBe('staff_pending_wecom')
  })

  it('无美容师 + 活码 ACTIVE → add', () => {
    expect(resolveBeauticianGuideState(null, activeLiveCode)).toBe('add')
  })

  it('无美容师 + 活码非 ACTIVE → none（无活码维持现状不渲染）', () => {
    expect(resolveBeauticianGuideState(null, { ...activeLiveCode, status: 'DISABLED' })).toBe(
      'none',
    )
    expect(resolveBeauticianGuideState(null, { ...activeLiveCode, status: '' })).toBe('none')
  })

  it('都无 → none', () => {
    expect(resolveBeauticianGuideState(null, null)).toBe('none')
  })
})

describe('7 天频控（beautician_guide_dismissed，值=关闭日期 yyyymmdd）', () => {
  it('dismiss 写入 key=关闭日期', () => {
    const uniMock = makeUniMock()
    vi.stubGlobal('uni', uniMock)

    dismissBeauticianGuide()

    expect(uniMock.setStorageSync).toHaveBeenCalledWith(BEAUTICIAN_GUIDE_DISMISSED_KEY, '20261210')
  })

  it('今天 dismiss → 高亮消失（抑制）', () => {
    const uniMock = makeUniMock({ [BEAUTICIAN_GUIDE_DISMISSED_KEY]: '20261210' })
    vi.stubGlobal('uni', uniMock)
    expect(isBeauticianGuideSuppressed()).toBe(true)
  })

  it('第 7 天仍在抑制期内（关闭起 7 天内不再高亮）', () => {
    const uniMock = makeUniMock({ [BEAUTICIAN_GUIDE_DISMISSED_KEY]: '20261203' })
    vi.stubGlobal('uni', uniMock)
    // 2026-12-03 关闭 → 2026-12-10 恰为第 7 天
    vi.setSystemTime(new Date(2026, 11, 10, 0, 0).getTime())
    expect(isBeauticianGuideSuppressed()).toBe(true)
  })

  it('第 8 天自动恢复（8 天前 dismiss → 高亮恢复）', () => {
    const uniMock = makeUniMock({ [BEAUTICIAN_GUIDE_DISMISSED_KEY]: '20261202' })
    vi.stubGlobal('uni', uniMock)
    // 2026-12-02 关闭 → 2026-12-10 为第 8 天
    vi.setSystemTime(new Date(2026, 11, 10, 0, 0).getTime())
    expect(isBeauticianGuideSuppressed()).toBe(false)
  })

  it('跨月边界：11-28 关闭，12-05（第 7 天）抑制、12-06（第 8 天）恢复', () => {
    vi.setSystemTime(new Date(2026, 10, 28, 23, 0).getTime())
    const uniMock = makeUniMock()
    vi.stubGlobal('uni', uniMock)
    dismissBeauticianGuide()
    expect(uniMock.setStorageSync).toHaveBeenCalledWith(BEAUTICIAN_GUIDE_DISMISSED_KEY, '20261128')

    vi.setSystemTime(new Date(2026, 11, 5, 8, 0).getTime())
    expect(isBeauticianGuideSuppressed()).toBe(true)
    vi.setSystemTime(new Date(2026, 11, 6, 8, 0).getTime())
    expect(isBeauticianGuideSuppressed()).toBe(false)
  })

  it('dismiss 当天 23:59 → 次日 00:00 仍抑制（跨日按整日计）', () => {
    const uniMock = makeUniMock({ [BEAUTICIAN_GUIDE_DISMISSED_KEY]: '20261210' })
    vi.stubGlobal('uni', uniMock)
    vi.setSystemTime(new Date(2026, 11, 11, 0, 0).getTime())
    expect(isBeauticianGuideSuppressed()).toBe(true)
  })

  it('无记录 → 不抑制', () => {
    expect(isBeauticianGuideSuppressed()).toBe(false)
  })

  it('storage 值非法（非字符串 / 非日期格式 / 越界日期）→ 不抑制', () => {
    vi.stubGlobal('uni', makeUniMock({ [BEAUTICIAN_GUIDE_DISMISSED_KEY]: true }))
    expect(isBeauticianGuideSuppressed()).toBe(false)
    vi.stubGlobal('uni', makeUniMock({ [BEAUTICIAN_GUIDE_DISMISSED_KEY]: '2026-12-10' }))
    expect(isBeauticianGuideSuppressed()).toBe(false)
    vi.stubGlobal('uni', makeUniMock({ [BEAUTICIAN_GUIDE_DISMISSED_KEY]: '20269999' }))
    expect(isBeauticianGuideSuppressed()).toBe(false)
  })

  it('storage 读抛异常（隐私模式等）→ 不抑制不抛错', () => {
    vi.stubGlobal('uni', {
      getStorageSync: vi.fn(() => {
        throw new Error('storage blocked')
      }),
    })
    expect(() => isBeauticianGuideSuppressed()).not.toThrow()
    expect(isBeauticianGuideSuppressed()).toBe(false)
  })

  it('storage 写失败静默不抛错', () => {
    vi.stubGlobal('uni', {
      setStorageSync: vi.fn(() => {
        throw new Error('storage blocked')
      }),
    })
    expect(() => dismissBeauticianGuide()).not.toThrow()
  })
})

describe('yyyymmdd 编解码', () => {
  it('toCompactDate 本地时区零填充', () => {
    expect(toCompactDate(new Date(2026, 0, 5))).toBe('20260105')
    expect(toCompactDate(new Date(2026, 11, 31))).toBe('20261231')
  })

  it('parseCompactDate 合法值还原当零点；非法/越界返回 null', () => {
    expect(parseCompactDate('20261210')).toEqual(new Date(2026, 11, 10))
    expect(parseCompactDate('2026-12-10')).toBeNull()
    expect(parseCompactDate('20269999')).toBeNull()
    expect(parseCompactDate('')).toBeNull()
  })
})
