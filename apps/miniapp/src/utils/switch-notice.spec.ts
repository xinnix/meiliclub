import type { ChannelSwitchNotice } from '@/api/channel'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildSwitchNoticeText,
  isSwitchNoticeAckedLocally,
  markSwitchNoticeAckedLocally,
  pickVisibleSwitchNotice,
  switchNoticeAckStorageKey,
} from './switch-notice'

const NOTICE: ChannelSwitchNotice = {
  bindingId: 'b-new',
  storeId: 's2',
  storeName: '滨江二店',
  storeStaffId: 'st2',
  staffName: '李美容师',
  consumedRebinds: 1,
  remainingRebinds: 1,
  switchedAt: '2027-01-15T08:00:00.000Z',
}

describe('switch-notice 跨店切换待提示', () => {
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

  it('无提示 → null；有未关闭提示 → 返回该提示', () => {
    expect(pickVisibleSwitchNotice(null)).toBeNull()
    expect(pickVisibleSwitchNotice(undefined)).toBeNull()
    expect(pickVisibleSwitchNotice(NOTICE)).toEqual(NOTICE)
  })

  it('本地关闭后同一 bindingId 不再提示，其他 bindingId 不受影响', () => {
    markSwitchNoticeAckedLocally(NOTICE.bindingId)

    expect(isSwitchNoticeAckedLocally('b-new')).toBe(true)
    expect(switchNoticeAckStorageKey('b-new')).toBe('store_switch_notice_acked_b-new')
    expect(pickVisibleSwitchNotice(NOTICE)).toBeNull()
    expect(pickVisibleSwitchNotice({ ...NOTICE, bindingId: 'b-next' })).toMatchObject({
      bindingId: 'b-next',
    })
  })

  it('storage 读取异常降级为未关闭（不误吞提示）', () => {
    vi.stubGlobal('uni', {
      getStorageSync: vi.fn(() => {
        throw new Error('storage unavailable')
      }),
      setStorageSync: vi.fn(),
    })

    expect(isSwitchNoticeAckedLocally('b-new')).toBe(false)
    expect(pickVisibleSwitchNotice(NOTICE)).toEqual(NOTICE)
  })

  it('文案包含新门店、新美容师、消耗 1 次与 12 个月剩余次数', () => {
    expect(buildSwitchNoticeText(NOTICE)).toBe(
      '门店已切换为【滨江二店】，美容师【李美容师】；本次切换消耗 1 次换绑机会（12 个月内限 2 次，剩余 1 次）',
    )
    expect(buildSwitchNoticeText({ ...NOTICE, remainingRebinds: 0 })).toContain('剩余 0 次')
  })
})
