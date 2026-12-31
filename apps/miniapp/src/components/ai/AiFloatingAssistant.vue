<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import AiVoiceOverlay from '@/components/ai/AiVoiceOverlay.vue'
import UiIcon from '@/components/UiIcon.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import {
  currentRoute,
  getCurrentProductSlug,
  syncCurrentRoute,
} from '@/composables/useAssistantSheet'
import { createAssistantVoice } from '@/composables/useAssistantVoice'
import { MC_COLORS } from '@/config/theme'
import { consumeAiFabHint, isAiFabHiddenRoute } from '@/utils/ai-chat-helpers'
import {
  clampAiFabTop,
  computeAiFabBounds,
  isAiTabBarRoute,
  resolveAiFabTop,
} from '@/utils/ai-fab-layout'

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

const FAB_H_RPX = 82
const LONG_PRESS_MS = 350
const DRAG_THRESHOLD_PX = 8
const IDLE_DELAY_MS = 3200
const HINT_DURATION_MS = 3600
const EDGE_MARGIN = 10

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

/** 现场读取系统窗口尺寸：tabBar 页与普通页的 windowHeight 不同，切页/旋转后需重算 */
function readFabMetrics() {
  try {
    const sys = uni.getSystemInfoSync()
    return {
      windowWidth: sys.windowWidth || 390,
      windowHeight: sys.windowHeight || 844,
      statusBarHeight: sys.statusBarHeight,
      safeAreaBottom: sys.safeAreaInsets?.bottom || 0,
    }
  } catch {
    return { windowWidth: 390, windowHeight: 844, statusBarHeight: undefined, safeAreaBottom: 0 }
  }
}

const viewportMetrics = ref(readFabMetrics())
const bounds = computed(() =>
  computeAiFabBounds({
    windowHeight: viewportMetrics.value.windowHeight,
    statusBarHeight: viewportMetrics.value.statusBarHeight,
    safeAreaBottom: viewportMetrics.value.safeAreaBottom,
    isTabBarPage: isAiTabBarRoute(currentRoute.value),
    fabHeight: FAB_H,
  }),
)

/** 路由切换 / 窗口尺寸变化 / 拖动开始前重新读取窗口几何（tabBar 页与普通页的 windowHeight 不同） */
function refreshViewportMetrics() {
  viewportMetrics.value = readFabMetrics()
}

let dragWindowW = viewportMetrics.value.windowWidth

const side = ref<'left' | 'right'>(chat.fabPos.value?.side || 'right')
const topPx = ref<number>(resolveAiFabTop(chat.fabPos.value?.topPx, bounds.value))
const dragLeftPx = ref(0)
const dragging = ref(false)
const idle = ref(false)
const fabVoiceActive = ref(false)
const showHint = ref(false)
const fabElRef = ref<any>(null)

let idleTimer: ReturnType<typeof setTimeout> | null = null
let hintTimer: ReturnType<typeof setTimeout> | null = null
let longPressTimer: ReturnType<typeof setTimeout> | null = null
let boundsRefreshTimer: ReturnType<typeof setTimeout> | null = null
let resizeListening = false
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
    if (!dragging.value && !fabVoiceActive.value && !showHint.value && !panelOpen.value) {
      idle.value = true
    }
  }, IDLE_DELAY_MS)
}

function dismissFabHint() {
  showHint.value = false
  if (hintTimer) {
    clearTimeout(hintTimer)
    hintTimer = null
  }
}

/** 首次进入轻引导气泡：本地存储标记只展示一次，3.6s 自动淡出 */
function maybeShowFabHint() {
  if (fabHidden.value || panelOpen.value || showHint.value) return
  const first = consumeAiFabHint(
    (key) => {
      try {
        return uni.getStorageSync(key)
      } catch {
        return ''
      }
    },
    (key, value) => {
      try {
        uni.setStorageSync(key, value)
      } catch {
        // 存储不可用时静默降级
      }
    },
  )
  if (!first) return
  showHint.value = true
  if (hintTimer) clearTimeout(hintTimer)
  hintTimer = setTimeout(() => {
    hintTimer = null
    showHint.value = false
    resetIdleTimer()
  }, HINT_DURATION_MS)
}

function dismissHintAndOpen() {
  dismissFabHint()
  openChatHalf()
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

/** 轻引导气泡按球的实际侧边定位在球旁 */
const hintStyle = computed(() => {
  const top = Math.max(bounds.value.minTop, topPx.value + 4)
  if (side.value === 'left') {
    return `left: ${EDGE_MARGIN + FAB_W + 10}px; top: ${top}px;`
  }
  return `right: ${EDGE_MARGIN + FAB_W + 10}px; top: ${top}px;`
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

// 权限预检/等待 onStart 期间不显示聆听浮层（仅真正录音或转写中展示）
const voiceOverlayVisible = computed(() => voice.recording.value || voice.transcribing.value)

function openChatHalf() {
  dismissFabHint()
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
  dismissFabHint()
  resetIdleTimer()
  moved = false
  dragging.value = false
  fabVoiceActive.value = false
  // 拖动开始前按当前路由/窗口重新量一次窗口高度（tabBar 页与普通页口径不同），
  // 并把可能已越界的 top 先收敛，避免起点在禁区里
  refreshViewportMetrics()
  topPx.value = clampAiFabTop(topPx.value, bounds.value)
  dragWindowW = viewportMetrics.value.windowWidth
  const pt = getPointerXY(e)
  startX = pt.x
  startY = pt.y
  startTop = topPx.value
  startLeft =
    side.value === 'left' ? EDGE_MARGIN : Math.max(EDGE_MARGIN, dragWindowW - FAB_W - EDGE_MARGIN)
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
    dragLeftPx.value = Math.max(4, Math.min(dragWindowW - FAB_W - 4, startLeft + dx))
    topPx.value = clampAiFabTop(startTop + dy, bounds.value)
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
    side.value = center < dragWindowW / 2 ? 'left' : 'right'
    topPx.value = clampAiFabTop(topPx.value, bounds.value)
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

/** 路由切换 / 窗口尺寸变化后重算边界：布局常驻实例不会因切页重建，需按新页面口径重新收敛 top */
function scheduleBoundsRefresh() {
  nextTick(() => {
    refreshViewportMetrics()
  })
  if (boundsRefreshTimer) clearTimeout(boundsRefreshTimer)
  boundsRefreshTimer = setTimeout(() => {
    boundsRefreshTimer = null
    refreshViewportMetrics()
  }, 80)
}

function onViewportResize() {
  refreshViewportMetrics()
}

watch(currentRoute, scheduleBoundsRefresh)
watch(fabHidden, (isHidden) => {
  if (!isHidden) maybeShowFabHint()
})
watch(bounds, (nextBounds) => {
  topPx.value = clampAiFabTop(topPx.value, nextBounds)
})

onMounted(() => {
  syncCurrentRoute()
  scheduleBoundsRefresh()
  maybeShowFabHint()
  resetIdleTimer()
  try {
    if (typeof uni.onWindowResize === 'function') {
      uni.onWindowResize(onViewportResize)
      resizeListening = true
    }
  } catch {
    // 平台不支持窗口 resize 监听则忽略，拖动开始时会再次现场读取窗口尺寸
  }
})

onUnmounted(() => {
  clearLongPressTimer()
  detachWindowMouse()
  dismissFabHint()
  if (idleTimer) clearTimeout(idleTimer)
  if (boundsRefreshTimer) clearTimeout(boundsRefreshTimer)
  if (resizeListening) {
    try {
      uni.offWindowResize?.(onViewportResize)
    } catch {
      // ignore
    }
  }
  if (voice.recording.value) voice.cancel()
})
</script>

<template>
  <view v-if="!fabHidden" class="aifab-shell" :class="{ 'is-overlay-open': voiceOverlayVisible }">
    <!-- 首次进入轻引导气泡（3.6s 自动淡出，点击直接打开面板） -->
    <view
      v-if="showHint && !panelOpen && !fabVoiceActive"
      class="aifab-hint"
      :class="side === 'left' ? 'is-left' : 'is-right'"
      :style="hintStyle"
      @tap="dismissHintAndOpen"
    >
      <text class="aifab-hint__text">点我聊天 · 长按说话</text>
    </view>

    <!-- 悬浮球：可拖动、松手吸附左右边缘、记忆位置、闲置轻微收边 -->
    <view
      v-if="!panelOpen"
      ref="fabElRef"
      class="aifab"
      :class="{
        'is-left': side === 'left',
        'is-right': side === 'right',
        'is-idle': idle && !dragging && !fabVoiceActive && !showHint,
        'is-dragging': dragging,
        'is-voice': fabVoiceActive && voice.recording.value,
      }"
      :style="fabStyle"
      @click="onFabClick"
      @touchstart="onFabTouchStart"
      @touchmove.stop.prevent="onFabTouchMove"
      @touchend="onFabTouchEnd"
      @touchcancel="onFabTouchEnd"
    >
      <view class="aifab__spark">
        <UiIcon name="spark" :size="28" :color="MC_COLORS.paper" />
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

<style lang="scss" scoped>
.aifab-shell {
  position: relative;
  z-index: 420;
}
/* 全屏聆听浮层激活时抬升外壳堆叠上下文，确保盖住原生 tabbar（z-index 998） */
.aifab-shell.is-overlay-open {
  z-index: 1300;
}
.aifab-hint {
  position: fixed;
  z-index: 419;
  padding: 12rpx 20rpx;
  border-radius: 999rpx;
  background: $mc-cta;
  box-shadow: 0 10rpx 28rpx rgba(42, 42, 46, 0.22);
  animation: aifabHintIn 0.28s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.aifab-hint__text {
  font-size: 24rpx;
  font-weight: 500;
  color: $mc-paper;
  white-space: nowrap;
  line-height: 1.4;
}
@keyframes aifabHintIn {
  from {
    opacity: 0;
    transform: translateY(6rpx);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.aifab {
  position: fixed;
  z-index: 420;
  height: 82rpx;
  padding: 0 24rpx 0 14rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.96);
  border: 1.5rpx solid $mc-lilac-line;
  cursor: pointer;
  box-shadow:
    0 12rpx 32rpx rgba(110, 71, 176, 0.18),
    0 2rpx 8rpx rgba(42, 42, 46, 0.06);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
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
  transform: translateX(18rpx);
  opacity: 0.84;
}
.aifab.is-idle.is-left {
  transform: translateX(-18rpx);
  opacity: 0.84;
}
.aifab.is-dragging {
  transition: none;
  transform: scale(1.04);
  box-shadow: 0 18rpx 40rpx rgba(110, 71, 176, 0.28);
}
.aifab.is-voice {
  transform: scale(1.06);
  border-color: $mc-purple;
}
.aifab__spark {
  width: 54rpx;
  height: 54rpx;
  border-radius: 50%;
  background: linear-gradient(135deg, $mc-purple-light, $mc-purple);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.aifab__label {
  font-size: 25rpx;
  font-weight: 600;
  color: $mc-ink;
  letter-spacing: 0.5rpx;
  line-height: 1;
}
</style>
