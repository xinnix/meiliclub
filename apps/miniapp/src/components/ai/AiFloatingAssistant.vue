<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watchEffect } from 'vue'
import AiVoiceOverlay from '@/components/ai/AiVoiceOverlay.vue'
import UiIcon from '@/components/UiIcon.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import {
  currentRoute,
  getCurrentProductSlug,
  syncCurrentRoute,
} from '@/composables/useAssistantSheet'
import { createAssistantVoice } from '@/composables/useAssistantVoice'
import { isAiFabHiddenRoute } from '@/utils/ai-chat-helpers'

/**
 * 全站可拖拽贴边「✦ 小芬」悬浮球（挂载于 layouts/default.vue，替换旧底部问一问条）：
 * - 拖拽超过 8px 进入拖动，松手吸附左右边缘并记忆位置（存储 assistantFabPos）；
 * - 闲置 3.2s 轻微收边；单击打开 76% 半屏对话面板（商品详情页自动带 slug 上下文）；
 * - 长按 ≥350ms 进入全屏语音浮层：按住说话，松手直发 / 上滑取消 / 右滑转文字编辑（5 柱声波 + 60s 上限）；
 * - 独立对话页（pages/assistant）与登录页自动隐藏。
 */
const chat = useAssistantChat()
const { visible: panelOpen, sending } = chat

// 注意：不要命名为 hidden / visible 等 WXML 内建属性名——uni-app 的 mp-weixin 编译器会吞掉同名 setup 绑定
const fabHidden = computed(() => isAiFabHiddenRoute(currentRoute.value))

const FAB_H_RPX = 84
const LONG_PRESS_MS = 350
const DRAG_THRESHOLD_PX = 8
const IDLE_DELAY_MS = 3200

const viewport = (() => {
  let w = 390
  let h = 844
  let topSafe = 76
  let bottomSafe = 0
  try {
    const sys = uni.getSystemInfoSync()
    w = sys.windowWidth || 390
    h = sys.windowHeight || 844
    topSafe = (sys.statusBarHeight || 20) + 56
    bottomSafe = sys.safeAreaInsets?.bottom || 0
  } catch {
    // ignore
  }
  return { w, h, topSafe, bottomSafe }
})()

const FAB_W = (() => {
  try {
    return Math.round(uni.upx2px(164)) || 82
  } catch {
    return 82
  }
})()
const FAB_H = (() => {
  try {
    return Math.round(uni.upx2px(FAB_H_RPX)) || 42
  } catch {
    return 42
  }
})()
const EDGE_MARGIN = 10

const minTop = viewport.topSafe
const maxTop = Math.max(minTop + 40, viewport.h - viewport.bottomSafe - FAB_H - 80)
const defaultTop = Math.max(minTop, Math.min(maxTop, viewport.h - viewport.bottomSafe - 168))

function clampTop(val: number): number {
  return Math.max(minTop, Math.min(maxTop, Math.round(val)))
}

const side = ref<'left' | 'right'>(chat.fabPos.value?.side || 'right')
const topPx = ref<number>(chat.fabPos.value ? clampTop(chat.fabPos.value.topPx) : defaultTop)
const dragLeftPx = ref(0)
const dragging = ref(false)
const idle = ref(false)
const fabVoiceActive = ref(false)
const fabElRef = ref<any>(null)

let idleTimer: ReturnType<typeof setTimeout> | null = null
let longPressTimer: ReturnType<typeof setTimeout> | null = null
let startX = 0
let startY = 0
let startLeft = 0
let startTop = 0
let moved = false
let lastTouchAt = 0
let mousePressed = false
let suppressNextClick = false

function resetIdleTimer() {
  idle.value = false
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (!dragging.value && !fabVoiceActive.value && !panelOpen.value) {
      idle.value = true
    }
  }, IDLE_DELAY_MS)
}

function clearLongPressTimer() {
  if (longPressTimer) {
    clearTimeout(longPressTimer)
    longPressTimer = null
  }
}

const fabStyle = computed(() => {
  if (dragging.value) {
    return `left: ${dragLeftPx.value}px; top: ${topPx.value}px;`
  }
  if (side.value === 'left') {
    return `left: ${EDGE_MARGIN}px; top: ${topPx.value}px;`
  }
  return `right: ${EDGE_MARGIN}px; top: ${topPx.value}px;`
})

// ── 长按长按语音状态机（松手直发 / 上滑取消 / 右滑转文字编辑） ──
const voice = createAssistantVoice(
  (text, action) => {
    const slug = getCurrentProductSlug()
    if (action === 'to_text') {
      chat.input.value = text
      void chat.openWithIntent({ slug }).then(() => {
        chat.inputFocus.value = false
        nextTick(() => {
          chat.inputFocus.value = true
        })
      })
      return
    }
    void chat.openWithIntent({ slug }).then(() => chat.send(text))
  },
  { canRecord: () => !sending.value },
)

const voiceOverlayVisible = computed(
  () => fabVoiceActive.value || voice.recording.value || voice.transcribing.value,
)

function openChatHalf() {
  void chat.openWithIntent({ slug: getCurrentProductSlug() })
}

function getPointerXY(e: any) {
  const pt = e?.touches?.[0] || e?.changedTouches?.[0] || e
  return {
    x: typeof pt?.clientX === 'number' ? pt.clientX : 0,
    y: typeof pt?.clientY === 'number' ? pt.clientY : 0,
  }
}

function beginFabPress(e: any) {
  resetIdleTimer()
  moved = false
  dragging.value = false
  fabVoiceActive.value = false
  const pt = getPointerXY(e)
  startX = pt.x
  startY = pt.y
  startTop = topPx.value
  startLeft =
    side.value === 'left' ? EDGE_MARGIN : Math.max(EDGE_MARGIN, viewport.w - FAB_W - EDGE_MARGIN)
  dragLeftPx.value = startLeft

  clearLongPressTimer()
  longPressTimer = setTimeout(() => {
    if (moved || dragging.value) return
    if (sending.value) return
    const ok = voice.startHold({ clientX: startX, clientY: startY })
    if (ok) fabVoiceActive.value = true
  }, LONG_PRESS_MS)
}

function moveFabPress(e: any) {
  if (fabVoiceActive.value) {
    voice.moveHold(e)
    return
  }
  const pt = getPointerXY(e)
  const dx = pt.x - startX
  const dy = pt.y - startY
  if (!moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
    moved = true
    dragging.value = true
    clearLongPressTimer()
  }
  if (dragging.value) {
    dragLeftPx.value = Math.max(4, Math.min(viewport.w - FAB_W - 4, startLeft + dx))
    topPx.value = clampTop(startTop + dy)
  }
}

function finishFabPress(e: any, openOnTap: boolean) {
  clearLongPressTimer()

  if (fabVoiceActive.value) {
    fabVoiceActive.value = false
    suppressNextClick = true
    voice.endHold(e)
    resetIdleTimer()
    return
  }

  if (dragging.value) {
    dragging.value = false
    suppressNextClick = true
    const center = dragLeftPx.value + FAB_W / 2
    side.value = center < viewport.w / 2 ? 'left' : 'right'
    topPx.value = clampTop(topPx.value)
    chat.saveFabPos({ side: side.value, topPx: topPx.value })
    resetIdleTimer()
    return
  }

  if (!moved && openOnTap) {
    suppressNextClick = true
    openChatHalf()
  }
  resetIdleTimer()
}

function onFabTouchStart(e: any) {
  lastTouchAt = Date.now()
  beginFabPress(e)
}

function onFabTouchMove(e: any) {
  moveFabPress(e)
}

function onFabTouchEnd(e: any) {
  lastTouchAt = Date.now()
  finishFabPress(e, true)
}

/** 语音浮层上的手势只转交语音状态机，避免浮层存续期间误触打开面板 */
function onOverlayTouchMove(e: any) {
  if (fabVoiceActive.value || voice.recording.value) moveFabPress(e)
}

function onOverlayTouchEnd(e: any) {
  if (fabVoiceActive.value || voice.recording.value) finishFabPress(e, false)
}

// ── H5 桌面/浏览器鼠标按住兜底（单击、拖动及长按 ≥350ms 语音浮层） ──
function onWindowMouseMove(e: MouseEvent) {
  if (!mousePressed) return
  moveFabPress(e)
}

function onWindowMouseUp(e: MouseEvent) {
  if (!mousePressed) return
  mousePressed = false
  detachWindowMouse()
  finishFabPress(e, true)
}

function detachWindowMouse() {
  // #ifdef H5
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onWindowMouseMove)
    window.removeEventListener('mouseup', onWindowMouseUp)
  }
  // #endif
}

function onFabMouseDown(e: MouseEvent) {
  // #ifdef H5
  if (Date.now() - lastTouchAt < 500) return
  if (e.button !== 0) return
  mousePressed = true
  beginFabPress(e)
  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', onWindowMouseMove)
    window.addEventListener('mouseup', onWindowMouseUp)
  }
  // #endif
}

// #ifdef H5
// uni-app H5 的 <uni-view> 不会透传 Vue 层的 @mousedown，直接绑定原生 DOM mousedown
watchEffect((onCleanup) => {
  const raw = fabElRef.value
  const el: HTMLElement | null = raw?.$el || (raw instanceof HTMLElement ? raw : null)
  if (!el || typeof el.addEventListener !== 'function') return
  el.addEventListener('mousedown', onFabMouseDown)
  onCleanup(() => {
    el.removeEventListener('mousedown', onFabMouseDown)
  })
})
// #endif

function onFabClick() {
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  if (Date.now() - lastTouchAt < 500) return
  if (dragging.value) return
  openChatHalf()
}

onMounted(() => {
  syncCurrentRoute()
  resetIdleTimer()
})

onUnmounted(() => {
  clearLongPressTimer()
  detachWindowMouse()
  if (idleTimer) clearTimeout(idleTimer)
  if (voice.recording.value) voice.cancel()
})
</script>

<template>
  <view v-if="!fabHidden" class="aifab-shell" :class="{ 'is-overlay-open': voiceOverlayVisible }">
    <!-- 悬浮球：可拖动、松手吸附左右边缘、记忆位置、闲置轻微收边 -->
    <view
      v-if="!panelOpen"
      ref="fabElRef"
      class="aifab"
      :class="{
        'is-left': side === 'left',
        'is-right': side === 'right',
        'is-idle': idle && !dragging && !fabVoiceActive,
        'is-dragging': dragging,
        'is-voice': fabVoiceActive,
      }"
      :style="fabStyle"
      @click="onFabClick"
      @touchstart="onFabTouchStart"
      @touchmove.stop.prevent="onFabTouchMove"
      @touchend="onFabTouchEnd"
      @touchcancel="onFabTouchEnd"
    >
      <view class="aifab__spark">
        <UiIcon name="spark" :size="26" color="#FFFFFF" />
      </view>
      <text class="aifab__label">小芬</text>
    </view>

    <!-- 长按悬浮球触发的全屏沉浸语音聆听浮层（松手/取消/转文字后淡出回半屏面板） -->
    <AiVoiceOverlay
      :visible="voiceOverlayVisible"
      :recording="voice.recording.value"
      :transcribing="voice.transcribing.value"
      :gesture="voice.gesture.value"
      :elapsed-seconds="voice.elapsed.value"
      :simulated="voice.simulated.value"
      @move="onOverlayTouchMove"
      @end="onOverlayTouchEnd"
    />
  </view>
</template>

<style scoped>
.aifab-shell {
  position: relative;
  z-index: 420;
}
/* 全屏聆听浮层激活时抬升外壳堆叠上下文，确保盖住原生 tabbar（z-index 998） */
.aifab-shell.is-overlay-open {
  z-index: 1300;
}
.aifab {
  position: fixed;
  z-index: 420;
  height: 84rpx;
  padding: 0 24rpx 0 14rpx;
  border-radius: 999rpx;
  background: linear-gradient(135deg, #8b64c4, #6e47b0);
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  box-shadow: 0 12rpx 32rpx rgba(110, 71, 176, 0.28);
  display: inline-flex;
  align-items: center;
  gap: 10rpx;
  box-sizing: border-box;
  transition:
    transform 0.28s ease,
    opacity 0.28s ease;
  user-select: none;
}
.aifab.is-idle.is-right {
  transform: translateX(14rpx);
  opacity: 0.84;
}
.aifab.is-idle.is-left {
  transform: translateX(-14rpx);
  opacity: 0.84;
}
.aifab.is-dragging {
  transition: none;
  transform: scale(1.04);
  box-shadow: 0 18rpx 40rpx rgba(110, 71, 176, 0.34);
}
.aifab.is-voice {
  transform: scale(1.06);
  box-shadow:
    0 0 0 4rpx rgba(239, 232, 247, 0.9),
    0 12rpx 32rpx rgba(110, 71, 176, 0.34);
}
.aifab:active {
  opacity: 0.92;
}
.aifab__spark {
  width: 54rpx;
  height: 54rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.2);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.aifab__label {
  font-size: 25rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 0.5rpx;
  line-height: 1;
}
</style>
