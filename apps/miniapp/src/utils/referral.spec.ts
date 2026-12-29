import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureShareRefFromLaunch,
  clearLastShareRef,
  clearReferralLocal,
  getLastShareRef,
  LAST_SHARE_REF_AT_KEY,
  LAST_SHARE_REF_KEY,
  MY_CODE_KEY,
  PENDING_KEY,
  resolveShareSourceByPath,
  savePendingRef,
  SOURCE_KEY,
  tryBindPending,
} from './referral'

const { bindMock, getOverviewMock } = vi.hoisted(() => ({
  bindMock: vi.fn(),
  getOverviewMock: vi.fn(),
}))

vi.mock('@/api/referral', () => ({
  referralApi: {
    bind: (...args: unknown[]) => bindMock(...args),
    getOverview: (...args: unknown[]) => getOverviewMock(...args),
  },
}))

function createStorageMock(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial }
  return {
    store,
    uni: {
      getStorageSync: vi.fn((key: string) => store[key]),
      setStorageSync: vi.fn((key: string, value: unknown) => {
        store[key] = value
      }),
      removeStorageSync: vi.fn((key: string) => {
        delete store[key]
      }),
    },
  }
}

beforeEach(() => {
  bindMock.mockReset()
  getOverviewMock.mockReset()
  getOverviewMock.mockResolvedValue({ data: { referralCode: 'MYCODE88' } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('referral 工具（全链路捕获 / 防漏绑 / lastShareRef 兜底）', () => {
  it('savePendingRef 归一化大写并同时落 pending 与 lastShareRef', () => {
    const mock = createStorageMock()
    vi.stubGlobal('uni', mock.uni)

    savePendingRef(' abcd2345 ', 'SHARE_PRODUCT')

    expect(mock.store[PENDING_KEY]).toBe('ABCD2345')
    expect(mock.store[SOURCE_KEY]).toBe('SHARE_PRODUCT')
    expect(mock.store[LAST_SHARE_REF_KEY]).toBe('ABCD2345')
    expect(typeof mock.store[LAST_SHARE_REF_AT_KEY]).toBe('number')
    expect(getLastShareRef()).toBe('ABCD2345')
  })

  it('未登录时 tryBindPending 直接跳过不发请求', async () => {
    const mock = createStorageMock({
      [PENDING_KEY]: 'REF12345',
      [SOURCE_KEY]: 'SHARE_PRODUCT',
    })
    vi.stubGlobal('uni', mock.uni)

    await tryBindPending()

    expect(bindMock).not.toHaveBeenCalled()
    expect(mock.store[PENDING_KEY]).toBe('REF12345')
  })

  it('已登录时 tryBindPending 并发去重，成功后清 pending 但保留 lastShareRef 供下单兜底', async () => {
    const mock = createStorageMock({
      token: 'jwt-token',
      [PENDING_KEY]: 'REF12345',
      [SOURCE_KEY]: 'SHARE_PRODUCT',
      [LAST_SHARE_REF_KEY]: 'REF12345',
      [LAST_SHARE_REF_AT_KEY]: Date.now(),
    })
    vi.stubGlobal('uni', mock.uni)

    let resolveBind!: () => void
    bindMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveBind = resolve
        }),
    )

    const p1 = tryBindPending()
    const p2 = tryBindPending()
    expect(bindMock).toHaveBeenCalledTimes(1)

    resolveBind()
    await Promise.all([p1, p2])

    expect(bindMock).toHaveBeenCalledWith({ code: 'REF12345', source: 'SHARE_PRODUCT' })
    expect(mock.store[PENDING_KEY]).toBeUndefined()
    expect(getLastShareRef()).toBe('REF12345')

    // 下单成功后清理 lastShareRef
    clearLastShareRef()
    expect(getLastShareRef()).toBe('')
  })

  it('lastShareRef 超过 7 天过期后自动清理并返回空', () => {
    const now = Date.now()
    const mock = createStorageMock({
      [LAST_SHARE_REF_KEY]: 'OLDREF99',
      [LAST_SHARE_REF_AT_KEY]: now - 8 * 24 * 60 * 60 * 1000,
    })
    vi.stubGlobal('uni', mock.uni)

    expect(getLastShareRef(now)).toBe('')
    expect(mock.store[LAST_SHARE_REF_KEY]).toBeUndefined()
  })

  it('captureShareRefFromLaunch 覆盖商品/商城/测肤三路径，屏蔽 scene 1154，已登录态立即触发 bind', async () => {
    const mock = createStorageMock({ token: 'jwt-token' })
    vi.stubGlobal('uni', mock.uni)
    bindMock.mockResolvedValue({ data: { bound: true } })

    // scene 1154 朋友圈单页忽略
    captureShareRefFromLaunch({
      path: 'pages/product/detail',
      query: { slug: 'a', ref: 'SKIP1154' },
      scene: 1154,
    })
    expect(mock.store[PENDING_KEY]).toBeUndefined()
    expect(bindMock).not.toHaveBeenCalled()

    // 商品页热启动（已登录）→ 立即落库并静默提交 bind
    captureShareRefFromLaunch({
      path: 'pages/product/detail',
      query: { slug: 'a', ref: 'PROD8888' },
      scene: 1007,
    })
    await Promise.resolve()
    expect(bindMock).toHaveBeenCalledWith({ code: 'PROD8888', source: 'SHARE_PRODUCT' })

    expect(resolveShareSourceByPath('pages/mall/index')).toBe('SHARE_MALL')
    expect(resolveShareSourceByPath('pages/skin/report')).toBe('SHARE_SKIN')
    expect(resolveShareSourceByPath('pages/product/detail')).toBe('SHARE_PRODUCT')
  })

  it('clearReferralLocal 同时清理推荐码缓存与 lastShareRef（防登出串号）', () => {
    const mock = createStorageMock({
      [MY_CODE_KEY]: 'MY888888',
      [LAST_SHARE_REF_KEY]: 'REF12345',
      [LAST_SHARE_REF_AT_KEY]: Date.now(),
    })
    vi.stubGlobal('uni', mock.uni)

    clearReferralLocal()

    expect(mock.store[MY_CODE_KEY]).toBeUndefined()
    expect(mock.store[LAST_SHARE_REF_KEY]).toBeUndefined()
  })
})
