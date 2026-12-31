/**
 * 小芬语音录音权限预检（仅微信小程序真机路径；H5 / simulated 由调用方直接放行）：
 * - 隐私保护指引：wx.getPrivacySetting 返回 needAuthorization 时调用 wx.requirePrivacyAuthorize；
 *   用户拒绝返回 privacy-declined，接口缺失则跳过；
 * - scope.record：uni.getSetting 已授权（true）直接放行，否则 uni.authorize 首次弹授权窗；
 * - authorize 失败（用户此前已拒绝，不会再弹窗）返回 record-denied 并标记 needOpenSetting；
 * - 所有接口缺失 / 异常均不向调用方抛出，统一返回结构化结果。
 */

export type RecordErrorKind =
  | 'privacy-not-declared'
  | 'privacy-not-authorized'
  | 'scope-denied'
  | 'other'

export type RecordPermissionReason =
  | 'already-granted'
  | 'authorized'
  | 'privacy-declined'
  | 'record-denied'
  | 'cancelled'
  | 'unsupported'

export interface RecordPermissionResult {
  ok: boolean
  reason: RecordPermissionReason
  /** authorize 失败且需引导用户前往设置页开启麦克风 */
  needOpenSetting?: boolean
  errMsg?: string
}

export interface PrivacyCheckResult {
  ok: boolean
  /** 隐私接口不存在或查询失败时跳过隐私校验 */
  skipped?: boolean
  errMsg?: string
}

export type RecordScopeState = 'granted' | 'denied' | 'undetermined' | 'unsupported'

export interface EnsureRecordPermissionOptions {
  /** authorize 调用前确认（如「去授权」说明弹窗）；返回 false 则不触发授权 */
  beforeAuthorize?: () => boolean | Promise<boolean>
}

function getUniApi(): any {
  return typeof uni !== 'undefined' ? (uni as any) : null
}

function getWxApi(): any {
  return (globalThis as any).wx ?? null
}

function toErrMsg(e: unknown): string {
  if (e && typeof e === 'object' && 'errMsg' in e) {
    return String((e as { errMsg?: unknown }).errMsg ?? '')
  }
  return e instanceof Error ? e.message : String(e ?? '')
}

function privacyCheckApi(): any {
  const wxApi = getWxApi()
  if (wxApi && typeof wxApi.getPrivacySetting === 'function') return wxApi
  const uniApi = getUniApi()
  if (uniApi && typeof uniApi.getPrivacySetting === 'function') return uniApi
  return null
}

function requirePrivacyApi(): any {
  const wxApi = getWxApi()
  if (wxApi && typeof wxApi.requirePrivacyAuthorize === 'function') return wxApi
  const uniApi = getUniApi()
  if (uniApi && typeof uniApi.requirePrivacyAuthorize === 'function') return uniApi
  return null
}

function settingApi(): any {
  const uniApi = getUniApi()
  if (uniApi && typeof uniApi.getSetting === 'function') return uniApi
  const wxApi = getWxApi()
  if (wxApi && typeof wxApi.getSetting === 'function') return wxApi
  return null
}

function authorizeApi(): any {
  const uniApi = getUniApi()
  if (uniApi && typeof uniApi.authorize === 'function') return uniApi
  const wxApi = getWxApi()
  if (wxApi && typeof wxApi.authorize === 'function') return wxApi
  return null
}

/** 是否存在显式权限检查 API（缺失时调用方保持旧行为直接起录） */
export function hasRecordPermissionApi(): boolean {
  return Boolean(privacyCheckApi() || settingApi() || authorizeApi())
}

/** 隐私保护指引预检：需要授权时拉起微信隐私授权，拒绝返回 ok:false，接口缺失跳过 */
export function checkPrivacyAuthorization(): Promise<PrivacyCheckResult> {
  return new Promise((resolve) => {
    try {
      const api = privacyCheckApi()
      if (!api) {
        resolve({ ok: true, skipped: true })
        return
      }
      api.getPrivacySetting({
        success: (res: { needAuthorization?: boolean }) => {
          if (!res?.needAuthorization) {
            resolve({ ok: true })
            return
          }
          const requireApi = requirePrivacyApi()
          if (!requireApi) {
            resolve({ ok: true, skipped: true })
            return
          }
          try {
            requireApi.requirePrivacyAuthorize({
              success: () => resolve({ ok: true }),
              fail: (err: { errMsg?: string }) =>
                resolve({ ok: false, errMsg: String(err?.errMsg ?? 'privacy declined') }),
            })
          } catch (e) {
            resolve({ ok: false, errMsg: toErrMsg(e) })
          }
        },
        fail: () => resolve({ ok: true, skipped: true }),
      })
    } catch (e) {
      resolve({ ok: true, skipped: true, errMsg: toErrMsg(e) })
    }
  })
}

/** 查询 authSetting['scope.record']：已授权 / 明确拒绝过 / 从未询问 / 无接口 */
export function getRecordScopeState(): Promise<RecordScopeState> {
  return new Promise((resolve) => {
    try {
      const api = settingApi()
      if (!api) {
        resolve('unsupported')
        return
      }
      api.getSetting({
        success: (res: { authSetting?: Record<string, boolean | undefined> }) => {
          const value = res?.authSetting?.['scope.record']
          if (value === true) resolve('granted')
          else if (value === false) resolve('denied')
          else resolve('undetermined')
        },
        fail: () => resolve('unsupported'),
      })
    } catch {
      resolve('unsupported')
    }
  })
}

/** 调用 uni.authorize 申请 scope.record；拒绝/失败返回 record-denied 并标记需引导设置页 */
export function requestRecordScopeAuthorization(): Promise<RecordPermissionResult> {
  return new Promise((resolve) => {
    try {
      const api = authorizeApi()
      if (!api) {
        resolve({ ok: true, reason: 'unsupported' })
        return
      }
      api.authorize({
        scope: 'scope.record',
        success: () => resolve({ ok: true, reason: 'authorized' }),
        fail: (err: { errMsg?: string }) => {
          const errMsg = String(err?.errMsg ?? '')
          if (classifyRecordError(errMsg) === 'privacy-not-authorized') {
            resolve({ ok: false, reason: 'privacy-declined', errMsg })
            return
          }
          resolve({ ok: false, reason: 'record-denied', needOpenSetting: true, errMsg })
        },
      })
    } catch (e) {
      resolve({
        ok: false,
        reason: 'record-denied',
        needOpenSetting: true,
        errMsg: toErrMsg(e),
      })
    }
  })
}

/**
 * 完整录音权限预检：隐私保护指引 → scope.record 查询 → （可选确认）→ authorize。
 * 永不抛出异常。
 */
export async function ensureRecordPermission(
  options?: EnsureRecordPermissionOptions,
): Promise<RecordPermissionResult> {
  const privacy = await checkPrivacyAuthorization()
  if (!privacy.ok) {
    return { ok: false, reason: 'privacy-declined', errMsg: privacy.errMsg }
  }
  const state = await getRecordScopeState()
  if (state === 'granted') return { ok: true, reason: 'already-granted' }
  if (state === 'unsupported') return { ok: true, reason: 'unsupported' }
  if (options?.beforeAuthorize) {
    let confirmed = false
    try {
      confirmed = Boolean(await options.beforeAuthorize())
    } catch {
      confirmed = false
    }
    if (!confirmed) return { ok: false, reason: 'cancelled' }
  }
  return requestRecordScopeAuthorization()
}

/**
 * 录音错误精确分类（先判隐私类再判权限类，避免宽泛匹配 permission）：
 * - privacy-not-declared：隐私协议未声明录音接口（errno 112 / privacy agreement 类）；
 * - privacy-not-authorized：隐私协议未同意（privacy permission is not authorized 等）；
 * - scope-denied：scope.record 授权拒绝（auth deny / authorize fail 等）；
 * - other：其他系统/设备错误。
 */
export function classifyRecordError(errMsg: string | undefined, errno?: number): RecordErrorKind {
  const msg = String(errMsg ?? '')
  if (
    errno === 112 ||
    /privacy agreement/i.test(msg) ||
    /not declared in the privacy/i.test(msg) ||
    /scope is not declared/i.test(msg)
  ) {
    return 'privacy-not-declared'
  }
  if (/privacy/i.test(msg)) {
    return 'privacy-not-authorized'
  }
  if (
    /auth\s*den(?:y|ied)/i.test(msg) ||
    /authorize.*(?:fail|deny|denied)/i.test(msg) ||
    /scope.*(?:deny|denied|fail)/i.test(msg) ||
    /system permission denied/i.test(msg)
  ) {
    return 'scope-denied'
  }
  return 'other'
}
