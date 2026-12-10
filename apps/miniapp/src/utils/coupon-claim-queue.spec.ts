import type { PendingGrant, PointsNotice } from '@/api/coupon'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
/**
 * 二期 D2 队列合并单测：券+积分混排顺序、积分「知道了」出队（不落频控）、
 * 订阅授权封装降级路径（拒绝/失败/H5 无 API 均静默继续）。
 * 频控 storage key 跨天等 v1 8 例在 coupon-claim.spec.ts，不在此重复。
 */
import { ackPointsNotice, mergeClaimQueue, requestSubscribeOnce } from './coupon-claim'

function makeGrant(grantId: string): PendingGrant {
  return {
    grantId,
    kind: 'STORE_VISIT',
    templateName: `券${grantId}`,
    productName: '商品',
    displayPriceFen: 5000,
    coverImage: null,
    expireAt: '2026-12-31T00:00:00.000Z',
  }
}

function makeNotice(noticeId: string): PointsNotice {
  return { noticeId, delta: 200, reason: '活动奖励', createdAt: '2026-12-10T08:00:00.000Z' }
}

beforeEach(() => {
  vi.stubGlobal('uni', {
    requestSubscribeMessage: vi.fn(),
    getStorageSync: vi.fn(() => undefined),
    setStorageSync: vi.fn(),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('mergeClaimQueue（混排）', () => {
  it('cOUPON 在前 POINTS 在后，各源保持后端下发顺序（createdAt 倒序原样保留）', () => {
    // 后端契约：两源各自按 createdAt 倒序下发（最新在前）
    const grants = [makeGrant('g-new'), makeGrant('g-old')]
    const notices = [makeNotice('n-new'), makeNotice('n-old')]

    const queue = mergeClaimQueue(grants, notices)

    expect(queue.map((i) => i.type)).toEqual(['COUPON', 'COUPON', 'POINTS', 'POINTS'])
    expect(queue[0]).toEqual({ type: 'COUPON', grant: grants[0] })
    expect(queue[2]).toEqual({ type: 'POINTS', notice: notices[0] })
  })

  it('单源为空：只含另一源', () => {
    expect(mergeClaimQueue([makeGrant('g1')], [])).toEqual([
      { type: 'COUPON', grant: makeGrant('g1') },
    ])
    expect(mergeClaimQueue([], [makeNotice('n1')])).toEqual([
      { type: 'POINTS', notice: makeNotice('n1') },
    ])
  })

  it('两源均空：空队列', () => {
    expect(mergeClaimQueue([], [])).toEqual([])
  })
})

describe('ackPointsNotice（积分「知道了」出队）', () => {
  it('积分确认出队，COUPON 项保留原序（确认不影响券队列）', () => {
    const queue = mergeClaimQueue(
      [makeGrant('g1'), makeGrant('g2')],
      [makeNotice('n1'), makeNotice('n2')],
    )

    const next = ackPointsNotice(queue, 'n1')

    expect(next.map((i) => i.type)).toEqual(['COUPON', 'COUPON', 'POINTS'])
    expect(next.some((i) => i.type === 'COUPON' && i.grant.grantId === 'g1')).toBe(true)
    expect(next.some((i) => i.type === 'COUPON' && i.grant.grantId === 'g2')).toBe(true)
    expect(next.filter((i) => i.type === 'POINTS').map((i) => i.notice.noticeId)).toEqual(['n2'])
  })

  it('确认不落频控：出队是纯数组操作，不写任何 storage', () => {
    const setSpy = vi.mocked(uni.setStorageSync)
    const queue = mergeClaimQueue([makeGrant('g1')], [makeNotice('n1')])

    ackPointsNotice(queue, 'n1')

    expect(setSpy).not.toHaveBeenCalled()
  })

  it('noticeId 不在队列：原队列返回（幂等兜底）', () => {
    const queue = mergeClaimQueue([makeGrant('g1')], [makeNotice('n1')])
    expect(ackPointsNotice(queue, 'n-miss')).toBe(queue)
  })

  it('积分是队尾最后一项：确认后队列清空（弹窗关闭）', () => {
    const queue = mergeClaimQueue([], [makeNotice('n1')])
    expect(ackPointsNotice(queue, 'n1')).toEqual([])
  })
})

describe('requestSubscribeOnce（订阅授权封装）', () => {
  it('正常端：调 uni.requestSubscribeMessage 一次且 tmplIds 单元素，success 后 resolve', async () => {
    const subSpy = vi.fn((opt: { tmplIds: string[]; success: () => void }) => opt.success())
    vi.stubGlobal('uni', { requestSubscribeMessage: subSpy })

    await expect(requestSubscribeOnce('TMPL_1')).resolves.toBeUndefined()
    expect(subSpy).toHaveBeenCalledTimes(1)
    expect(subSpy.mock.calls[0][0].tmplIds).toEqual(['TMPL_1'])
  })

  it('用户拒绝/调起失败（fail 回调）→ 静默 resolve 不抛错', async () => {
    const subSpy = vi.fn((opt: { fail: () => void }) => opt.fail())
    vi.stubGlobal('uni', { requestSubscribeMessage: subSpy })

    await expect(requestSubscribeOnce('TMPL_1')).resolves.toBeUndefined()
  })

  it('h5 等无此 API（requestSubscribeMessage 非函数）→ 静默跳过', async () => {
    vi.stubGlobal('uni', {})

    await expect(requestSubscribeOnce('TMPL_1')).resolves.toBeUndefined()
  })

  it('同步抛错（模板非法等端上异常）→ 静默 resolve 不阻塞领取', async () => {
    vi.stubGlobal('uni', {
      requestSubscribeMessage: vi.fn(() => {
        throw new Error('invalid tmplId')
      }),
    })

    await expect(requestSubscribeOnce('TMPL_BAD')).resolves.toBeUndefined()
  })
})
