import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 领券弹窗频控单测：storage key 跨天失效 + 读写降级路径
 * （券发放反馈 C2 验证项：mock 三张待领券的队列行为在组件层走 H5 自测，这里覆盖频控判定）
 */

const BASE_TIME = new Date(2026, 11, 10, 9, 30).getTime()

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

describe('claimDismissedStorageKey（跨天 key）', () => {
  it('key 格式 = claim_popup_dismissed_<yyyymmdd>（spec 契约）', async () => {
    const mod = await import('./coupon-claim')
    expect(mod.claimDismissedStorageKey()).toBe('claim_popup_dismissed_20261210')
  })

  it('跨天自然失效：次日 key 变化，旧 key 不再命中', async () => {
    const mod = await import('./coupon-claim')
    const uniMock = makeUniMock({ claim_popup_dismissed_20261210: true })
    vi.stubGlobal('uni', uniMock)

    expect(mod.isClaimPopupDismissedToday()).toBe(true)

    vi.setSystemTime(BASE_TIME + 24 * 60 * 60 * 1000) // 次日 2026-12-11
    expect(mod.claimDismissedStorageKey()).toBe('claim_popup_dismissed_20261211')
    expect(mod.isClaimPopupDismissedToday()).toBe(false)
  })

  it('月界跨天：11-30 → 12-01 key 正确进位', async () => {
    vi.setSystemTime(new Date(2026, 10, 30, 23, 59).getTime())
    const mod = await import('./coupon-claim')
    expect(mod.claimDismissedStorageKey()).toBe('claim_popup_dismissed_20261130')

    vi.setSystemTime(new Date(2026, 11, 1, 0, 0).getTime())
    expect(mod.claimDismissedStorageKey()).toBe('claim_popup_dismissed_20261201')
  })
})

describe('isClaimPopupDismissedToday（读降级）', () => {
  it('storage 值为 true → 已 dismiss', async () => {
    const mod = await import('./coupon-claim')
    vi.stubGlobal('uni', makeUniMock({ claim_popup_dismissed_20261210: true }))
    expect(mod.isClaimPopupDismissedToday()).toBe(true)
  })

  it('storage 值缺失/非 true → 未 dismiss', async () => {
    const mod = await import('./coupon-claim')
    vi.stubGlobal('uni', makeUniMock({ claim_popup_dismissed_20261210: 'yes' }))
    expect(mod.isClaimPopupDismissedToday()).toBe(false)
    vi.stubGlobal('uni', makeUniMock({}))
    expect(mod.isClaimPopupDismissedToday()).toBe(false)
  })

  it('storage 抛异常（隐私模式等）→ 按未 dismiss 处理不抛错', async () => {
    const mod = await import('./coupon-claim')
    vi.stubGlobal('uni', {
      getStorageSync: vi.fn(() => {
        throw new Error('storage blocked')
      }),
    })
    expect(mod.isClaimPopupDismissedToday()).toBe(false)
  })
})

describe('markClaimPopupDismissedToday（写降级）', () => {
  it('写入 key=true（「先不领」落频控）', async () => {
    const mod = await import('./coupon-claim')
    const uniMock = makeUniMock()
    vi.stubGlobal('uni', uniMock)

    mod.markClaimPopupDismissedToday()

    expect(uniMock.setStorageSync).toHaveBeenCalledWith('claim_popup_dismissed_20261210', true)
    expect(mod.isClaimPopupDismissedToday()).toBe(true)
  })

  it('storage 写失败静默不抛错', async () => {
    const mod = await import('./coupon-claim')
    vi.stubGlobal('uni', {
      setStorageSync: vi.fn(() => {
        throw new Error('storage blocked')
      }),
    })
    expect(() => mod.markClaimPopupDismissedToday()).not.toThrow()
  })
})
