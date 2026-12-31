import type { RecordPermissionResult } from '@/utils/record-permission'
import { computed, ref } from 'vue'
import { assistantApi } from '@/api/assistant'
import {
  checkPrivacyAuthorization,
  classifyRecordError,
  ensureRecordPermission,
  hasRecordPermissionApi,
} from '@/utils/record-permission'

/**
 * 小芬「按住说话」语音状态机（悬浮球长按浮层与对话面板共用）：
 * - 按下起录 → 松手默认直发（action='send'）；上滑 ≥40px 松手取消；右滑 ≥60px 转文字（action='to_text'）；
 * - 微信小程序起录前先做录音权限预检（隐私保护指引 → scope.record → 说明弹窗 → authorize），未授权不起录；
 * - 注册 recorder.onStart 区分「已请求未真正起录」与「录音中」，onStart 前松手/取消静默复位；
 * - 微信小程序走 RecorderManager + `/assistant/asr`（800ms~60s），错误按隐私/权限/其他精确分类；
 * - H5 / 桌面浏览器无人录音能力时自动进入本地模拟录音（仅展示浮层与计时，不发起转写，松手提示使用小程序）；
 * - 松手坐标兜底：部分容器会吞 touchmove，松手位置相对按下位置上移/右移超阈值同样生效。
 */

/** 上滑取消阈值(px)：按住后手指上移超过该距离，松手取消本次录音 */
export const CANCEL_SLIDE_PX = 40
/** 右滑转文字阈值(px)：按住后手指右移超过该距离，松手转写后回填输入框编辑 */
export const EDIT_SLIDE_PX = 60
/** 最短有效录音（ms）：过短丢弃避免空识别 */
export const MIN_RECORD_MS = 800
/** 单次录音上限（ms）：RecorderManager duration 参数，到点自动 onStop */
export const MAX_RECORD_MS = 60_000
/** 单次录音上限（秒）：UI 展示「最长 60 秒」与计时封顶 */
export const MAX_RECORD_SECONDS = MAX_RECORD_MS / 1000
/** 触摸后短时间内忽略合成 mouse 事件（H5 移动端 touchend 后会补发 mousedown/mouseup） */
const SYNTHETIC_MOUSE_GUARD_MS = 500

/** 松手后的动作意图 */
export type VoiceGesture = 'send' | 'cancel' | 'to_text'
export type VoiceSendAction = Exclude<VoiceGesture, 'cancel'>

/** 按压事件（touchstart/move 带 touches；touchend 带 changedTouches；mouse 事件直接带坐标） */
export interface VoicePressEvent {
  touches?: { clientX?: number; clientY?: number }[]
  changedTouches?: { clientX?: number; clientY?: number }[]
  clientX?: number
  clientY?: number
}

/** 录音计时展示：秒 → mm:ss（如 5 → 00:05、60 → 01:00） */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

/** 当前是否浏览器环境（H5 无可用 RecorderManager，走本地模拟录音） */
export function isSimulatedVoiceEnv(): boolean {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') return true
  return false
}

/**
 * 起录瞬间振动一次（增强长按语音反馈）：
 * - 微信小程序优先 uni.vibrateShort({ type: 'medium' })（wx.vibrateShort 同源，uni 未实现时回退 wx）；
 * - H5 用 navigator.vibrate(20) 兜底；不支持或异常全部静默忽略（增强反馈不影响主流程）。
 */
export function vibrateOnRecordStart() {
  try {
    if (isSimulatedVoiceEnv()) {
      const nav = typeof navigator !== 'undefined' ? (navigator as any) : null
      if (nav && typeof nav.vibrate === 'function') nav.vibrate(20)
      return
    }
    const uniApi = typeof uni !== 'undefined' ? (uni as any) : null
    if (uniApi && typeof uniApi.vibrateShort === 'function') {
      uniApi.vibrateShort({ type: 'medium' })
      return
    }
    const wxApi = (globalThis as any).wx
    if (wxApi && typeof wxApi.vibrateShort === 'function') {
      wxApi.vibrateShort({ type: 'medium' })
      return
    }
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null
    if (nav && typeof nav.vibrate === 'function') nav.vibrate(20)
  } catch {
    // 振动为增强反馈，失败静默忽略
  }
}

function pointOf(e: VoicePressEvent | undefined): { x: number | null; y: number | null } {
  const touch = e?.touches?.[0] ?? e?.changedTouches?.[0]
  const x = touch?.clientX ?? e?.clientX
  const y = touch?.clientY ?? e?.clientY
  return { x: typeof x === 'number' ? x : null, y: typeof y === 'number' ? y : null }
}

/** 松手事件里的释放坐标；无坐标（无参调用/异常事件）返回 null，沿用 moveHold 维护的手势 */
function releasePointOf(
  e: VoicePressEvent | undefined,
): { x: number | null; y: number | null } | null {
  const touch = e?.changedTouches?.[0] ?? e?.touches?.[0]
  if (touch?.clientY != null || touch?.clientX != null) {
    return {
      x: typeof touch.clientX === 'number' ? touch.clientX : null,
      y: typeof touch.clientY === 'number' ? touch.clientY : null,
    }
  }
  if (typeof e?.clientY === 'number' || typeof e?.clientX === 'number') {
    return {
      x: typeof e.clientX === 'number' ? e.clientX : null,
      y: typeof e.clientY === 'number' ? e.clientY : null,
    }
  }
  return null
}

export function createAssistantVoice(
  onTranscribed: (text: string, action: VoiceSendAction) => void,
  options?: {
    /** 返回 false 时不允许起录（如小芬回复中 sending 互斥） */ canRecord?: () => boolean
    /** 强制使用本地模拟录音（测试用；H5 环境自动模拟） */
    simulate?: boolean
  },
) {
  const recording = ref(false)
  /** 已发起按压但尚未真正起录（权限预检 / 等待 onStart） */
  const starting = ref(false)
  const transcribing = ref(false)
  const simulated = ref(false)
  /** 录音已进行秒数（录音中每秒递增，封顶 MAX_RECORD_SECONDS） */
  const elapsed = ref(0)
  /** 当前手势意图：send（松手直发）/ cancel（上滑取消）/ to_text（右滑转文字编辑） */
  const gesture = ref<VoiceGesture>('send')
  /** 兼容旧命名的上滑取消标记 */
  const cancelPending = computed(() => gesture.value === 'cancel')

  let recorder: UniApp.RecorderManager | null = null
  let recordStartAt = 0
  let pressStartX: number | null = null
  let pressStartY: number | null = null
  let cancelled = false
  let stopping = false
  /** 当前按压是否仍处于按住状态 */
  let pressActive = false
  /** 按压序号：松手/取消后递增，使过期的权限回调/异步起录失效 */
  let pressSerial = 0
  /** 已调用 recorder.start 但尚未收到 onStart */
  let awaitingOnStart = false
  /** 静默丢弃下一次 onStop（onStart 前已松手/取消，起录后立即停掉） */
  let ignoreStopOnce = false
  /** 进行中的权限预检（含说明/引导弹窗），避免重复弹窗 */
  let permissionFlowPromise: Promise<RecordPermissionResult> | null = null
  /** 当前按压是否来自 touch（松手时刷新 lastTouchAt 以忽略紧随其后的合成 mouse 事件） */
  let activeIsTouch = false
  let lastTouchAt = 0
  let elapsedTimer: ReturnType<typeof setInterval> | null = null
  let maxDurationTimer: ReturnType<typeof setTimeout> | null = null
  /** 松手时确定的目标动作，供异步转写返回后消费 */
  let releaseAction: VoiceSendAction = 'send'

  function stopElapsedTimer() {
    if (elapsedTimer) {
      clearInterval(elapsedTimer)
      elapsedTimer = null
    }
    if (maxDurationTimer) {
      clearTimeout(maxDurationTimer)
      maxDurationTimer = null
    }
  }

  function startElapsedTimer(withMaxTimer: boolean) {
    stopElapsedTimer()
    elapsed.value = 0
    elapsedTimer = setInterval(() => {
      elapsed.value = Math.min(MAX_RECORD_SECONDS, elapsed.value + 1)
    }, 1000)
    if (withMaxTimer) {
      maxDurationTimer = setTimeout(() => {
        if (recording.value) stop()
      }, MAX_RECORD_MS)
    }
  }

  function resetRecordingState() {
    recording.value = false
    starting.value = false
    simulated.value = false
    stopping = false
    pressActive = false
    gesture.value = 'send'
    stopElapsedTimer()
  }

  /** 停止录音器；返回是否成功发出 stop（未起录/已停止时抛错） */
  function stopRecorder(): boolean {
    try {
      recorder?.stop()
      return true
    } catch {
      return false
    }
  }

  /** 录音结束（松手/取消按钮/60s 到点）→ 上传转写；取消与过短丢弃 */
  function finishRecording(tempFilePath: string | undefined) {
    const wasSimulated = simulated.value
    resetRecordingState()
    const wasCancelled = cancelled
    cancelled = false
    const action = releaseAction
    releaseAction = 'send'
    const recordedMs = Date.now() - recordStartAt
    if (wasCancelled) {
      uni.showToast({ title: '已取消', icon: 'none' })
      return
    }
    if (!tempFilePath || recordedMs < MIN_RECORD_MS) {
      uni.showToast({ title: '说话时间太短', icon: 'none' })
      return
    }
    if (wasSimulated) {
      uni.showToast({ title: '语音转文字请在微信小程序中使用', icon: 'none' })
      return
    }
    transcribing.value = true
    assistantApi
      .asrTranscript(tempFilePath)
      .then((text) => {
        if (text.trim()) onTranscribed(text, action)
      })
      .catch((e: Error) => uni.showToast({ title: e.message || '识别失败', icon: 'none' }))
      .finally(() => {
        transcribing.value = false
      })
  }

  function ensureRecorder(): UniApp.RecorderManager {
    if (recorder) return recorder
    recorder = uni.getRecorderManager()
    recorder.onStart(() => {
      if (!awaitingOnStart) return
      awaitingOnStart = false
      if (!starting.value || !pressActive || cancelled) {
        // onStart 前已松手/取消：静默停掉录音器，不进入录音/转写态，不残留浮层
        silentlyStopRecorder()
        return
      }
      starting.value = false
      recording.value = true
      recordStartAt = Date.now()
      startElapsedTimer(false)
      vibrateOnRecordStart()
    })
    recorder.onStop((res) => {
      if (ignoreStopOnce) {
        ignoreStopOnce = false
        return
      }
      if (!recording.value) return
      finishRecording(res.tempFilePath)
    })
    recorder.onError((res) => {
      const errMsg = res?.errMsg ?? ''
      const errno = (res as { errno?: number })?.errno
      awaitingOnStart = false
      pressSerial++
      resetRecordingState()
      cancelled = false
      releaseAction = 'send'
      const kind = classifyRecordError(errMsg, errno)
      if (kind === 'privacy-not-declared') {
        console.error('录音错误（隐私协议未声明录音接口）:', { errno, errMsg })
        uni.showToast({ title: '语音服务暂不可用，请稍后再试', icon: 'none' })
        return
      }
      if (kind === 'privacy-not-authorized') {
        guidePrivacyAgreement()
        return
      }
      if (kind === 'scope-denied') {
        guideOpenSetting()
        return
      }
      console.error('录音错误:', errMsg)
      uni.showToast({ title: '录音失败，请重试', icon: 'none' })
    })
    return recorder
  }

  /** onStart 前已松手/取消但录音器随后真正起录：静默停掉并忽略随后的 onStop */
  function silentlyStopRecorder() {
    ignoreStopOnce = true
    try {
      recorder?.stop()
    } catch {
      ignoreStopOnce = false
    }
  }

  /** 授权拒绝：onError（auth deny）→ 弹窗引导去设置页开权限 */
  function guideOpenSetting() {
    uni.showModal({
      title: '需要录音权限',
      content: '语音输入需要使用麦克风，请在设置中允许',
      confirmText: '去设置',
      success: (res) => {
        if (res.confirm) uni.openSetting()
      },
    })
  }

  /** 隐私协议未同意：提示需同意《用户隐私保护指引》，确认后重新拉起隐私授权 */
  function guidePrivacyAgreement() {
    try {
      uni.showModal({
        title: '需要同意隐私保护指引',
        content: '小芬语音输入需要使用麦克风，请先同意《用户隐私保护指引》后再试',
        confirmText: '去同意',
        cancelText: '取消',
        success: (res) => {
          if (!res.confirm) return
          void checkPrivacyAuthorization().then((privacy) => {
            if (privacy.ok) {
              uni.showToast({ title: '已同意隐私保护指引，请再次按住说话', icon: 'none' })
            }
          })
        },
      })
    } catch {
      // 弹窗失败静默忽略，不阻断主流程
    }
  }

  /** 授权前说明弹窗：确认「去授权」后由调用方触发 uni.authorize */
  function confirmRecordPermissionModal(): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        uni.showModal({
          title: '需要录音权限',
          content: '小芬语音输入需要使用麦克风，请允许使用麦克风权限',
          confirmText: '去授权',
          cancelText: '暂不',
          success: (res) => resolve(Boolean(res?.confirm)),
          fail: () => resolve(false),
        })
      } catch {
        resolve(false)
      }
    })
  }

  /** 统一权限预检流程（同一时刻只跑一条，避免重复弹窗） */
  function runPermissionFlow(): Promise<RecordPermissionResult> {
    if (permissionFlowPromise) return permissionFlowPromise
    if (!hasRecordPermissionApi()) {
      return Promise.resolve({ ok: true, reason: 'unsupported' })
    }
    permissionFlowPromise = ensureRecordPermission({
      beforeAuthorize: confirmRecordPermissionModal,
    })
      .then((result) => {
        if (result.ok && result.reason === 'authorized') {
          uni.showToast({ title: '已开启麦克风权限，请再次按住说话', icon: 'none' })
        } else if (!result.ok) {
          if (result.reason === 'privacy-declined') guidePrivacyAgreement()
          else if (result.needOpenSetting) guideOpenSetting()
        }
        return result
      })
      .catch((e: unknown) => {
        console.error('录音权限预检异常:', e)
        return { ok: true, reason: 'unsupported' } as RecordPermissionResult
      })
      .finally(() => {
        permissionFlowPromise = null
      })
    return permissionFlowPromise
  }

  /** 面板进入语音模式等场景的权限预检（未授权时弹说明/引导，不直接起录） */
  function precheckPermission(): Promise<RecordPermissionResult> {
    if (options?.simulate === true || isSimulatedVoiceEnv()) {
      return Promise.resolve({ ok: true, reason: 'unsupported' })
    }
    return runPermissionFlow()
  }

  /** 静默复位尚未起录的按压态（权限引导/onStart 前松手或取消），不提示、不转写 */
  function abortPendingStart() {
    pressActive = false
    pressSerial++
    starting.value = false
    gesture.value = 'send'
    pressStartX = null
    pressStartY = null
    cancelled = false
    releaseAction = 'send'
    stopping = false
    stopElapsedTimer()
    // awaitingOnStart 保留：onStart 到达时据此静默停掉录音器
  }

  /** 真正发起录音器启动（已授权路径） */
  function startRecorder(token: number) {
    if (token !== pressSerial || !pressActive || cancelled) return
    starting.value = true
    try {
      const rec = ensureRecorder()
      awaitingOnStart = true
      rec.start({ format: 'mp3', duration: MAX_RECORD_MS })
    } catch (e) {
      awaitingOnStart = false
      resetRecordingState()
      cancelled = false
      releaseAction = 'send'
      console.error('录音启动失败:', e)
      uni.showToast({ title: '录音失败，请重试', icon: 'none' })
    }
  }

  async function runPermissionThenStart(token: number) {
    const result = await runPermissionFlow()
    if (token !== pressSerial) return
    // authorize 刚成功时已提示用户再次按住说话，不自动起录
    const readyToStart = result.ok && result.reason !== 'authorized'
    if (!readyToStart || !pressActive || cancelled) {
      if (starting.value) abortPendingStart()
      return
    }
    startRecorder(token)
  }

  /** 根据坐标刷新手势意图（上滑优先判定取消，其次右滑判定转文字） */
  function updateGesture(x: number | null, y: number | null) {
    const dx = x != null && pressStartX != null ? x - pressStartX : 0
    const dy = y != null && pressStartY != null ? y - pressStartY : 0
    if (dy <= -CANCEL_SLIDE_PX) {
      gesture.value = 'cancel'
    } else if (dx >= EDIT_SLIDE_PX) {
      gesture.value = 'to_text'
    } else {
      gesture.value = 'send'
    }
  }

  /**
   * 按下开始录音（幂等防重入：touch/mouse 双绑可能重复触发）。
   * 返回本次按压是否被语音流程接管（已起录 / 等待 onStart / 进入权限引导）；是否真正录音看 recording。
   */
  function startHold(e?: VoicePressEvent): boolean {
    const isTouch = Array.isArray(e?.touches)
    const now = Date.now()
    if (!isTouch && now - lastTouchAt < SYNTHETIC_MOUSE_GUARD_MS) return false
    if (
      recording.value ||
      starting.value ||
      transcribing.value ||
      options?.canRecord?.() === false
    ) {
      return false
    }
    activeIsTouch = isTouch
    if (isTouch) lastTouchAt = now
    const pt = pointOf(e)
    pressStartX = pt.x
    pressStartY = pt.y
    recordStartAt = now
    cancelled = false
    stopping = false
    gesture.value = 'send'
    releaseAction = 'send'
    pressActive = true
    const token = ++pressSerial
    const useSimulated = options?.simulate === true || isSimulatedVoiceEnv()
    if (useSimulated) {
      simulated.value = true
      recording.value = true
      starting.value = false
      startElapsedTimer(true)
      vibrateOnRecordStart()
      return true
    }
    simulated.value = false
    if (!hasRecordPermissionApi()) {
      // 无显式权限 API（旧端兼容）：保持原有直接起录行为
      startRecorder(token)
      return true
    }
    // 起录前先做权限预检：未授权时不调用 recorder.start、不进入录音态
    starting.value = true
    void runPermissionThenStart(token)
    return true
  }

  /** 按住中移动：上滑取消 / 右滑转文字 / 复位默认直发（微信同款宽容手势） */
  function moveHold(e?: VoicePressEvent) {
    if (!recording.value) return
    const pt = pointOf(e)
    updateGesture(pt.x, pt.y)
  }

  /**
   * 松手：上滑取消丢弃；右滑标记转文字；默认直发（停止录音并转写）。
   * 松手事件带上释放坐标时以它兜底判定手势：部分容器（如 scroll-view）会吞掉 touchmove，
   * 只要松手位置相对按下位置偏移超阈值即按对应手势处理；滑回则恢复直发。
   */
  function endHold(e?: VoicePressEvent) {
    if (starting.value && !recording.value) {
      // 尚未真正起录（权限预检/等待 onStart）：静默复位，不报错、不卡态
      if (activeIsTouch) lastTouchAt = Date.now()
      activeIsTouch = false
      abortPendingStart()
      return
    }
    if (!recording.value) return
    if (activeIsTouch) lastTouchAt = Date.now()
    activeIsTouch = false
    const release = releasePointOf(e)
    if (release) updateGesture(release.x, release.y)
    const action = gesture.value
    gesture.value = 'send'
    pressStartX = null
    pressStartY = null
    if (action === 'cancel') {
      cancel()
      return
    }
    releaseAction = action === 'to_text' ? 'to_text' : 'send'
    stop()
  }

  /** 停止录音 → onStop 回调 → finishRecording（上传转写）；重复调用幂等 */
  function stop() {
    if (!recording.value || stopping) return
    stopping = true
    if (simulated.value) {
      finishRecording(`simulated://voice.mp3`)
      return
    }
    if (!stopRecorder()) {
      resetRecordingState()
      cancelled = false
      releaseAction = 'send'
      uni.showToast({ title: '录音失败，请重试', icon: 'none' })
    }
  }

  /**
   * 取消本次录音（丢弃，不上传转写）；重复调用幂等。
   * 若 stop() 已发出（如松手 touchend 先冒泡到根节点、紧接着点了取消/切回键盘）仍允许标记取消，
   * 待 onStop 回调时按取消丢弃，不会误上传转写。
   */
  function cancel() {
    if (starting.value && !recording.value) {
      activeIsTouch = false
      abortPendingStart()
      return
    }
    if (!recording.value) return
    cancelled = true
    if (stopping) return
    stopping = true
    if (simulated.value) {
      finishRecording(undefined)
      return
    }
    if (!stopRecorder()) {
      resetRecordingState()
      cancelled = false
      releaseAction = 'send'
      uni.showToast({ title: '已取消', icon: 'none' })
    }
  }

  return {
    recording,
    starting,
    transcribing,
    simulated,
    elapsed,
    gesture,
    cancelPending,
    precheckPermission,
    startHold,
    moveHold,
    endHold,
    stop,
    cancel,
  }
}
