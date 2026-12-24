import { ref } from 'vue'
import { assistantApi } from '@/api/assistant'

/**
 * 小芬「语音输入」长按模式：话筒图标切到语音模式 → 输入栏大按钮「按住 说话」：
 * 按下（touchstart）起录 → 松手（touchend/touchcancel）停止并上传 /assistant/asr 转写 →
 * 文字交给调用方在输入栏上方展示/编辑（不自动发送，识别错误可改）。
 * 松手监听绑在稳定的全屏根节点（调用方）：长按起录后输入行会重渲染（取消按钮出现/按钮宽度变化），
 * 若 touchend 只绑在按钮上，手指在原位置松开时事件落不到按钮导致录音无法结束；根节点能接住
 * 滑出按钮区域后的 touchend/touchcancel。
 * 上滑取消：录音中按住上移超过 CANCEL_SLIDE_PX 置 cancelPending，松手按取消丢弃；
 * 另有 cancel() 供取消按钮直接丢弃本次录音（onStop 后 toast「已取消」，不上传）。
 * 授权拒绝走 onError（auth deny）→ 引导 openSetting。
 * 仅微信小程序启用（H5 录音兼容性参差且生产仅小程序，调用方 #ifdef MP-WEIXIN 渲染入口；
 * 事件同时兼容 touch 与 mouse，便于 H5 端调试）。
 * 独立页与底部抽屉共用（同 createAssistantChat 每实例一份状态的模式）。
 */

/** 上滑取消阈值（px）：超出即视为取消手势 */
const CANCEL_SLIDE_PX = 40
/** 最短有效录音（ms）：过短丢弃避免空识别 */
export const MIN_RECORD_MS = 800
/** 单次录音上限（ms）：RecorderManager duration 参数，到点自动 onStop */
export const MAX_RECORD_MS = 60_000
/** 单次录音上限（秒）：UI 展示「最长 60 秒」与计时封顶 */
export const MAX_RECORD_SECONDS = MAX_RECORD_MS / 1000
/** 触摸后短时间内忽略合成 mouse 事件（H5 移动端 touchend 后会补发 mousedown/mouseup） */
const SYNTHETIC_MOUSE_GUARD_MS = 500

/** 按压事件（touchstart/move 带 touches；touchend 带 changedTouches；mouse 事件直接带 clientY） */
export interface VoicePressEvent {
  touches?: { clientY?: number }[]
  changedTouches?: { clientY?: number }[]
  clientY?: number
}

/** 录音计时展示：秒 → mm:ss（如 5 → 00:05、60 → 01:00） */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

function clientYOf(e: VoicePressEvent | undefined): number {
  return e?.touches?.[0]?.clientY ?? e?.changedTouches?.[0]?.clientY ?? e?.clientY ?? 0
}

/** 松手事件里的释放坐标；无坐标（无参调用/异常事件）返回 null，沿用 moveHold 维护的 cancelPending */
function releaseClientYOf(e: VoicePressEvent | undefined): number | null {
  const touch = e?.changedTouches?.[0] ?? e?.touches?.[0]
  if (touch?.clientY != null) return touch.clientY
  return typeof e?.clientY === 'number' ? e.clientY : null
}

export function createAssistantVoice(
  onTranscribed: (text: string) => void,
  options?: {
    /** 返回 false 时不允许起录（如小芬回复中 typing 互斥） */ canRecord?: () => boolean
  },
) {
  const recording = ref(false)
  const transcribing = ref(false)
  /** 录音已进行秒数（录音中每秒递增，封顶 MAX_RECORD_SECONDS） */
  const elapsed = ref(0)
  /** 上滑取消标记（按住中上移超阈值置位，松手时消费） */
  const cancelPending = ref(false)

  let recorder: UniApp.RecorderManager | null = null
  let recordStartAt = 0
  let pressStartY = 0
  let cancelled = false
  let stopping = false
  /** 当前按压是否来自 touch（松手时刷新 lastTouchAt 以忽略紧随其后的合成 mouse 事件） */
  let activeIsTouch = false
  let lastTouchAt = 0
  let elapsedTimer: ReturnType<typeof setInterval> | null = null

  function stopElapsedTimer() {
    if (elapsedTimer) {
      clearInterval(elapsedTimer)
      elapsedTimer = null
    }
  }

  function startElapsedTimer() {
    stopElapsedTimer()
    elapsed.value = 0
    elapsedTimer = setInterval(() => {
      elapsed.value = Math.min(MAX_RECORD_SECONDS, elapsed.value + 1)
    }, 1000)
  }

  function resetRecordingState() {
    recording.value = false
    stopping = false
    cancelPending.value = false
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
    resetRecordingState()
    const wasCancelled = cancelled
    cancelled = false
    const recordedMs = Date.now() - recordStartAt
    if (wasCancelled) {
      uni.showToast({ title: '已取消', icon: 'none' })
      return
    }
    if (!tempFilePath || recordedMs < MIN_RECORD_MS) {
      uni.showToast({ title: '说话时间太短', icon: 'none' })
      return
    }
    transcribing.value = true
    assistantApi
      .asrTranscript(tempFilePath)
      .then((text) => {
        if (text.trim()) onTranscribed(text)
      })
      .catch((e: Error) => uni.showToast({ title: e.message || '识别失败', icon: 'none' }))
      .finally(() => {
        transcribing.value = false
      })
  }

  function ensureRecorder(): UniApp.RecorderManager {
    if (recorder) return recorder
    recorder = uni.getRecorderManager()
    recorder.onStop((res) => finishRecording(res.tempFilePath))
    recorder.onError((res) => {
      resetRecordingState()
      cancelled = false
      // 授权拒绝（start 时自动弹授权窗，用户拒绝后走这里）：引导去设置页开权限
      if (/auth|deny|permission/i.test(res.errMsg ?? '')) {
        guideOpenSetting()
        return
      }
      console.error('录音错误:', res.errMsg)
      uni.showToast({ title: '录音失败，请重试', icon: 'none' })
    })
    return recorder
  }

  /** 授权拒绝：start fail（auth deny）→ 弹窗引导去设置页开权限 */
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

  /** 按下开始录音（幂等防重入：touch/mouse 双绑可能重复触发），返回是否真正起录 */
  function startHold(e?: VoicePressEvent): boolean {
    const isTouch = Array.isArray(e?.touches)
    const now = Date.now()
    if (!isTouch && now - lastTouchAt < SYNTHETIC_MOUSE_GUARD_MS) return false
    if (recording.value || transcribing.value || options?.canRecord?.() === false) return false
    activeIsTouch = isTouch
    if (isTouch) lastTouchAt = now
    pressStartY = clientYOf(e)
    recordStartAt = now
    cancelled = false
    stopping = false
    cancelPending.value = false
    // 未授权时 start() 自动弹授权窗；拒绝走 onError（auth deny）→ 引导 openSetting
    const rec = ensureRecorder()
    rec.start({ format: 'mp3', duration: MAX_RECORD_MS })
    recording.value = true
    startElapsedTimer()
    return true
  }

  /** 按住中移动：上滑超过阈值标记取消；滑回按钮区视为未取消（微信同款宽容手势） */
  function moveHold(e?: VoicePressEvent) {
    if (!recording.value) return
    const dy = clientYOf(e) - pressStartY
    if (dy < -CANCEL_SLIDE_PX && !cancelPending.value) {
      cancelPending.value = true
    } else if (dy >= -CANCEL_SLIDE_PX && cancelPending.value) {
      cancelPending.value = false
    }
  }

  /**
   * 松手：上滑取消态按取消丢弃，否则停止录音并转写（60s 到点由 RecorderManager 自动 onStop）。
   * 松手事件带上释放坐标时以它兜底判定上滑取消：部分容器（如 scroll-view）会吞掉 touchmove，
   * 即使没收到上滑过程事件，只要松手位置相对按下位置上移超过阈值即按取消处理；滑回则不算取消。
   */
  function endHold(e?: VoicePressEvent) {
    if (!recording.value) return
    if (activeIsTouch) lastTouchAt = Date.now()
    activeIsTouch = false
    const releaseY = releaseClientYOf(e)
    if (releaseY !== null) {
      cancelPending.value = releaseY - pressStartY < -CANCEL_SLIDE_PX
    }
    if (cancelPending.value) {
      cancel()
      return
    }
    stop()
  }

  /** 停止录音 → onStop 回调 → finishRecording（上传转写）；重复调用幂等 */
  function stop() {
    if (!recording.value || stopping) return
    stopping = true
    if (!stopRecorder()) {
      resetRecordingState()
      cancelled = false
      uni.showToast({ title: '录音失败，请重试', icon: 'none' })
    }
  }

  /**
   * 取消本次录音（丢弃，不上传转写）；重复调用幂等。
   * 若 stop() 已发出（如松手 touchend 先冒泡到根节点、紧接着点了取消/切回键盘）仍允许标记取消，
   * 待 onStop 回调时按取消丢弃，不会误上传转写。
   */
  function cancel() {
    if (!recording.value) return
    cancelled = true
    if (stopping) return
    stopping = true
    if (!stopRecorder()) {
      resetRecordingState()
      cancelled = false
      uni.showToast({ title: '已取消', icon: 'none' })
    }
  }

  return {
    recording,
    transcribing,
    elapsed,
    cancelPending,
    startHold,
    moveHold,
    endHold,
    stop,
    cancel,
  }
}
