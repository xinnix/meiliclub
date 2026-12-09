import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 视频号直播卡逻辑单测：三态判定 + 全部降级路径
 * mock 全局 wx/uni（#ifdef MP-WEIXIN 在 vitest 下为普通注释，代码原样执行）
 */

const BASE_TIME = 1_700_000_000_000
const FINDER = 'sph_test_finder'

/** getChannelsLiveInfo 返回：直播中 */
const LIVE_ONLINE: Record<string, unknown> = {
  feedId: 'feed1',
  nonceId: 'nonce1',
  description: '主题',
  status: 2,
  headUrl: 'https://cdn.example.com/avatar.png',
  nickname: '美丽俱乐部',
  otherInfos: [],
  errMsg: 'getChannelsLiveInfo:ok',
}
/** getChannelsLiveNoticeInfo 返回：可预约预告 */
const NOTICE_OK: Record<string, unknown> = {
  noticeId: 'notice1',
  status: 0,
  startTime: '1700007200000',
  headUrl: 'https://cdn.example.com/cover.png',
  nickname: '美丽俱乐部',
  reservable: true,
  otherInfos: [],
  errMsg: 'getChannelsLiveNoticeInfo:ok',
}

type WxOverrides = Record<string, ReturnType<typeof vi.fn> | undefined>

/** 组装 wx mock：默认双接口成功；fail/缺失按 overrides 覆盖 */
function makeWxMock(overrides: WxOverrides = {}) {
  const wx = {
    getChannelsLiveInfo: vi.fn(({ success }: { success: (res: unknown) => void }) => {
      success({ ...LIVE_ONLINE })
    }),
    getChannelsLiveNoticeInfo: vi.fn(({ success }: { success: (res: unknown) => void }) => {
      success({ ...NOTICE_OK })
    }),
    openChannelsLive: vi.fn(),
    reserveChannelsLive: vi.fn(),
  }
  for (const [key, fn] of Object.entries(overrides)) {
    if (fn === undefined) delete (wx as WxOverrides)[key]
    else (wx as WxOverrides)[key] = fn
  }
  return wx as unknown as WechatMiniprogram.Wx & Record<string, ReturnType<typeof vi.fn>>
}

function failFn(errMsg: string) {
  return vi.fn(({ fail }: { fail: (err: { errMsg: string }) => void }) => {
    fail({ errMsg })
  })
}

/** 注入 finderUserName 配置并动态加载被测模块（vi.resetModules 隔离模块级缓存） */
async function loadMod(finder = FINDER) {
  vi.doMock('@/config/channels', () => ({ CHANNELS_FINDER_USER_NAME: finder }))
  return await import('./useChannelsLive')
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ now: BASE_TIME })
  vi.stubGlobal('uni', { showToast: vi.fn() })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('getChannelsLiveSnapshot（三态数据源）', () => {
  it('finderUserName 未配置（空串）→ 返回 null 且零 wx 调用', async () => {
    const wx = makeWxMock()
    vi.stubGlobal('wx', wx)
    const mod = await loadMod('')

    const snapshot = await mod.getChannelsLiveSnapshot()

    expect(snapshot).toBeNull()
    expect(wx.getChannelsLiveInfo).not.toHaveBeenCalled()
    expect(wx.getChannelsLiveNoticeInfo).not.toHaveBeenCalled()
  })

  it('wx 不存在（H5/非微信端）→ live/notice 均 null', async () => {
    const mod = await loadMod()

    const snapshot = await mod.getChannelsLiveSnapshot()

    expect(snapshot).toEqual({ live: null, notice: null })
  })

  it('wx.getChannelsLiveInfo 不存在（低版本基础库）→ live null', async () => {
    vi.stubGlobal('wx', makeWxMock({ getChannelsLiveInfo: undefined }))
    const mod = await loadMod()

    const snapshot = await mod.getChannelsLiveSnapshot()

    expect(snapshot).toEqual({
      live: null,
      notice: expect.objectContaining({ noticeId: 'notice1' }),
    })
  })

  it('wx.getChannelsLiveNoticeInfo 不存在 → notice null', async () => {
    vi.stubGlobal('wx', makeWxMock({ getChannelsLiveNoticeInfo: undefined }))
    const mod = await loadMod()

    const snapshot = await mod.getChannelsLiveSnapshot()

    expect(snapshot).toEqual({ live: expect.objectContaining({ status: 2 }), notice: null })
  })

  it('getChannelsLiveInfo fail（100008 主体不一致）→ live null', async () => {
    vi.stubGlobal(
      'wx',
      makeWxMock({ getChannelsLiveInfo: failFn('getChannelsLiveInfo:fail 100008 视频号需要认证') }),
    )
    const mod = await loadMod()

    const snapshot = await mod.getChannelsLiveSnapshot()

    expect(snapshot?.live).toBeNull()
  })

  it('getChannelsLiveNoticeInfo fail → notice null', async () => {
    vi.stubGlobal(
      'wx',
      makeWxMock({ getChannelsLiveNoticeInfo: failFn('getChannelsLiveNoticeInfo:fail') }),
    )
    const mod = await loadMod()

    const snapshot = await mod.getChannelsLiveSnapshot()

    expect(snapshot?.notice).toBeNull()
  })

  it('双接口成功 → 返回快照且参数带配置的 finderUserName', async () => {
    const wx = makeWxMock()
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    const snapshot = await mod.getChannelsLiveSnapshot()

    expect(snapshot?.live?.status).toBe(2)
    expect(wx.getChannelsLiveInfo).toHaveBeenCalledWith(
      expect.objectContaining({ finderUserName: FINDER }),
    )
    expect(wx.getChannelsLiveNoticeInfo).toHaveBeenCalledWith(
      expect.objectContaining({ finderUserName: FINDER }),
    )
  })
})

describe('会话内存缓存（接口调用频率规范）', () => {
  it('tTL 内重复调用不重新拉取（失败结果同样入缓存）', async () => {
    const wx = makeWxMock({ getChannelsLiveInfo: failFn('getChannelsLiveInfo:fail 100008') })
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    await mod.getChannelsLiveSnapshot()
    await mod.getChannelsLiveSnapshot()
    await mod.getChannelsLiveSnapshot()

    expect(wx.getChannelsLiveInfo).toHaveBeenCalledTimes(1)
    expect(wx.getChannelsLiveNoticeInfo).toHaveBeenCalledTimes(1)
  })

  it('超过约 5 分钟 TTL 后重新拉取', async () => {
    const wx = makeWxMock()
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    await mod.getChannelsLiveSnapshot()
    vi.setSystemTime(BASE_TIME + 5 * 60 * 1000 + 1)
    await mod.getChannelsLiveSnapshot()

    expect(wx.getChannelsLiveInfo).toHaveBeenCalledTimes(2)
  })
})

describe('pickChannelsLiveCardView（三态判定）', () => {
  const live = (status: number) => ({ ...LIVE_ONLINE, status }) as any

  const notice = (patch: Record<string, unknown> = {}) => ({ ...NOTICE_OK, ...patch }) as any

  it('直播中（status=2）→ kind=live', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(live(2), notice())).toEqual({
      kind: 'live',
      headUrl: LIVE_ONLINE.headUrl,
      nickname: LIVE_ONLINE.nickname,
    })
  })

  it('直播已结束（status=3）+ 可用预告 → kind=notice', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(live(3), notice())).toMatchObject({
      kind: 'notice',
      noticeId: 'notice1',
    })
  })

  it('直播准备中（status=4）+ 可用预告 → kind=notice（未在直播）', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(live(4), notice())?.kind).toBe('notice')
  })

  it('直播中优先于预告（status=2 时不走预告分支）', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(live(2), notice())?.kind).toBe('live')
  })

  it('任一接口 fail/null → 不渲染', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(null, notice())).toBeNull()
    expect(mod.pickChannelsLiveCardView(live(2), null)).toBeNull()
    expect(mod.pickChannelsLiveCardView(null, null)).toBeNull()
  })

  it('预告不可预约（reservable=false）→ 不渲染', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(live(3), notice({ reservable: false }))).toBeNull()
  })

  it('预告已取消（status=1）/已用（status=2）→ 不渲染', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(live(3), notice({ status: 1 }))).toBeNull()
    expect(mod.pickChannelsLiveCardView(live(3), notice({ status: 2 }))).toBeNull()
  })

  it('预告缺 noticeId → 不渲染（预约无参数）', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(live(3), notice({ noticeId: '' }))).toBeNull()
  })

  it('未开过直播（status=1，直播状态不存在）+ 可用预告 → kind=notice', async () => {
    const mod = await loadMod()
    expect(mod.pickChannelsLiveCardView(live(1), notice())?.kind).toBe('notice')
  })
})

describe('点击动作（openChannelsLive / reserveChannelsLive）', () => {
  it('进入直播间：wx.openChannelsLive 带传入的 finderUserName', async () => {
    const wx = makeWxMock()
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    mod.openChannelsLive(FINDER)

    expect(wx.openChannelsLive).toHaveBeenCalledWith(
      expect.objectContaining({ finderUserName: FINDER }),
    )
  })

  it('finderUserName 为空（未配置）→ 不调用 wx.openChannelsLive', async () => {
    const wx = makeWxMock()
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    mod.openChannelsLive('')

    expect(wx.openChannelsLive).not.toHaveBeenCalled()
  })

  it('低版本库无 openChannelsLive → 静默不抛错', async () => {
    vi.stubGlobal('wx', makeWxMock({ openChannelsLive: undefined }))
    const mod = await loadMod()

    expect(() => mod.openChannelsLive(FINDER)).not.toThrow()
  })

  it('预约：wx.reserveChannelsLive 只带 noticeId', async () => {
    const wx = makeWxMock()
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    mod.reserveChannelsLive('notice1')

    expect(wx.reserveChannelsLive).toHaveBeenCalledWith(
      expect.objectContaining({ noticeId: 'notice1' }),
    )
  })

  it('预约成功（state=6）→ 轻提示预约成功', async () => {
    const wx = makeWxMock({
      reserveChannelsLive: vi.fn(({ success }: { success: (res: unknown) => void }) => {
        success({ errMsg: 'reserveChannelsLive:ok', state: 6 })
      }),
    })
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    mod.reserveChannelsLive('notice1')

    expect(uni.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('预约成功') }),
    )
  })

  it('取消预约（state=7）→ 轻提示已取消', async () => {
    const wx = makeWxMock({
      reserveChannelsLive: vi.fn(({ success }: { success: (res: unknown) => void }) => {
        success({ errMsg: 'reserveChannelsLive:ok', state: 7 })
      }),
    })
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    mod.reserveChannelsLive('notice1')

    expect(uni.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('取消') }),
    )
  })

  it('直播中允许前往（state=2）与未完成预约（state=1/3/4/5/8/9/10）→ 不提示', async () => {
    for (const state of [1, 2, 3, 4, 5, 8, 9, 10]) {
      const wx = makeWxMock({
        reserveChannelsLive: vi.fn(({ success }: { success: (res: unknown) => void }) => {
          success({ errMsg: 'reserveChannelsLive:ok', state })
        }),
      })
      vi.stubGlobal('wx', wx)
      const mod = await loadMod()

      mod.reserveChannelsLive('notice1')
    }

    expect(uni.showToast).not.toHaveBeenCalled()
  })

  it('预约接口 fail → 静默不提示', async () => {
    const wx = makeWxMock({ reserveChannelsLive: failFn('reserveChannelsLive:fail') })
    vi.stubGlobal('wx', wx)
    const mod = await loadMod()

    expect(() => mod.reserveChannelsLive('notice1')).not.toThrow()
    expect(uni.showToast).not.toHaveBeenCalled()
  })
})

describe('formatNoticeStartTime', () => {
  it('毫秒时间戳字符串 → M/D HH:mm', async () => {
    const mod = await loadMod()
    // 固定本地时区构造：2026-01-05 09:07
    const ms = new Date(2026, 0, 5, 9, 7).getTime()
    expect(mod.formatNoticeStartTime(String(ms))).toBe('1/5 09:07')
  })

  it('非法/空/负值 → 空串（模板隐藏时间行）', async () => {
    const mod = await loadMod()
    expect(mod.formatNoticeStartTime('')).toBe('')
    expect(mod.formatNoticeStartTime('abc')).toBe('')
    expect(mod.formatNoticeStartTime('-1')).toBe('')
    expect(mod.formatNoticeStartTime('0')).toBe('')
  })
})
