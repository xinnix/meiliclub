import type { VoicePressEvent } from './useAssistantVoice'
import { ref } from 'vue'
import { createAssistantVoice } from './useAssistantVoice'

/**
 * 小芬面板输入栏的语音模式交互状态：
 * - 话筒图标 ↔ 键盘图标切换文字 / 语音模式；
 * - 语音模式内「按住说话」：松手默认直接发送；上滑 ≥40px 取消；右滑 ≥60px 松手后转写回填输入框编辑；
 * - 进入语音模式与按住说话均走录音权限预检（未授权不起录，先弹说明/引导授权）；
 * - 转写结果交给调用方（onSend 直发 / onToText 回填），与回复中（sending）互斥；
 * - 语音不可用（ASR 未配置）时不可进入语音模式。
 */
export function createAssistantVoiceMode(options: {
  /** 是否处于回复中（sending）：与录音/直发互斥 */
  isTyping: () => boolean
  /** 语音入口是否可用（session 返回的 asrAvailable）；false 时不可进入语音模式 */
  isAvailable: () => boolean
  /** 松手直发（走 send，trim/typing 由调用方内部再兜一层） */
  onSend: (text: string) => unknown
  /** 右滑转文字：回填输入框供微调（调用方负责切回文字模式并聚焦） */
  onToText?: (text: string) => void
}) {
  const voiceMode = ref(false)

  const voice = createAssistantVoice(
    (text, action) => {
      // 退出语音模式后到达的旧转写结果直接丢弃
      if (!voiceMode.value) return
      if (action === 'to_text') {
        voiceMode.value = false
        options.onToText?.(text)
        return
      }
      options.onSend(text)
    },
    { canRecord: () => !options.isTyping() },
  )

  /** 进入语音模式（不可用或转写中不进入）；同时触发录音权限预检，未授权时弹说明/引导 */
  function enterVoiceMode() {
    if (!options.isAvailable() || voice.transcribing.value) return
    voiceMode.value = true
    void voice.precheckPermission()
  }

  /** 退出语音模式：录音中先取消 */
  function exitVoiceMode() {
    if (voice.recording.value) voice.cancel()
    voiceMode.value = false
  }

  /** 话筒图标 / 键盘图标：切换文字 ↔ 语音模式 */
  function toggleVoiceMode() {
    if (voiceMode.value) exitVoiceMode()
    else enterVoiceMode()
  }

  /** 按住按钮：开始录音（回复中/不可用/转写中不可操作） */
  function pressVoiceStart(e?: VoicePressEvent) {
    if (!options.isAvailable()) return
    if (voice.transcribing.value || options.isTyping()) return
    voice.startHold(e)
  }

  /** 按住中移动：上滑取消 / 右滑转文字 */
  function pressVoiceMove(e?: VoicePressEvent) {
    voice.moveHold(e)
  }

  /** 松手：停止录音并转写（上滑取消态、或松手位置相对按下上移超阈值则丢弃） */
  function pressVoiceEnd(e?: VoicePressEvent) {
    voice.endHold(e)
  }

  /** 取消当前录音（丢弃，不上传） */
  function cancelRecording() {
    voice.cancel()
  }

  /** 关闭面板/离开时取消进行中的录音 */
  function cancelOnClose() {
    exitVoiceMode()
  }

  return {
    voiceMode,
    recording: voice.recording,
    starting: voice.starting,
    transcribing: voice.transcribing,
    simulated: voice.simulated,
    elapsed: voice.elapsed,
    gesture: voice.gesture,
    cancelPending: voice.cancelPending,
    enterVoiceMode,
    exitVoiceMode,
    toggleVoiceMode,
    pressVoiceStart,
    pressVoiceMove,
    pressVoiceEnd,
    cancelRecording,
    cancelOnClose,
  }
}
