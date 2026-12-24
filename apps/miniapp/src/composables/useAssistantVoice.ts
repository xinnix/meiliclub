import { ref } from 'vue'
import { assistantApi } from '@/api/assistant'

/**
 * 小芬「语音输入」点按模式：话筒图标切到语音模式 → 点击按钮开始录音 → 再点一次停止并上传
 * /assistant/asr 转写 → 文字交给调用方在输入栏上方展示/编辑（不自动发送，识别错误可改）。
 * 仅微信小程序启用（H5 录音兼容性参差且生产仅小程序，调用方 #ifdef MP-WEIXIN 渲染入口）。
 * 取消：cancel() 丢弃本次录音（onStop 回调后 toast「已取消」，不上传）；
 * 授权拒绝走 onError（auth deny）→ 引导 openSetting。
 * 独立页与底部抽屉共用（同 createAssistantChat 每实例一份状态的模式）。
 */

/** 最短有效录音（ms）：过短丢弃避免空识别 */
export const MIN_RECORD_MS = 800
/** 单次录音上限（ms）：RecorderManager duration 参数，到点自动 onStop */
export const MAX_RECORD_MS = 60_000
/** 单次录音上限（秒）：UI 展示「最长 60 秒」与计时封顶 */
export const MAX_RECORD_SECONDS = MAX_RECORD_MS / 1000

/** 录音计时展示：秒 → mm:ss（如 5 → 00:05、60 → 01:00） */
export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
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

  let recorder: UniApp.RecorderManager | null = null
  let recordStartAt = 0
  let cancelled = false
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

  /** 录音结束（点击停止/取消/60s 到点）→ 上传转写；取消与过短丢弃 */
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

  /** 点击开始录音：幂等防重入，返回是否真正起录 */
  function start(): boolean {
    if (recording.value || transcribing.value || options?.canRecord?.() === false) return false
    recordStartAt = Date.now()
    cancelled = false
    // 未授权时 start() 自动弹授权窗；拒绝走 onError（auth deny）→ 引导 openSetting
    const rec = ensureRecorder()
    rec.start({ format: 'mp3', duration: MAX_RECORD_MS })
    recording.value = true
    startElapsedTimer()
    return true
  }

  /** 点击停止录音 → onStop 回调 → finishRecording（上传转写） */
  function stop() {
    if (!recording.value) return
    if (!stopRecorder()) {
      resetRecordingState()
      cancelled = false
      uni.showToast({ title: '录音失败，请重试', icon: 'none' })
    }
  }

  /** 说话按钮点按：录音中 → 停止；否则开始 */
  function toggle() {
    if (recording.value) stop()
    else start()
  }

  /** 取消本次录音（丢弃，不上传转写） */
  function cancel() {
    if (!recording.value) return
    cancelled = true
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
    start,
    stop,
    toggle,
    cancel,
  }
}
