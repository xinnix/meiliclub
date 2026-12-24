import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createAssistantVoice,
  formatElapsed,
  MAX_RECORD_MS,
  MAX_RECORD_SECONDS,
  MIN_RECORD_MS,
} from './useAssistantVoice'

/**
 * 语音录音/上传/转写状态机单测（点按模式）：
 * 点击开始 → 再点停止 → 上传转写；覆盖过短丢弃/取消/60s 自动停/typing 互斥/授权拒绝/失败提示/计时。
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
let onTranscribed: ReturnType<typeof vi.fn>

/** 模拟点击停止：recorder.stop() 触发 onStop 回调（真实环境为异步回调） */
function stopAndEmit(path = '/tmp/voice.mp3') {
  recorder.stop.mockImplementationOnce(() => recorder.emitStop(path))
}

async function flushPromises() {
  await vi.advanceTimersByTimeAsync(0)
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
  onTranscribed = vi.fn()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('formatElapsed', () => {
  it('秒 → mm:ss，负值/小数归整', () => {
    expect(formatElapsed(0)).toBe('00:00')
    expect(formatElapsed(5)).toBe('00:05')
    expect(formatElapsed(60)).toBe('01:00')
    expect(formatElapsed(59.9)).toBe('00:59')
    expect(formatElapsed(-3)).toBe('00:00')
  })
})

describe('点击开始 / 点击停止录音', () => {
  it('start 起录：mp3、最长 60s，进入 recording 且防重入', () => {
    const voice = createAssistantVoice(onTranscribed)

    expect(voice.start()).toBe(true)
    expect(voice.recording.value).toBe(true)
    expect(recorder.start).toHaveBeenCalledWith({ format: 'mp3', duration: MAX_RECORD_MS })
    expect(voice.start()).toBe(false)
    expect(recorder.start).toHaveBeenCalledTimes(1)
    expect(MAX_RECORD_SECONDS).toBe(60)
  })

  it('停止后上传转写：命中 onTranscribed 并复位 transcribing', async () => {
    asrTranscript.mockResolvedValue('帮我查一下积分')
    const voice = createAssistantVoice(onTranscribed)

    voice.start()
    vi.advanceTimersByTime(MIN_RECORD_MS)
    stopAndEmit('/tmp/a.mp3')
    voice.stop()

    expect(voice.recording.value).toBe(false)
    expect(asrTranscript).toHaveBeenCalledWith('/tmp/a.mp3')
    expect(voice.transcribing.value).toBe(true)

    await flushPromises()
    expect(onTranscribed).toHaveBeenCalledWith('帮我查一下积分')
    expect(voice.transcribing.value).toBe(false)
  })

  it('toggle：空闲起录，录音中停止', () => {
    const voice = createAssistantVoice(onTranscribed)

    voice.toggle()
    expect(voice.recording.value).toBe(true)
    stopAndEmit()
    voice.toggle()
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(voice.recording.value).toBe(false) // stop 后由 onStop 复位，测试 mock 同步触发
  })

  it('录音过短（< 800ms）→ 丢弃并提示「说话时间太短」', async () => {
    const voice = createAssistantVoice(onTranscribed)

    voice.start()
    vi.advanceTimersByTime(300)
    stopAndEmit()
    voice.stop()

    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '说话时间太短' }),
    )
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(onTranscribed).not.toHaveBeenCalled()
  })

  it('满 60s 自动 onStop → 正常转写', async () => {
    asrTranscript.mockResolvedValue('六十秒')
    const voice = createAssistantVoice(onTranscribed)

    voice.start()
    vi.advanceTimersByTime(MAX_RECORD_MS)
    expect(voice.elapsed.value).toBe(MAX_RECORD_SECONDS)
    recorder.emitStop('/tmp/60.mp3')

    await flushPromises()
    expect(asrTranscript).toHaveBeenCalledWith('/tmp/60.mp3')
    expect(onTranscribed).toHaveBeenCalledWith('六十秒')
  })

  it('转写中不可再次起录；空转写结果不回调', async () => {
    asrTranscript.mockResolvedValue('   ')
    const voice = createAssistantVoice(onTranscribed)

    voice.start()
    vi.advanceTimersByTime(MIN_RECORD_MS)
    stopAndEmit()
    voice.stop()
    expect(voice.transcribing.value).toBe(true)
    expect(voice.start()).toBe(false)

    await flushPromises()
    expect(onTranscribed).not.toHaveBeenCalled()
    expect(voice.transcribing.value).toBe(false)
  })
})

describe('取消录音', () => {
  it('cancel → 丢弃不上传并提示「已取消」', async () => {
    const voice = createAssistantVoice(onTranscribed)

    voice.start()
    vi.advanceTimersByTime(2000)
    stopAndEmit()
    voice.cancel()

    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
    expect(voice.recording.value).toBe(false)
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(onTranscribed).not.toHaveBeenCalled()
  })

  it('未录音时 cancel/stop 幂等 no-op', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.cancel()
    voice.stop()
    expect(recorder.stop).not.toHaveBeenCalled()
    expect(uniMock.showToast).not.toHaveBeenCalled()
  })
})

describe('互斥与错误处理', () => {
  it('canRecord 返回 false（typing 中）→ 不起录', () => {
    let busy = true
    const voice = createAssistantVoice(onTranscribed, { canRecord: () => !busy })

    expect(voice.start()).toBe(false)
    expect(voice.recording.value).toBe(false)
    expect(uniMock.getRecorderManager).not.toHaveBeenCalled()

    busy = false
    expect(voice.start()).toBe(true)
  })

  it('录音错误（非授权）→ 复位并提示重试', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.start()
    recorder.emitError('operateRecorder:fail system error')

    expect(voice.recording.value).toBe(false)
    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '录音失败，请重试' }),
    )
  })

  it('授权拒绝 → 弹窗引导设置页，确认后 openSetting', () => {
    uniMock.showModal.mockImplementation(
      ({ success }: { success: (r: { confirm: boolean }) => void }) => {
        success({ confirm: true })
      },
    )
    const voice = createAssistantVoice(onTranscribed)
    voice.start()
    recorder.emitError('start:fail auth deny')

    expect(voice.recording.value).toBe(false)
    expect(uniMock.showModal).toHaveBeenCalledWith(
      expect.objectContaining({ title: '需要录音权限', confirmText: '去设置' }),
    )
    expect(uniMock.openSetting).toHaveBeenCalled()
  })

  it('转写失败 → toast 后端文案并复位 transcribing', async () => {
    asrTranscript.mockRejectedValue(new Error('识别超时，请重试'))
    const voice = createAssistantVoice(onTranscribed)

    voice.start()
    vi.advanceTimersByTime(MIN_RECORD_MS)
    stopAndEmit()
    voice.stop()

    await flushPromises()
    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '识别超时，请重试' }),
    )
    expect(voice.transcribing.value).toBe(false)
    expect(onTranscribed).not.toHaveBeenCalled()
  })
})

describe('录音计时', () => {
  it('每秒递增、封顶 60s；再次起录归零', async () => {
    asrTranscript.mockResolvedValue('')
    const voice = createAssistantVoice(onTranscribed)

    voice.start()
    expect(voice.elapsed.value).toBe(0)
    vi.advanceTimersByTime(3000)
    expect(voice.elapsed.value).toBe(3)

    recorder.emitStop()
    expect(voice.recording.value).toBe(false)
    await flushPromises()

    voice.start()
    expect(voice.elapsed.value).toBe(0)
    vi.advanceTimersByTime(MAX_RECORD_MS + 5000)
    expect(voice.elapsed.value).toBe(MAX_RECORD_SECONDS)
  })
})
