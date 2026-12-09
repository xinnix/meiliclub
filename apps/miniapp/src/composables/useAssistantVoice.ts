import { ref } from 'vue'
import { assistantApi } from '@/api/assistant'

/**
 * 小芬「按住说话」语音转文字（assistant-voice-input-plan §2/§3）：
 * 按住录音（mp3，≤60s）→ 松手上传 /assistant/asr 转写 → 文字回填输入框待发送。
 * 仅微信小程序启用（H5 录音兼容性参差且生产仅小程序，调用方 #ifdef MP-WEIXIN 渲染入口）。
 * 手势：touchstart 起录 / touchmove 上滑（dy < -40px）标记取消 / touchend 收尾；
 * 授权拒绝引导 openSetting；转写结果不自动发送（识别错误可改，防污染对话历史）。
 * 独立页与底部抽屉共用（同 createAssistantChat 每实例一份状态的模式）。
 */

/** 上滑取消阈值（px）：超出即视为取消手势 */
const CANCEL_SLIDE_PX = 40
/** 最短有效录音（ms）：过短丢弃避免空识别 */
const MIN_HOLD_MS = 800
/** 单次录音上限（ms）：RecorderManager duration 参数，到点自动 onStop */
const MAX_HOLD_MS = 60_000

export function createAssistantVoice(
  onTranscribed: (text: string) => void,
  options?: { /** 返回 false 时不允许起录（如小芬回复中 typing 互斥） */ canHold?: () => boolean },
) {
  /** 输入行处于「按住说话」模式（false = 文字输入） */
  const voiceMode = ref(false)
  const recording = ref(false)
  const transcribing = ref(false)
  /** 上滑取消标记（touchmove 置位，touchend 消费） */
  const cancelPending = ref(false)
  /** 按住时长（秒，展示用） */
  const heldSeconds = ref(0)

  let recorder: UniApp.RecorderManager | null = null
  let holdTimer: ReturnType<typeof setInterval> | null = null
  let holdStartAt = 0
  let touchStartY = 0

  function clearHoldTimer() {
    if (holdTimer) {
      clearInterval(holdTimer)
      holdTimer = null
    }
  }

  function stopRecorder() {
    try {
      recorder?.stop()
    } catch {
      // 已停止/未起录时 stop 抛错：按取消收尾
    }
  }

  /** 录音结束（松手/取消/60s 到点）→ 上传转写；取消与过短丢弃 */
  function finishRecording(tempFilePath: string | undefined) {
    clearHoldTimer()
    recording.value = false
    const cancelled = cancelPending.value
    cancelPending.value = false
    const heldMs = Date.now() - holdStartAt
    if (cancelled) {
      uni.showToast({ title: '已取消', icon: 'none' })
      return
    }
    if (!tempFilePath || heldMs < MIN_HOLD_MS) {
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
      clearHoldTimer()
      recording.value = false
      cancelPending.value = false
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

  function toggleMode() {
    if (transcribing.value || recording.value) return
    voiceMode.value = !voiceMode.value
  }

  function startHold(e: { touches: { clientY: number }[] }) {
    if (transcribing.value || options?.canHold?.() === false) return
    touchStartY = e.touches[0]?.clientY ?? 0
    holdStartAt = Date.now()
    cancelPending.value = false
    heldSeconds.value = 0
    // 未授权时 start() 自动弹授权窗；拒绝走 onError（auth deny）→ 引导 openSetting
    const rec = ensureRecorder()
    rec.start({ format: 'mp3', duration: MAX_HOLD_MS })
    recording.value = true
    holdTimer = setInterval(() => {
      heldSeconds.value = Math.floor((Date.now() - holdStartAt) / 1000)
    }, 500)
  }

  function moveHold(e: { touches: { clientY: number }[] }) {
    if (!recording.value) return
    const dy = (e.touches[0]?.clientY ?? 0) - touchStartY
    if (dy < -CANCEL_SLIDE_PX && !cancelPending.value) {
      cancelPending.value = true
    } else if (dy >= -CANCEL_SLIDE_PX && cancelPending.value) {
      // 滑回按钮区视为未取消（微信同款宽容手势）
      cancelPending.value = false
    }
  }

  function endHold() {
    if (!recording.value) return
    stopRecorder() // onStop 回调 → finishRecording
  }

  return {
    voiceMode,
    recording,
    transcribing,
    cancelPending,
    heldSeconds,
    toggleMode,
    startHold,
    moveHold,
    endHold,
  }
}
