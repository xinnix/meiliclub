import type { ChannelBinding } from '@/api/channel'
import { describe, expect, it } from 'vitest'
import { resolveMineStoreStaffView, resolveSkinPanel } from './mine-page'

function makeBinding(overrides: Partial<ChannelBinding> = {}): ChannelBinding {
  return {
    id: 'b1',
    storeId: 'st1',
    storeStaffId: 'sf1',
    dealerExternalId: null,
    source: 'CLAIM',
    status: 'ACTIVE',
    createdAt: '2026-12-01T00:00:00.000Z',
    store: {
      id: 'st1',
      name: '罗丽芬厦门旗舰店',
      address: '厦门市思明区',
      phone: '0592-1234567',
      latitude: 24.48,
      longitude: 118.08,
      liveCode: null,
    },
    storeStaff: {
      id: 'sf1',
      name: '林小芬',
      phone: null,
      avatar: ' https://x/avatar.png ',
      title: '资深美容师',
    },
    ...overrides,
  }
}

describe('resolveSkinPanel（肌肤合并卡摘要）', () => {
  it('无报告 → 引导测肤文案', () => {
    expect(resolveSkinPanel(null)).toEqual({
      hasReport: false,
      skinType: '',
      concern: '',
      summary: '',
      hint: '完成 AI 测肤，生成专属肌肤报告',
    })
    expect(resolveSkinPanel(undefined)).toEqual({
      hasReport: false,
      skinType: '',
      concern: '',
      summary: '',
      hint: '完成 AI 测肤，生成专属肌肤报告',
    })
  })

  it('肤质为空串 → 视为无报告', () => {
    expect(resolveSkinPanel({ skinType: '  ', concerns: ['干燥'] }).hasReport).toBe(false)
  })

  it('有报告 → 肤质 + 首个主要关注', () => {
    expect(resolveSkinPanel({ skinType: '混合肌', concerns: ['干燥', '泛红'] })).toEqual({
      hasReport: true,
      skinType: '混合肌',
      concern: '干燥',
      summary: '混合肌 · 干燥',
      hint: '混合肌 · 干燥',
    })
  })

  it('有报告无关注项 → 只展示肤质', () => {
    expect(resolveSkinPanel({ skinType: '油性肌', concerns: [] })).toMatchObject({
      hasReport: true,
      skinType: '油性肌',
      concern: '',
      summary: '油性肌',
    })
    expect(resolveSkinPanel({ skinType: '油性肌', concerns: null as any }).summary).toBe('油性肌')
  })
})

describe('resolveMineStoreStaffView（门店与美容师合并卡）', () => {
  it('未绑定 → 引导领券绑店', () => {
    const view = resolveMineStoreStaffView(null)
    expect(view.bound).toBe(false)
    expect(view.staff).toBeNull()
    expect(view.actionText).toBe('领券绑店')
    expect(view.hint).toContain('专属美容师')
  })

  it('有绑定门店无美容师 → 展示门店 + 添加美容师引导', () => {
    const view = resolveMineStoreStaffView(makeBinding({ storeStaff: null }))
    expect(view).toMatchObject({
      bound: true,
      storeName: '罗丽芬厦门旗舰店',
      storeAddress: '厦门市思明区',
      staff: null,
      actionText: '门店与券',
    })
    expect(view.hint).toContain('绑定门店美容师')
  })

  it('有门店 + 美容师 → 展示美容师（头像 trim / 首字兜底 / 职务缺省空串）', () => {
    const view = resolveMineStoreStaffView(makeBinding())
    expect(view.staff).toEqual({
      name: '林小芬',
      title: '资深美容师',
      avatar: 'https://x/avatar.png',
      initial: '林',
    })
  })

  it('美容师无头像无职务 → avatar/title 空串，initial 兜底字', () => {
    const view = resolveMineStoreStaffView(
      makeBinding({
        storeStaff: { id: 'sf2', name: '   ', phone: null, avatar: null, title: null },
      }),
    )
    expect(view.staff).toEqual({ name: '   ', title: '', avatar: '', initial: '美' })
  })

  it('store 为 null（未绑定门店）→ 回落未绑定态', () => {
    expect(resolveMineStoreStaffView(makeBinding({ store: null })).bound).toBe(false)
  })
})
