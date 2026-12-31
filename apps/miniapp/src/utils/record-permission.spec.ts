import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkPrivacyAuthorization,
  classifyRecordError,
  ensureRecordPermission,
  getRecordScopeState,
  hasRecordPermissionApi,
  requestRecordScopeAuthorization,
} from './record-permission'

/**
 * 录音权限预检单测：
 * 隐私保护指引（同意/拒绝/API 缺失）、scope.record（已授权/首次授权/拒绝）、
 * authorize 前确认弹窗、接口异常不抛出、onError 错误分类。
 */

function stubUni(partial: Record<string, unknown>) {
  vi.stubGlobal('uni', partial)
}

/** 可控的 uni.getSetting / uni.authorize mock */
function setupScopeApi(options: {
  record?: boolean | undefined
  authorizeSuccess?: boolean
  authorizeErrMsg?: string
}) {
  const getSetting = vi.fn(
    ({ success }: { success: (res: { authSetting: Record<string, unknown> }) => void }) => {
      success({
        authSetting: options.record === undefined ? {} : { 'scope.record': options.record },
      })
    },
  )
  const authorize = vi.fn(
    ({ success, fail }: { success: () => void; fail: (err: { errMsg: string }) => void }) => {
      if (options.authorizeSuccess) success()
      else fail({ errMsg: options.authorizeErrMsg ?? 'authorize:fail auth deny' })
    },
  )
  stubUni({ getSetting, authorize })
  return { getSetting, authorize }
}

/** 可控的 wx 隐私接口 mock */
function stubWxPrivacy(options: {
  needAuthorization?: boolean
  missingRequireApi?: boolean
  authorizeSuccess?: boolean
  authorizeErrMsg?: string
}) {
  const getPrivacySetting = vi.fn(
    ({ success }: { success: (res: { needAuthorization: boolean }) => void }) => {
      success({ needAuthorization: options.needAuthorization ?? false })
    },
  )
  const requirePrivacyAuthorize = options.missingRequireApi
    ? undefined
    : vi.fn(
        ({ success, fail }: { success: () => void; fail: (err: { errMsg: string }) => void }) => {
          if (options.authorizeSuccess) success()
          else fail({ errMsg: options.authorizeErrMsg ?? 'privacy permission is not authorized' })
        },
      )
  vi.stubGlobal('wx', { getPrivacySetting, requirePrivacyAuthorize })
  return { getPrivacySetting, requirePrivacyAuthorize }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('隐私保护指引预检', () => {
  it('needAuthorization=false → 直接通过，不调用 requirePrivacyAuthorize', async () => {
    const privacy = stubWxPrivacy({ needAuthorization: false })
    await expect(checkPrivacyAuthorization()).resolves.toEqual({ ok: true })
    expect(privacy.getPrivacySetting).toHaveBeenCalledTimes(1)
    expect(privacy.requirePrivacyAuthorize).not.toHaveBeenCalled()
  })

  it('needAuthorization=true 且用户同意 → 通过', async () => {
    const privacy = stubWxPrivacy({ needAuthorization: true, authorizeSuccess: true })
    await expect(checkPrivacyAuthorization()).resolves.toEqual({ ok: true })
    expect(privacy.requirePrivacyAuthorize).toHaveBeenCalledTimes(1)
  })

  it('needAuthorization=true 且用户拒绝 → ok:false 返回隐私拒绝 errMsg', async () => {
    stubWxPrivacy({
      needAuthorization: true,
      authorizeSuccess: false,
      authorizeErrMsg: 'privacy permission is not authorized',
    })
    const res = await checkPrivacyAuthorization()
    expect(res.ok).toBe(false)
    expect(res.errMsg).toContain('privacy permission is not authorized')
  })

  it('wx 隐私 API 缺失 → 跳过并放行', async () => {
    vi.stubGlobal('wx', undefined)
    stubUni({})
    await expect(checkPrivacyAuthorization()).resolves.toMatchObject({ ok: true, skipped: true })
  })

  it('getPrivacySetting 存在但 requirePrivacyAuthorize 缺失 → 跳过并放行', async () => {
    stubWxPrivacy({ needAuthorization: true, missingRequireApi: true })
    await expect(checkPrivacyAuthorization()).resolves.toMatchObject({ ok: true, skipped: true })
  })

  it('接口调用抛错也不向外抛出', async () => {
    vi.stubGlobal('wx', {
      getPrivacySetting: () => {
        throw new Error('boom')
      },
    })
    await expect(checkPrivacyAuthorization()).resolves.toMatchObject({ ok: true, skipped: true })
  })

  it('privacy-declined 时 ensureRecordPermission 直接返回隐私拒绝，不进入 scope 检查', async () => {
    stubWxPrivacy({ needAuthorization: true, authorizeSuccess: false })
    const scope = setupScopeApi({ record: undefined, authorizeSuccess: true })
    const res = await ensureRecordPermission()
    expect(res).toMatchObject({ ok: false, reason: 'privacy-declined' })
    expect(scope.getSetting).not.toHaveBeenCalled()
    expect(scope.authorize).not.toHaveBeenCalled()
  })
})

describe('scope.record 预检与授权', () => {
  it('已授权（authSetting.scope.record === true）→ 直接放行，不调用 authorize', async () => {
    vi.stubGlobal('wx', undefined)
    const scope = setupScopeApi({ record: true })
    const res = await ensureRecordPermission()
    expect(res).toMatchObject({ ok: true, reason: 'already-granted' })
    expect(scope.authorize).not.toHaveBeenCalled()
  })

  it('首次授权：getSetting 为空 → authorize 成功 → ok reason=authorized', async () => {
    vi.stubGlobal('wx', undefined)
    const scope = setupScopeApi({ record: undefined, authorizeSuccess: true })
    const res = await ensureRecordPermission()
    expect(res).toMatchObject({ ok: true, reason: 'authorized' })
    expect(scope.authorize).toHaveBeenCalledWith(expect.objectContaining({ scope: 'scope.record' }))
  })

  it('authorize 前确认弹窗返回 false → 取消授权，不调用 authorize', async () => {
    vi.stubGlobal('wx', undefined)
    const scope = setupScopeApi({ record: undefined, authorizeSuccess: true })
    const beforeAuthorize = vi.fn(async () => false)
    const res = await ensureRecordPermission({ beforeAuthorize })
    expect(res).toMatchObject({ ok: false, reason: 'cancelled' })
    expect(beforeAuthorize).toHaveBeenCalledTimes(1)
    expect(scope.authorize).not.toHaveBeenCalled()
  })

  it('authorize 拒绝（auth deny）→ record-denied 且 needOpenSetting=true', async () => {
    vi.stubGlobal('wx', undefined)
    setupScopeApi({
      record: undefined,
      authorizeSuccess: false,
      authorizeErrMsg: 'authorize:fail auth deny',
    })
    const res = await ensureRecordPermission()
    expect(res).toMatchObject({ ok: false, reason: 'record-denied', needOpenSetting: true })
  })

  it('authorize 失败且 errMsg 属隐私未授权 → 归为 privacy-declined，不引导设置页', async () => {
    vi.stubGlobal('wx', undefined)
    setupScopeApi({
      record: undefined,
      authorizeSuccess: false,
      authorizeErrMsg: 'authorize:fail privacy permission is not authorized',
    })
    const res = await requestRecordScopeAuthorization()
    expect(res.ok).toBe(false)
    expect(res.reason).toBe('privacy-declined')
    expect(res.needOpenSetting).toBeUndefined()
  })

  it('getSetting 返回显式 false → state=denied', async () => {
    vi.stubGlobal('wx', undefined)
    setupScopeApi({ record: false })
    await expect(getRecordScopeState()).resolves.toBe('denied')
  })

  it('权限 API 全部缺失 → hasRecordPermissionApi=false，ensure 返回 unsupported 放行', async () => {
    vi.stubGlobal('wx', undefined)
    stubUni({})
    expect(hasRecordPermissionApi()).toBe(false)
    await expect(ensureRecordPermission()).resolves.toMatchObject({
      ok: true,
      reason: 'unsupported',
    })
  })

  it('uni.authorize 抛错不向外抛出，返回 record-denied', async () => {
    vi.stubGlobal('wx', undefined)
    stubUni({
      getSetting: ({
        success,
      }: {
        success: (res: { authSetting: Record<string, unknown> }) => void
      }) => success({ authSetting: {} }),
      authorize: () => {
        throw new Error('authorize boom')
      },
    })
    await expect(ensureRecordPermission()).resolves.toMatchObject({
      ok: false,
      reason: 'record-denied',
      needOpenSetting: true,
    })
  })
})

describe('录音错误分类', () => {
  it('errno 112 / privacy agreement 类 → privacy-not-declared', () => {
    expect(
      classifyRecordError(
        'operateRecorder:fail api scope is not declared in the privacy agreement',
        112,
      ),
    ).toBe('privacy-not-declared')
    expect(
      classifyRecordError(
        'operateRecorder:fail api scope is not declared in the privacy agreement',
      ),
    ).toBe('privacy-not-declared')
    expect(classifyRecordError('anything', 112)).toBe('privacy-not-declared')
  })

  it('privacy permission is not authorized → privacy-not-authorized（不误判为 scope 拒绝）', () => {
    expect(classifyRecordError('privacy permission is not authorized')).toBe(
      'privacy-not-authorized',
    )
  })

  it('auth deny / authorize fail → scope-denied', () => {
    expect(classifyRecordError('start:fail auth deny')).toBe('scope-denied')
    expect(classifyRecordError('authorize:fail auth denied')).toBe('scope-denied')
    expect(classifyRecordError('operateRecorder:fail system permission denied')).toBe(
      'scope-denied',
    )
  })

  it('其他错误 → other', () => {
    expect(classifyRecordError('operateRecorder:fail system error')).toBe('other')
    expect(classifyRecordError('')).toBe('other')
    expect(classifyRecordError(undefined)).toBe('other')
  })
})
