import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createAssistantVoice,
  formatElapsed,
  MAX_RECORD_MS,
  MAX_RECORD_SECONDS,
  MIN_RECORD_MS,
  vibrateOnRecordStart,
} from './useAssistantVoice'

/**
 * 语音录音/上传/转写状态机单测（长按模式）：
 * 按下起录 → 松手停止 → 上传转写；覆盖上滑取消/取消按钮/过短丢弃/60s 自动停/typing 互斥/
 * 授权拒绝/失败提示/计时/mouse 事件兼容与防重复触发。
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
  vibrateShort: ReturnType<typeof vi.fn>
  getSetting?: ReturnType<typeof vi.fn>
  authorize?: ReturnType<typeof vi.fn>
}
let onTranscribed: ReturnType<typeof vi.fn>

/** touch 按压事件（mp-weixin / H5 touch） */
function touchAt(clientY: number) {
  return { touches: [{ clientY }] }
}

/** 模拟松手停止：recorder.stop() 触发 onStop 回调（真实环境为异步回调） */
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
    vibrateShort: vi.fn(),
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

describe('按住说话：按下起录 / 松手停止转写', () => {
  it('startHold 起录：mp3、最长 60s，进入 recording 且防重入', () => {
    const voice = createAssistantVoice(onTranscribed)

    expect(voice.startHold(touchAt(300))).toBe(true)
    expect(voice.recording.value).toBe(true)
    expect(recorder.start).toHaveBeenCalledWith({ format: 'mp3', duration: MAX_RECORD_MS })
    expect(voice.startHold(touchAt(300))).toBe(false)
    expect(recorder.start).toHaveBeenCalledTimes(1)
    expect(MAX_RECORD_SECONDS).toBe(60)
  })

  it('松手（endHold）停止并上传转写：命中 onTranscribed 并复位 transcribing', async () => {
    asrTranscript.mockResolvedValue('帮我查一下积分')
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(MIN_RECORD_MS)
    stopAndEmit('/tmp/a.mp3')
    voice.endHold()

    expect(voice.recording.value).toBe(false)
    expect(asrTranscript).toHaveBeenCalledWith('/tmp/a.mp3')
    expect(voice.transcribing.value).toBe(true)

    await flushPromises()
    expect(onTranscribed).toHaveBeenCalledWith('帮我查一下积分', 'send')
    expect(voice.transcribing.value).toBe(false)
  })

  it('未起录时 endHold / moveHold 幂等 no-op', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.moveHold(touchAt(100))
    voice.endHold()
    expect(voice.cancelPending.value).toBe(false)
    expect(recorder.stop).not.toHaveBeenCalled()
  })

  it('重复松手（touch + 合成 mouse）只停止一次，不误报失败', () => {
    asrTranscript.mockResolvedValue('一次')
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(MIN_RECORD_MS)
    stopAndEmit()
    voice.endHold()
    voice.endHold()
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(uniMock.showToast).not.toHaveBeenCalled()
  })

  it('录音过短（< 800ms）→ 丢弃并提示「说话时间太短」', async () => {
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(300)
    stopAndEmit()
    voice.endHold()

    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '说话时间太短' }),
    )
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(onTranscribed).not.toHaveBeenCalled()
  })

  it('满 60s 自动 onStop → 正常转写', async () => {
    asrTranscript.mockResolvedValue('六十秒')
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(MAX_RECORD_MS)
    expect(voice.elapsed.value).toBe(MAX_RECORD_SECONDS)
    recorder.emitStop('/tmp/60.mp3')

    await flushPromises()
    expect(asrTranscript).toHaveBeenCalledWith('/tmp/60.mp3')
    expect(onTranscribed).toHaveBeenCalledWith('六十秒', 'send')
  })

  it('转写中不可再次起录；空转写结果不回调', async () => {
    asrTranscript.mockResolvedValue('   ')
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(MIN_RECORD_MS)
    stopAndEmit()
    voice.endHold()
    expect(voice.transcribing.value).toBe(true)
    expect(voice.startHold(touchAt(300))).toBe(false)

    await flushPromises()
    expect(onTranscribed).not.toHaveBeenCalled()
    expect(voice.transcribing.value).toBe(false)
  })
})

describe('上滑取消与取消按钮', () => {
  it('按住上滑超过 40px → cancelPending，松手丢弃并提示「已取消」', async () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(2000)

    voice.moveHold(touchAt(250))
    expect(voice.cancelPending.value).toBe(true)

    stopAndEmit()
    voice.endHold()
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
    expect(voice.recording.value).toBe(false)
    expect(voice.cancelPending.value).toBe(false)
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(onTranscribed).not.toHaveBeenCalled()
  })

  it('上滑取消态滑回按钮区 → 恢复为不取消，松手正常转写', async () => {
    asrTranscript.mockResolvedValue('正常识别')
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(1000)
    voice.moveHold(touchAt(240))
    expect(voice.cancelPending.value).toBe(true)
    voice.moveHold(touchAt(280))
    expect(voice.cancelPending.value).toBe(false)

    stopAndEmit()
    voice.endHold()
    await flushPromises()
    expect(asrTranscript).toHaveBeenCalled()
    expect(onTranscribed).toHaveBeenCalledWith('正常识别', 'send')
  })

  it('cancel → 丢弃不上传并提示「已取消」', async () => {
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(2000)
    stopAndEmit()
    voice.cancel()

    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
    expect(voice.recording.value).toBe(false)
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(onTranscribed).not.toHaveBeenCalled()
  })

  it('松手已发出停止但 onStop 未回调时点取消 → 仍按取消丢弃，不转写', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(1000)
    // 真实环境 recorder.stop() 后 onStop 异步回调
    recorder.stop.mockImplementationOnce(() => {})
    voice.endHold({ changedTouches: [{ clientY: 300 }] })
    expect(voice.recording.value).toBe(true)

    voice.cancel()
    recorder.emitStop('/tmp/late.mp3')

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

describe('松手坐标兜底（滑出按钮区域/上滑取消）', () => {
  it('未收到 touchmove，仅凭松手位置的 changedTouches 上移超阈值 → 取消', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(1000)

    stopAndEmit()
    voice.endHold({ changedTouches: [{ clientY: 250 }] })

    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
    expect(voice.recording.value).toBe(false)
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(onTranscribed).not.toHaveBeenCalled()
  })

  it('松手落在按钮区域外（同高/下滑/横滑）→ 仍停止录音并转写', async () => {
    asrTranscript.mockResolvedValue('滑出后松手')
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(1000)

    stopAndEmit()
    // 滑出按钮区域（向下偏移、横滑同高）后松手：不构成上滑取消，正常结束
    voice.endHold({ changedTouches: [{ clientY: 340 }] })

    expect(voice.recording.value).toBe(false)
    await flushPromises()
    expect(asrTranscript).toHaveBeenCalled()
    expect(onTranscribed).toHaveBeenCalledWith('滑出后松手', 'send')
  })

  it('moveHold 曾置取消态，但松手位置已滑回按钮区 → 以松手位置为准正常转写', async () => {
    asrTranscript.mockResolvedValue('滑回后松手')
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(1000)
    voice.moveHold(touchAt(250))
    expect(voice.cancelPending.value).toBe(true)

    stopAndEmit()
    voice.endHold({ changedTouches: [{ clientY: 305 }] })

    expect(voice.cancelPending.value).toBe(false)
    await flushPromises()
    expect(onTranscribed).toHaveBeenCalledWith('滑回后松手', 'send')
  })

  it('取消后迟到的松手事件幂等 no-op，不重复 stop 也不转写', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(1000)
    stopAndEmit()
    voice.cancel()
    expect(recorder.stop).toHaveBeenCalledTimes(1)

    voice.endHold({ changedTouches: [{ clientY: 300 }] })
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(asrTranscript).not.toHaveBeenCalled()
  })
})

describe('h5 / mouse 事件兼容', () => {
  it('mouse 事件（无 touches，直接带 clientY）也可起录、上滑取消、松手停止', async () => {
    asrTranscript.mockResolvedValue('鼠标操作')
    const voice = createAssistantVoice(onTranscribed)

    expect(voice.startHold({ clientY: 300 })).toBe(true)
    expect(voice.recording.value).toBe(true)
    vi.advanceTimersByTime(1000)
    voice.moveHold({ clientY: 250 })
    expect(voice.cancelPending.value).toBe(true)
    voice.moveHold({ clientY: 290 })
    expect(voice.cancelPending.value).toBe(false)

    stopAndEmit()
    voice.endHold()
    await flushPromises()
    expect(onTranscribed).toHaveBeenCalledWith('鼠标操作', 'send')
  })

  it('触摸后 500ms 内的合成 mousedown 被忽略（不重复起录）', async () => {
    asrTranscript.mockResolvedValue('触摸转写')
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(1000)
    stopAndEmit()
    voice.endHold()
    await flushPromises()

    // 松手后立刻到来的合成 mousedown 被忽略
    vi.setSystemTime(BASE_TIME + 1000) // 仍在保护窗口内（与上一次松手同一时刻）
    expect(voice.startHold({ clientY: 300 })).toBe(false)
    expect(voice.recording.value).toBe(false)

    // 超过保护窗口后 mouse 正常可用
    vi.advanceTimersByTime(600)
    expect(voice.startHold({ clientY: 300 })).toBe(true)
  })
})

describe('互斥与错误处理', () => {
  it('canRecord 返回 false（typing 中）→ 不起录', () => {
    let busy = true
    const voice = createAssistantVoice(onTranscribed, { canRecord: () => !busy })

    expect(voice.startHold(touchAt(300))).toBe(false)
    expect(voice.recording.value).toBe(false)
    expect(uniMock.getRecorderManager).not.toHaveBeenCalled()

    busy = false
    expect(voice.startHold(touchAt(300))).toBe(true)
  })

  it('录音错误（非授权）→ 复位并提示重试', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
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
    voice.startHold(touchAt(300))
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

    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(MIN_RECORD_MS)
    stopAndEmit()
    voice.endHold()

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

    voice.startHold(touchAt(300))
    expect(voice.elapsed.value).toBe(0)
    vi.advanceTimersByTime(3000)
    expect(voice.elapsed.value).toBe(3)

    recorder.emitStop()
    expect(voice.recording.value).toBe(false)
    await flushPromises()

    voice.startHold(touchAt(300))
    expect(voice.elapsed.value).toBe(0)
    vi.advanceTimersByTime(MAX_RECORD_MS + 5000)
    expect(voice.elapsed.value).toBe(MAX_RECORD_SECONDS)
  })
})

describe('右滑转文字手势', () => {
  it('按住右滑 ≥60px → gesture 变 to_text，松手转写回调 action=to_text', async () => {
    asrTranscript.mockResolvedValue('帮我查一下换季面膜')
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold({ touches: [{ clientX: 100, clientY: 300 }] })
    voice.moveHold({ touches: [{ clientX: 170, clientY: 300 }] })
    expect(voice.gesture.value).toBe('to_text')
    expect(voice.cancelPending.value).toBe(false)

    vi.advanceTimersByTime(1000)
    stopAndEmit()
    voice.endHold()
    await flushPromises()
    expect(onTranscribed).toHaveBeenCalledWith('帮我查一下换季面膜', 'to_text')
    expect(voice.gesture.value).toBe('send')
  })

  it('上滑优先于右滑（同时上移和右移 → cancel）', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold({ touches: [{ clientX: 100, clientY: 300 }] })
    voice.moveHold({ touches: [{ clientX: 180, clientY: 240 }] })
    expect(voice.gesture.value).toBe('cancel')
  })

  it('松手事件坐标兜底右滑（未收到 touchmove）', async () => {
    asrTranscript.mockResolvedValue('松手右滑')
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold({ touches: [{ clientX: 100, clientY: 300 }] })
    vi.advanceTimersByTime(1000)
    stopAndEmit()
    voice.endHold({ changedTouches: [{ clientX: 180, clientY: 300 }] })
    await flushPromises()
    expect(onTranscribed).toHaveBeenCalledWith('松手右滑', 'to_text')
  })
})

describe('h5 本地模拟录音', () => {
  it('simulate 模式使用计时器与 60s 自动停止，不调用 RecorderManager / asr', async () => {
    const voice = createAssistantVoice(onTranscribed, { simulate: true })
    expect(voice.startHold(touchAt(300))).toBe(true)
    expect(voice.simulated.value).toBe(true)
    expect(voice.recording.value).toBe(true)
    expect(uniMock.getRecorderManager).not.toHaveBeenCalled()

    vi.advanceTimersByTime(2000)
    expect(voice.elapsed.value).toBe(2)
    expect(voice.gesture.value).toBe('send')

    // 松手：模拟模式不转写，给小程序提示
    voice.endHold()
    expect(voice.recording.value).toBe(false)
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '语音转文字请在微信小程序中使用' }),
    )
    expect(onTranscribed).not.toHaveBeenCalled()
  })

  it('simulate 模式满 60s 自动结束录音', () => {
    const voice = createAssistantVoice(onTranscribed, { simulate: true })
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(MAX_RECORD_MS)
    expect(voice.recording.value).toBe(false)
    expect(voice.elapsed.value).toBe(MAX_RECORD_SECONDS)
  })

  it('simulate 模式上滑取消 → 提示已取消', () => {
    const voice = createAssistantVoice(onTranscribed, { simulate: true })
    voice.startHold(touchAt(300))
    vi.advanceTimersByTime(1000)
    voice.moveHold(touchAt(240))
    voice.endHold()
    expect(uniMock.showToast).toHaveBeenCalledWith(expect.objectContaining({ title: '已取消' }))
  })
})

describe('起录振动反馈', () => {
  it('起录瞬间振动一次（medium），按住移动与松手不重复振动', () => {
    asrTranscript.mockResolvedValue('振动测试')
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold({ touches: [{ clientX: 100, clientY: 300 }] })
    expect(uniMock.vibrateShort).toHaveBeenCalledTimes(1)
    expect(uniMock.vibrateShort).toHaveBeenCalledWith({ type: 'medium' })

    voice.startHold({ touches: [{ clientX: 100, clientY: 300 }] }) // 重复按下被幂等忽略
    voice.moveHold({ touches: [{ clientX: 140, clientY: 300 }] })
    expect(uniMock.vibrateShort).toHaveBeenCalledTimes(1)

    stopAndEmit()
    voice.endHold()
    expect(uniMock.vibrateShort).toHaveBeenCalledTimes(1)
  })

  it('vibrateShort 抛错或不存在时静默忽略，不阻断起录', () => {
    uniMock.vibrateShort.mockImplementation(() => {
      throw new Error('vibrate unsupported')
    })
    const voice = createAssistantVoice(onTranscribed)
    expect(voice.startHold(touchAt(300))).toBe(true)
    expect(voice.recording.value).toBe(true)
  })

  it('无 uni.vibrateShort 时回退 navigator.vibrate（H5 兜底）', () => {
    const navVibrate = vi.fn()
    vi.stubGlobal('navigator', { vibrate: navVibrate })
    const prev = (uniMock as any).vibrateShort
    ;(uniMock as any).vibrateShort = undefined
    try {
      vibrateOnRecordStart()
      expect(navVibrate).toHaveBeenCalledWith(20)
    } finally {
      ;(uniMock as any).vibrateShort = prev
    }
  })
})

describe('录音权限预检与授权流程', () => {
  it('已授权（scope.record===true）直接起录，不弹任何授权弹窗', async () => {
    uniMock.getSetting = vi.fn(({ success }: any) =>
      success({ authSetting: { 'scope.record': true } }),
    )
    uniMock.authorize = vi.fn()
    const voice = createAssistantVoice(onTranscribed)
    expect(voice.startHold(touchAt(300))).toBe(true)
    await flushPromises()
    expect(recorder.start).toHaveBeenCalledWith({ format: 'mp3', duration: MAX_RECORD_MS })
    expect(voice.recording.value).toBe(true)
    expect(voice.starting.value).toBe(false)
    expect(uniMock.showModal).not.toHaveBeenCalled()
    expect(uniMock.authorize).not.toHaveBeenCalled()
  })

  it('未授权长按不起录；确认去授权→authorize 成功→toast 提示再次按压；再次按压正常起录', async () => {
    let granted = false
    uniMock.getSetting = vi.fn(({ success }: any) =>
      success({ authSetting: granted ? { 'scope.record': true } : {} }),
    )
    uniMock.authorize = vi.fn(({ success }: any) => {
      granted = true
      success()
    })
    uniMock.showModal.mockImplementation(({ success }: any) => success({ confirm: true }))
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    await flushPromises()
    expect(recorder.start).not.toHaveBeenCalled()
    expect(voice.recording.value).toBe(false)
    expect(voice.starting.value).toBe(false)
    expect(uniMock.showModal).toHaveBeenCalledWith(
      expect.objectContaining({ confirmText: '去授权' }),
    )
    expect(uniMock.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'scope.record' }),
    )
    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '已开启麦克风权限，请再次按住说话' }),
    )
    expect(voice.recording.value).toBe(false)

    // 再次按压：已授权直接起录
    uniMock.showToast.mockClear()
    uniMock.showModal.mockClear()
    expect(voice.startHold(touchAt(300))).toBe(true)
    await flushPromises()
    expect(recorder.start).toHaveBeenCalledTimes(1)
    expect(voice.recording.value).toBe(true)
    expect(voice.starting.value).toBe(false)
    expect(uniMock.showModal).not.toHaveBeenCalled()
  })

  it('未授权弹窗期间松手：静默复位、不报错不卡态，后续不自动起录', async () => {
    uniMock.getSetting = vi.fn(({ success }: any) => success({ authSetting: {} }))
    uniMock.authorize = vi.fn(({ success }: any) => success())
    uniMock.showModal.mockImplementation(() => {})
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    await flushPromises()
    expect(voice.starting.value).toBe(true)
    expect(voice.recording.value).toBe(false)
    voice.endHold()
    expect(voice.starting.value).toBe(false)
    expect(voice.recording.value).toBe(false)
    expect(recorder.start).not.toHaveBeenCalled()
    expect(uniMock.showToast).not.toHaveBeenCalled()
  })

  it('authorize 拒绝（此前已拒绝过）→ 引导 openSetting 设置页', async () => {
    uniMock.getSetting = vi.fn(({ success }: any) => success({ authSetting: {} }))
    uniMock.authorize = vi.fn(({ fail }: any) => fail({ errMsg: 'authorize:fail auth deny' }))
    uniMock.showModal
      .mockImplementationOnce(({ success }: any) => success({ confirm: true }))
      .mockImplementationOnce(({ success }: any) => success({ confirm: true }))
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    await flushPromises()
    expect(recorder.start).not.toHaveBeenCalled()
    expect(uniMock.showModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: '需要录音权限', confirmText: '去设置' }),
    )
    expect(uniMock.openSetting).toHaveBeenCalledTimes(1)
  })

  it('隐私授权被拒 → 提示需同意隐私保护指引，不调用 authorize 也不起录', async () => {
    vi.stubGlobal('wx', {
      getPrivacySetting: ({ success }: any) => success({ needAuthorization: true }),
      requirePrivacyAuthorize: ({ fail }: any) =>
        fail({ errMsg: 'privacy permission is not authorized' }),
    })
    uniMock.getSetting = vi.fn(({ success }: any) => success({ authSetting: {} }))
    uniMock.authorize = vi.fn()
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    await flushPromises()
    expect(recorder.start).not.toHaveBeenCalled()
    expect(voice.recording.value).toBe(false)
    expect(uniMock.authorize).not.toHaveBeenCalled()
    expect(uniMock.showModal).toHaveBeenCalledWith(
      expect.objectContaining({ title: '需要同意隐私保护指引' }),
    )
    expect(uniMock.openSetting).not.toHaveBeenCalled()
  })
})

describe('onError 精确分类', () => {
  it('隐私协议未声明（errno 112）→ toast 服务暂不可用 + console.error，不引导 openSetting', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    recorder.emitError(
      'operateRecorder:fail api scope is not declared in the privacy agreement',
      112,
    )
    expect(voice.recording.value).toBe(false)
    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '语音服务暂不可用，请稍后再试' }),
    )
    expect(uniMock.showModal).not.toHaveBeenCalled()
    expect(uniMock.openSetting).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalled()
  })

  it('隐私协议未同意（privacy permission is not authorized）→ 提示隐私保护指引，不误判为 scope 拒绝', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    recorder.emitError('privacy permission is not authorized')
    expect(voice.recording.value).toBe(false)
    expect(uniMock.showModal).toHaveBeenCalledWith(
      expect.objectContaining({ title: '需要同意隐私保护指引' }),
    )
    expect(uniMock.openSetting).not.toHaveBeenCalled()
  })

  it('scope 授权拒绝 → 仍需「需要录音权限」弹窗引导设置页', () => {
    uniMock.showModal.mockImplementation(({ success }: any) => success({ confirm: true }))
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    recorder.emitError('operateRecorder:fail auth deny')
    expect(uniMock.showModal).toHaveBeenCalledWith(
      expect.objectContaining({ title: '需要录音权限', confirmText: '去设置' }),
    )
    expect(uniMock.openSetting).toHaveBeenCalled()
  })

  it('其他错误 → 录音失败，请重试', () => {
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    recorder.emitError('operateRecorder:fail system error')
    expect(uniMock.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '录音失败，请重试' }),
    )
  })
})

describe('onStart 前松手/取消静默复位', () => {
  it('已请求但 onStart 未到，松手静默复位；随后 onStart 静默停掉录音器，onStop 不转写不报错', async () => {
    recorder.autoStart = false
    asrTranscript.mockResolvedValue('不该出现')
    const voice = createAssistantVoice(onTranscribed)

    voice.startHold(touchAt(300))
    expect(recorder.start).toHaveBeenCalledTimes(1)
    expect(voice.starting.value).toBe(true)
    expect(voice.recording.value).toBe(false)

    voice.endHold()
    expect(voice.starting.value).toBe(false)
    expect(voice.recording.value).toBe(false)
    expect(uniMock.showToast).not.toHaveBeenCalled()
    expect(recorder.stop).not.toHaveBeenCalled()

    recorder.emitStart()
    expect(voice.recording.value).toBe(false)
    expect(recorder.stop).toHaveBeenCalledTimes(1)

    recorder.emitStop('/tmp/stale.mp3')
    await flushPromises()
    expect(asrTranscript).not.toHaveBeenCalled()
    expect(onTranscribed).not.toHaveBeenCalled()
    expect(voice.transcribing.value).toBe(false)
    expect(uniMock.showToast).not.toHaveBeenCalled()
  })

  it('onStart 前 cancel 静默复位，不弹已取消 toast，不卡状态', () => {
    recorder.autoStart = false
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    voice.cancel()
    expect(voice.starting.value).toBe(false)
    expect(voice.recording.value).toBe(false)
    expect(uniMock.showToast).not.toHaveBeenCalled()
    recorder.emitStart()
    expect(recorder.stop).toHaveBeenCalledTimes(1)
    expect(voice.recording.value).toBe(false)
  })

  it('onStart 正常到达后才进入录音态并开始计时，振动一次', () => {
    recorder.autoStart = false
    const voice = createAssistantVoice(onTranscribed)
    voice.startHold(touchAt(300))
    expect(voice.recording.value).toBe(false)
    expect(uniMock.vibrateShort).not.toHaveBeenCalled()
    recorder.emitStart()
    expect(voice.recording.value).toBe(true)
    expect(voice.starting.value).toBe(false)
    expect(uniMock.vibrateShort).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2000)
    expect(voice.elapsed.value).toBe(2)
  })
})
