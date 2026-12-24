import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createAssistantVoiceMode } from './useAssistantVoiceMode'

/**
 * 语音模式交互状态单测（独立页与底部抽屉共用）：
 * 话筒/键盘切换、按住说话/松手停止、上滑取消、转写结果编辑后发送/取消、typing 互斥、ASR 不可用无入口。
 */

const asrTranscript = vi.hoisted(() => vi.fn())
vi.mock('@/api/assistant', () => ({ assistantApi: { asrTranscript } }))

const BASE_TIME = new Date(2026, 11, 24, 10, 0, 0).getTime()

function makeRecorderMock() {
  let stopCb: ((res: { tempFilePath?: string }) => void) | null = null
  let errorCb: ((res: { errMsg?: string }) => void) | null = null
  return {
    onStop: vi.fn((cb: (res: { tempFilePath?: string }) => void) => {
      stopCb = cb
    }),
    onError: vi.fn((cb: (res: { errMsg?: string }) => void) => {
      errorCb = cb
    }),
    start: vi.fn(),
    stop: vi.fn(),
    emitStop: (tempFilePath = '/tmp/voice.mp3') => stopCb?.({ tempFilePath }),
    emitError: (errMsg = '') => errorCb?.({ errMsg }),
  }
}

type RecorderMock = ReturnType<typeof makeRecorderMock>

let recorder: RecorderMock
let uniMock: {
  getRecorderManager: ReturnType<typeof vi.fn>
  showToast: ReturnType<typeof vi.fn>
  showModal: ReturnType<typeof vi.fn>
  openSetting: ReturnType<typeof vi.fn>
}

async function flushPromises() {
  await vi.advanceTimersByTimeAsync(0)
}

/** touch 按压事件 */
function touchAt(clientY: number) {
  return { touches: [{ clientY }] }
}

/** 松手：recorder.stop() 触发 onStop 回调 */
function stopAndEmit(path = '/tmp/voice.mp3') {
  recorder.stop.mockImplementationOnce(() => recorder.emitStop(path))
}

function setup(options?: { available?: boolean; typing?: boolean }) {
  const typing = ref(options?.typing ?? false)
  const available = ref(options?.available ?? true)
  const send = vi.fn()
  const mode = createAssistantVoiceMode({
    isTyping: () => typing.value,
    isAvailable: () => available.value,
    send,
  })
  return { mode, typing, available, send }
}

/** 走一遍「进入语音模式 → 按住起录 → 松手 → 转写返回」 */
async function recordAndTranscribe(
  ctx: ReturnType<typeof setup>,
  text: string,
  path = '/tmp/voice.mp3',
) {
  asrTranscript.mockResolvedValueOnce(text)
  ctx.mode.toggleVoiceMode()
  ctx.mode.pressVoiceStart(touchAt(300))
  vi.advanceTimersByTime(1000)
  stopAndEmit(path)
  ctx.mode.pressVoiceEnd()
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(BASE_TIME)
  recorder = makeRecorderMock()
  uniMock = {
    getRecorderManager: vi.fn(() => recorder),
    showToast: vi.fn(),
    showModal: vi.fn(),
    openSetting: vi.fn(),
  }
  vi.stubGlobal('uni', uniMock)
  asrTranscript.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('文字模式 ↔ 语音模式切换', () => {
  it('点击话筒进入语音模式，再次点击（键盘图标）切回文字模式', () => {
    const ctx = setup()

    expect(ctx.mode.voiceMode.value).toBe(false)
    ctx.mode.toggleVoiceMode()
    expect(ctx.mode.voiceMode.value).toBe(true)
    ctx.mode.toggleVoiceMode()
    expect(ctx.mode.voiceMode.value).toBe(false)
  })

  it('语音不可用（ASR 未配置 / H5）→ 不进入语音模式、不可起录', () => {
    const ctx = setup({ available: false })

    ctx.mode.toggleVoiceMode()
    expect(ctx.mode.voiceMode.value).toBe(false)
    ctx.mode.pressVoiceStart(touchAt(300))
    expect(ctx.mode.recording.value).toBe(false)
    expect(uniMock.getRecorderManager).not.toHaveBeenCalled()
  })

  it('退出语音模式：录音中取消录音，清空识别结果', async () => {
    const ctx = setup()
    await recordAndTranscribe(ctx, '查询订单')
    expect(ctx.mode.voiceText.value).toBe('查询订单')

    ctx.mode.toggleVoiceMode() // 切回文字模式 → 清空结果
    expect(ctx.mode.voiceMode.value).toBe(false)
    expect(ctx.mode.voiceText.value).toBe('')

    ctx.mode.toggleVoiceMode() // 再次进入语音模式
    ctx.mode.pressVoiceStart(touchAt(300)) // 按住起录
    expect(ctx.mode.recording.value).toBe(true)

    stopAndEmit()
    ctx.mode.toggleVoiceMode() // 录音中切回文字模式 → 取消录音
    expect(ctx.mode.voiceMode.value).toBe(false)
    expect(ctx.mode.recording.value).toBe(false)
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
    expect(asrTranscript).toHaveBeenCalledTimes(1)
  })
})

describe('语音模式内按住说话 / 松手停止', () => {
  it('按下起录，松手停止并上传转写，结果进入 voiceText 且保留语音模式', async () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()

    ctx.mode.pressVoiceStart(touchAt(300))
    expect(ctx.mode.recording.value).toBe(true)
    expect(recorder.start).toHaveBeenCalledWith(expect.objectContaining({ format: 'mp3' }))
    expect(ctx.mode.elapsed.value).toBe(0)
    vi.advanceTimersByTime(2000)
    expect(ctx.mode.elapsed.value).toBe(2)

    asrTranscript.mockResolvedValueOnce('帮我查积分')
    stopAndEmit('/tmp/2.mp3')
    ctx.mode.pressVoiceEnd()
    expect(ctx.mode.recording.value).toBe(false)
    expect(ctx.mode.transcribing.value).toBe(true)

    await flushPromises()
    expect(asrTranscript).toHaveBeenCalledWith('/tmp/2.mp3')
    expect(ctx.mode.voiceText.value).toBe('帮我查积分')
    expect(ctx.mode.transcribing.value).toBe(false)
    expect(ctx.mode.voiceMode.value).toBe(true)
  })

  it('按住中上滑 → cancelPending；松手丢弃本次录音，不产生识别结果', () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(300))
    expect(ctx.mode.recording.value).toBe(true)

    ctx.mode.pressVoiceMove(touchAt(240))
    expect(ctx.mode.cancelPending.value).toBe(true)

    stopAndEmit()
    ctx.mode.pressVoiceEnd()
    expect(ctx.mode.recording.value).toBe(false)
    expect(ctx.mode.cancelPending.value).toBe(false)
    expect(ctx.mode.voiceText.value).toBe('')
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
  })

  it('录音中点取消按钮 → 丢弃本次录音，不产生识别结果', () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(300))
    expect(ctx.mode.recording.value).toBe(true)

    stopAndEmit()
    ctx.mode.cancelRecording()
    expect(ctx.mode.recording.value).toBe(false)
    expect(ctx.mode.voiceText.value).toBe('')
    expect(asrTranscript).not.toHaveBeenCalled()
  })

  it('再次起录时清空上一次的识别结果', async () => {
    const ctx = setup()
    await recordAndTranscribe(ctx, '上一次')
    expect(ctx.mode.voiceText.value).toBe('上一次')

    ctx.mode.pressVoiceStart(touchAt(300))
    expect(ctx.mode.recording.value).toBe(true)
    expect(ctx.mode.voiceText.value).toBe('')
  })

  it('回复中（typing）不可起录；转写中不可起录', async () => {
    const ctx = setup({ typing: true })
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(300))
    expect(ctx.mode.recording.value).toBe(false)

    ctx.typing.value = false
    ctx.mode.pressVoiceStart(touchAt(300))
    expect(ctx.mode.recording.value).toBe(true)
    vi.advanceTimersByTime(1000)
    asrTranscript.mockImplementation(() => new Promise(() => {}))
    stopAndEmit()
    ctx.mode.pressVoiceEnd()
    expect(ctx.mode.transcribing.value).toBe(true)

    ctx.mode.pressVoiceStart(touchAt(300)) // 转写中按下忽略
    expect(recorder.start).toHaveBeenCalledTimes(1)
  })
})

describe('松手事件坐标兜底（滑出按钮区域 / 上滑取消）', () => {
  it('上滑后松手事件带 changedTouches 上移超阈值 → 取消，不产生识别结果', () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(300))
    expect(ctx.mode.recording.value).toBe(true)

    stopAndEmit()
    ctx.mode.pressVoiceEnd({ changedTouches: [{ clientY: 240 }] })

    expect(ctx.mode.recording.value).toBe(false)
    expect(ctx.mode.cancelPending.value).toBe(false)
    expect(ctx.mode.voiceText.value).toBe('')
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
  })

  it('手指滑出按钮区域后松手（坐标未上移超阈值）→ 仍停止并转写', async () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(300))
    vi.advanceTimersByTime(1000)

    asrTranscript.mockResolvedValueOnce('滑出松手识别')
    stopAndEmit()
    ctx.mode.pressVoiceEnd({ changedTouches: [{ clientY: 360 }] })
    await flushPromises()

    expect(ctx.mode.recording.value).toBe(false)
    expect(asrTranscript).toHaveBeenCalledWith('/tmp/voice.mp3')
    expect(ctx.mode.voiceText.value).toBe('滑出松手识别')
    expect(ctx.mode.voiceMode.value).toBe(true)
  })
})

describe('识别结果编辑、发送与取消', () => {
  it('编辑后的文本发送生效，发送后清空结果并保留语音模式', async () => {
    const ctx = setup()
    await recordAndTranscribe(ctx, '原文识别')
    expect(ctx.mode.voiceText.value).toBe('原文识别')

    ctx.mode.voiceText.value = '  修改后的文本  '
    expect(ctx.mode.sendResult()).toBe(true)
    expect(ctx.send).toHaveBeenCalledWith('修改后的文本')
    expect(ctx.mode.voiceText.value).toBe('')
    expect(ctx.mode.voiceMode.value).toBe(true)
  })

  it('空/纯空白结果不可发送；typing 中不可发送', async () => {
    const ctx = setup()
    await recordAndTranscribe(ctx, '原文')
    ctx.mode.voiceText.value = '   '
    expect(ctx.mode.sendResult()).toBe(false)
    expect(ctx.send).not.toHaveBeenCalled()

    ctx.mode.voiceText.value = '有效内容'
    ctx.typing.value = true
    expect(ctx.mode.sendResult()).toBe(false)
    expect(ctx.send).not.toHaveBeenCalled()
    expect(ctx.mode.voiceText.value).toBe('有效内容')
  })

  it('取消识别结果清空卡片，不发送', async () => {
    const ctx = setup()
    await recordAndTranscribe(ctx, '不要发送')
    ctx.mode.cancelResult()
    expect(ctx.mode.voiceText.value).toBe('')
    expect(ctx.send).not.toHaveBeenCalled()
  })

  it('转写中退出语音模式 → 迟到的转写结果被丢弃', async () => {
    const ctx = setup()
    let resolveAsr: (text: string) => void = () => {}
    asrTranscript.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveAsr = resolve
        }),
    )
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(300))
    vi.advanceTimersByTime(1000)
    stopAndEmit()
    ctx.mode.pressVoiceEnd()
    expect(ctx.mode.transcribing.value).toBe(true)

    ctx.mode.toggleVoiceMode() // 切回文字模式
    expect(ctx.mode.voiceMode.value).toBe(false)
    resolveAsr('迟到的结果')
    await flushPromises()
    expect(ctx.mode.voiceText.value).toBe('')
  })
})
