import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createAssistantVoiceMode } from './useAssistantVoiceMode'

/**
 * 面板输入栏语音模式单测：
 * 话筒/键盘切换、按住说话松手直发、上滑取消、右滑转文字回填、typing 互斥、ASR 不可用无入口、退出丢弃迟到结果。
 */

const asrTranscript = vi.hoisted(() => vi.fn())
vi.mock('@/api/assistant', () => ({ assistantApi: { asrTranscript } }))

const BASE_TIME = new Date(2026, 11, 24, 10, 0, 0).getTime()

function makeRecorderMock() {
  let stopCb: ((res: { tempFilePath?: string }) => void) | null = null
  let errorCb: ((res: { errMsg?: string; errno?: number }) => void) | null = null
  let startCb: (() => void) | null = null
  const mock = {
    autoStart: true,
    onStart: vi.fn((cb: () => void) => {
      startCb = cb
    }),
    onStop: vi.fn((cb: (res: { tempFilePath?: string }) => void) => {
      stopCb = cb
    }),
    onError: vi.fn((cb: (res: { errMsg?: string; errno?: number }) => void) => {
      errorCb = cb
    }),
    start: vi.fn(() => {
      if (mock.autoStart) startCb?.()
    }),
    stop: vi.fn(),
    emitStart: () => startCb?.(),
    emitStop: (tempFilePath = '/tmp/voice.mp3') => stopCb?.({ tempFilePath }),
    emitError: (errMsg = '', errno?: number) => errorCb?.({ errMsg, errno }),
  }
  return mock
}

type RecorderMock = ReturnType<typeof makeRecorderMock>

let recorder: RecorderMock
let uniMock: {
  getRecorderManager: ReturnType<typeof vi.fn>
  showToast: ReturnType<typeof vi.fn>
  showModal: ReturnType<typeof vi.fn>
  openSetting: ReturnType<typeof vi.fn>
  getSetting?: ReturnType<typeof vi.fn>
  authorize?: ReturnType<typeof vi.fn>
}

async function flushPromises() {
  await vi.advanceTimersByTimeAsync(0)
}

function touchAt(x: number, y: number) {
  return { touches: [{ clientX: x, clientY: y }] }
}

function stopAndEmit(path = '/tmp/voice.mp3') {
  recorder.stop.mockImplementationOnce(() => recorder.emitStop(path))
}

function setup(options?: { available?: boolean; typing?: boolean }) {
  const typing = ref(options?.typing ?? false)
  const available = ref(options?.available ?? true)
  const onSend = vi.fn()
  const onToText = vi.fn()
  const mode = createAssistantVoiceMode({
    isTyping: () => typing.value,
    isAvailable: () => available.value,
    onSend,
    onToText,
  })
  return { mode, typing, available, onSend, onToText }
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
  vi.spyOn(console, 'error').mockImplementation(() => {})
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

  it('语音不可用 → 不进入语音模式、不可起录', () => {
    const ctx = setup({ available: false })
    ctx.mode.toggleVoiceMode()
    expect(ctx.mode.voiceMode.value).toBe(false)
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    expect(ctx.mode.recording.value).toBe(false)
    expect(uniMock.getRecorderManager).not.toHaveBeenCalled()
  })

  it('退出语音模式时录音中先取消', () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    expect(ctx.mode.recording.value).toBe(true)
    stopAndEmit()
    ctx.mode.toggleVoiceMode()
    expect(ctx.mode.voiceMode.value).toBe(false)
    expect(ctx.mode.recording.value).toBe(false)
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
    expect(asrTranscript).not.toHaveBeenCalled()
  })
})

describe('按住说话：松手直发 / 上滑取消 / 右滑转文字', () => {
  it('按下起录，松手停止并识别 → onSend 收到识别文本', async () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    expect(ctx.mode.recording.value).toBe(true)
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
    expect(ctx.onSend).toHaveBeenCalledWith('帮我查积分')
    expect(ctx.onToText).not.toHaveBeenCalled()
    expect(ctx.mode.transcribing.value).toBe(false)
    expect(ctx.mode.voiceMode.value).toBe(true)
  })

  it('按住上滑 → cancelPending；松手丢弃不转写', () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    ctx.mode.pressVoiceMove(touchAt(100, 240))
    expect(ctx.mode.cancelPending.value).toBe(true)

    stopAndEmit()
    ctx.mode.pressVoiceEnd()
    expect(ctx.mode.recording.value).toBe(false)
    expect(ctx.mode.cancelPending.value).toBe(false)
    expect(ctx.onSend).not.toHaveBeenCalled()
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
  })

  it('按住右滑 → 转写后退出语音模式并回调 onToText（回填输入框）', async () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    ctx.mode.pressVoiceMove(touchAt(180, 300))
    expect(ctx.mode.gesture.value).toBe('to_text')

    asrTranscript.mockResolvedValueOnce('换季补水面膜')
    vi.advanceTimersByTime(1000)
    stopAndEmit()
    ctx.mode.pressVoiceEnd()
    await flushPromises()

    expect(ctx.onToText).toHaveBeenCalledWith('换季补水面膜')
    expect(ctx.onSend).not.toHaveBeenCalled()
    expect(ctx.mode.voiceMode.value).toBe(false)
  })

  it('回复中（typing）不可起录；转写中不可再次起录', async () => {
    const ctx = setup({ typing: true })
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    expect(ctx.mode.recording.value).toBe(false)

    ctx.typing.value = false
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    expect(ctx.mode.recording.value).toBe(true)
    vi.advanceTimersByTime(1000)
    asrTranscript.mockImplementation(() => new Promise(() => {}))
    stopAndEmit()
    ctx.mode.pressVoiceEnd()
    expect(ctx.mode.transcribing.value).toBe(true)

    ctx.mode.pressVoiceStart(touchAt(100, 300))
    expect(recorder.start).toHaveBeenCalledTimes(1)
  })

  it('松手坐标兜底上滑取消', () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    stopAndEmit()
    ctx.mode.pressVoiceEnd({ changedTouches: [{ clientX: 100, clientY: 240 }] })
    expect(ctx.mode.recording.value).toBe(false)
    expect(ctx.onSend).not.toHaveBeenCalled()
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
  })

  it('转写中退出语音模式 → 迟到结果被丢弃', async () => {
    const ctx = setup()
    let resolveAsr: (text: string) => void = () => {}
    asrTranscript.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveAsr = resolve
        }),
    )
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    vi.advanceTimersByTime(1000)
    stopAndEmit()
    ctx.mode.pressVoiceEnd()
    expect(ctx.mode.transcribing.value).toBe(true)

    ctx.mode.toggleVoiceMode()
    resolveAsr('迟到的结果')
    await flushPromises()
    expect(ctx.onSend).not.toHaveBeenCalled()
    expect(ctx.onToText).not.toHaveBeenCalled()
  })

  it('cancelOnClose 取消录音并退出语音模式', () => {
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    stopAndEmit()
    ctx.mode.cancelOnClose()
    expect(ctx.mode.voiceMode.value).toBe(false)
    expect(ctx.mode.recording.value).toBe(false)
    expect(asrTranscript).not.toHaveBeenCalled()
  })
})

describe('面板语音权限预检', () => {
  it('进入语音模式触发权限预检：未授权弹说明/引导弹窗，不直接起录', async () => {
    uniMock.getSetting = vi.fn(({ success }: any) => success({ authSetting: {} }))
    uniMock.authorize = vi.fn()
    uniMock.showModal.mockImplementation(() => {})
    const ctx = setup()

    ctx.mode.toggleVoiceMode()
    await flushPromises()
    expect(ctx.mode.voiceMode.value).toBe(true)
    expect(uniMock.showModal).toHaveBeenCalledWith(
      expect.objectContaining({ confirmText: '去授权' }),
    )
    expect(ctx.mode.recording.value).toBe(false)
    expect(recorder.start).not.toHaveBeenCalled()
  })

  it('进入语音模式时已授权：不弹窗', async () => {
    uniMock.getSetting = vi.fn(({ success }: any) =>
      success({ authSetting: { 'scope.record': true } }),
    )
    uniMock.authorize = vi.fn()
    const ctx = setup()

    ctx.mode.toggleVoiceMode()
    await flushPromises()
    expect(uniMock.showModal).not.toHaveBeenCalled()
    expect(uniMock.authorize).not.toHaveBeenCalled()
  })

  it('未授权按住说话不起录；去授权成功后再次按压正常起录', async () => {
    let granted = false
    uniMock.getSetting = vi.fn(({ success }: any) =>
      success({ authSetting: granted ? { 'scope.record': true } : {} }),
    )
    uniMock.authorize = vi.fn(({ success }: any) => {
      granted = true
      success()
    })
    uniMock.showModal.mockImplementation(({ success }: any) => success({ confirm: true }))
    const ctx = setup()
    ctx.mode.toggleVoiceMode()
    await flushPromises()
    expect(ctx.mode.voiceMode.value).toBe(true)
    expect(recorder.start).not.toHaveBeenCalled()

    // 再次按压：已授权直接起录
    asrTranscript.mockResolvedValueOnce('体检预约')
    ctx.mode.pressVoiceStart(touchAt(100, 300))
    await flushPromises()
    expect(recorder.start).toHaveBeenCalledTimes(1)
    expect(ctx.mode.recording.value).toBe(true)
    expect(ctx.mode.starting.value).toBe(false)

    vi.advanceTimersByTime(1200)
    stopAndEmit('/tmp/ok.mp3')
    ctx.mode.pressVoiceEnd()
    await flushPromises()
    expect(ctx.onSend).toHaveBeenCalledWith('体检预约')
  })

  it('未授权按住说话弹窗期间松手：静默复位，不报错不卡态', async () => {
    uniMock.getSetting = vi.fn(({ success }: any) => success({ authSetting: {} }))
    uniMock.authorize = vi.fn()
    uniMock.showModal.mockImplementation(() => {})
    const ctx = setup()
    ctx.mode.enterVoiceMode()
    await flushPromises()
    uniMock.showModal.mockClear()

    ctx.mode.pressVoiceStart(touchAt(100, 300))
    await flushPromises()
    expect(ctx.mode.recording.value).toBe(false)
    ctx.mode.pressVoiceEnd()
    expect(ctx.mode.starting.value).toBe(false)
    expect(ctx.mode.recording.value).toBe(false)
    expect(recorder.start).not.toHaveBeenCalled()
    expect(uniMock.showToast).not.toHaveBeenCalled()
  })
})
