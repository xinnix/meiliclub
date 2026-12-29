import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isWelcomeGiftPopupDismissedToday,
  markWelcomeGiftPopupDismissedToday,
  welcomeGiftDismissedStorageKey,
} from './welcome-gift-popup'

describe('welcome-gift-popup 频控', () => {
  const store = new Map<string, unknown>()

  beforeEach(() => {
    store.clear()
    vi.stubGlobal('uni', {
      getStorageSync: vi.fn((k: string) => store.get(k)),
      setStorageSync: vi.fn((k: string, v: unknown) => {
        store.set(k, v)
      }),
    })
  })

  it('未关闭时返回 false，标记关闭后同天返回 true', () => {
    expect(isWelcomeGiftPopupDismissedToday('pack-1')).toBe(false)
    markWelcomeGiftPopupDismissedToday('pack-1')
    expect(isWelcomeGiftPopupDismissedToday('pack-1')).toBe(true)
    expect(welcomeGiftDismissedStorageKey('pack-1')).toMatch(
      /^welcome_gift_popup_dismissed_pack-1_\d{8}$/,
    )
  })
})
