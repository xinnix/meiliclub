import type { VoicePressEvent } from './useAssistantVoice'
import { ref } from 'vue'
import { createAssistantVoice } from './useAssistantVoice'

/**
 * 小芬语音输入交互状态（独立页与底部抽屉共用）：
 * - 文字模式 ↔ 语音模式切换（话筒图标 / 键盘图标）；
 * - 语音模式内输入栏大按钮「按住 说话」：按下开始录音、松手停止并转写（委托 createAssistantVoice），
 *   按住中上滑取消、或点取消按钮丢弃；
 * - 转写结果存在 voiceText（输入栏上方卡片直接编辑），发送走现有 chat.send，
 *   也可取消清空；发送后清空结果、保留语音模式便于连续语音输入。
 * 与回复中（typing）互斥：不可起录、不可发送；语音不可用（ASR 未配置/H5）不可进入语音模式。
 */
export function createAssistantVoiceMode(options: {
  /** 是否处于回复中（typing）：与录音/发送互斥 */
  isTyping: () => boolean
  /** 语音入口是否可用（session 返回的 asrAvailable）；false 时不可进入语音模式 */
  isAvailable: () => boolean
  /** 发送文本（走现有 chat.send，trim/typing 由调用方内部再兜一层） */
  send: (text: string) => unknown
}) {
  const voiceMode = ref(false)
  /** 转写结果（可直接编辑后发送） */
  const voiceText = ref('')

  const voice = createAssistantVoice(
    (text) => {
      // 退出语音模式后到达的旧转写结果直接丢弃
      if (voiceMode.value) voiceText.value = text
    },
    { canRecord: () => !options.isTyping() },
  )

  /** 进入语音模式（不可用或转写中不进入） */
  function enterVoiceMode() {
    if (!options.isAvailable() || voice.transcribing.value) return
    voiceMode.value = true
  }

  /** 退出语音模式：录音中先取消，清空识别结果 */
  function exitVoiceMode() {
    if (voice.recording.value) voice.cancel()
    voiceMode.value = false
    voiceText.value = ''
  }

  /** 话筒图标 / 键盘图标：切换文字 ↔ 语音模式 */
  function toggleVoiceMode() {
    if (voiceMode.value) exitVoiceMode()
    else enterVoiceMode()
  }

  /** 按住按钮：开始录音（回复中/不可用/转写中不可操作）；起录后清空上一次结果 */
  function pressVoiceStart(e?: VoicePressEvent) {
    if (!options.isAvailable()) return
    if (voice.transcribing.value || options.isTyping()) return
    if (voice.startHold(e)) voiceText.value = ''
  }

  /** 按住中移动：上滑切换取消态 */
  function pressVoiceMove(e?: VoicePressEvent) {
    voice.moveHold(e)
  }

  /** 松手：停止录音并转写（上滑取消态、或松手位置较按下上移超阈值则丢弃） */
  function pressVoiceEnd(e?: VoicePressEvent) {
    voice.endHold(e)
  }

  /** 取消当前录音（丢弃，不上传） */
  function cancelRecording() {
    voice.cancel()
  }

  /** 取消识别结果（清空卡片） */
  function cancelResult() {
    voiceText.value = ''
  }

  /** 发送识别结果（可编辑后内容）：trim 非空且非回复中；成功后清空结果、保留语音模式 */
  function sendResult(): boolean {
    const text = voiceText.value.trim()
    if (!text || options.isTyping()) return false
    voiceText.value = ''
    options.send(text)
    return true
  }

  return {
    voiceMode,
    voiceText,
    recording: voice.recording,
    transcribing: voice.transcribing,
    elapsed: voice.elapsed,
    cancelPending: voice.cancelPending,
    toggleVoiceMode,
    pressVoiceStart,
    pressVoiceMove,
    pressVoiceEnd,
    cancelRecording,
    cancelResult,
    sendResult,
    exitVoiceMode,
  }
}
