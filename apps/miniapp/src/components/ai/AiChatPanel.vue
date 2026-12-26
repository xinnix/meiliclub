<script setup lang="ts">
import type { AssistantSuggestedAction } from '@/api/assistant'
import { computed, nextTick, onUnmounted, ref, watch, watchEffect } from 'vue'
import { formatPrice } from '@/api/mall'
import AiMarkdown from '@/components/ai/AiMarkdown.vue'
import AiVoiceOverlay from '@/components/ai/AiVoiceOverlay.vue'
import AiContentNotice from '@/components/AiContentNotice.vue'
import UiIcon from '@/components/UiIcon.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { createAssistantVoiceMode } from '@/composables/useAssistantVoiceMode'
import { AI_ASSISTANT_DISCLAIMER, AI_CONTENT_BADGE } from '@/config/ai-disclaimer'

/**
 * 问小芬统一对话面板（挂载于 AssistantSheet / 独立全屏页）：
 * - 半屏 76vh ⇄ 全屏深聊无缝切换；全屏左侧历史会话抽屉（今天 / 近 7 天 / 更早）；
 * - 复用用户端同步接口：显示思考动画 + 回复打字机展示，支持停止生成 / 复制 / 重新生成；
 * - 合规标识常驻（AiContentNotice + 每条 AI 气泡「AI生成」徽章）；
 * - 商品上下文、建议动作卡片、知识库参考标注完整保留；
 * - 输入栏语音模式（微信小程序）：按住说话松手直发 / 上滑取消 / 右滑转文字可编辑 + 5 柱声波。
 */
const props = defineProps<{
  /** 独立页模式：常驻全屏、无遮罩、关闭执行返回 */
  standalone?: boolean
}>()

const store = useAssistantChat()
const {
  visible,
  mode,
  drawerOpen,
  messages,
  sending,
  input,
  inputFocus,
  quickQuestions,
  asrAvailable,
  context,
  activeSessionId,
  groupedSessions,
  anchorId,
} = store

const panelVisible = computed(() => (props.standalone ? true : visible.value))
const isFull = computed(() => (props.standalone ? true : mode.value === 'full'))

// ── 顶部安全区 & 微信胶囊按钮适配 ──
const safeMetrics = (() => {
  let statusBarHeight = 0
  let capsuleRightReserve = 0
  let navBarHeight = 44
  try {
    const sys = uni.getSystemInfoSync()
    statusBarHeight = sys.statusBarHeight || 0
    // #ifdef MP-WEIXIN
    const rect = (uni as any).getMenuButtonBoundingClientRect?.()
    if (rect && rect.height > 0 && sys.windowWidth > 0) {
      capsuleRightReserve = Math.ceil(sys.windowWidth - rect.left + 8)
      const gap = Math.max(0, rect.top - statusBarHeight)
      navBarHeight = Math.max(44, rect.height + gap * 2)
    }
    // #endif
  } catch {
    // ignore
  }
  return { statusBarHeight, capsuleRightReserve, navBarHeight }
})()

const statusPadStyle = computed(() =>
  safeMetrics.statusBarHeight ? `height: ${safeMetrics.statusBarHeight}px;` : '',
)

const headerStyle = computed(() => {
  if (!isFull.value) return ''
  const parts: string[] = [`min-height: ${safeMetrics.navBarHeight}px`]
  if (safeMetrics.capsuleRightReserve > 0) {
    parts.push(`padding-right: ${safeMetrics.capsuleRightReserve}px`)
  }
  return parts.join('; ')
})

const drawerStyle = computed(() => {
  if (!safeMetrics.statusBarHeight) return ''
  return `padding-top: ${safeMetrics.statusBarHeight + 12}px;`
})

// ── 键盘弹起动态顶起（adjust-position=false + keyboardheightchange） ──
const kbHeight = ref(0)
function onKb(e: any) {
  kbHeight.value = Number(e?.detail?.height || 0)
}
function onInputBlur() {
  kbHeight.value = 0
  inputFocus.value = false
}

const panelStyle = computed(() => {
  if (!isFull.value && kbHeight.value > 0) {
    return `bottom: ${kbHeight.value}px;`
  }
  return ''
})

const composerWrapStyle = computed(() => {
  if (isFull.value && kbHeight.value > 0) {
    return `padding-bottom: ${kbHeight.value + 8}px;`
  }
  return ''
})

// ── 输入栏语音模式（微信小程序） ──
const toTextBanner = ref(false)
const holdBtnRef = ref<any>(null)
let holdTouchAt = 0
let holdMouseActive = false

function focusInputAgain() {
  inputFocus.value = false
  nextTick(() => {
    inputFocus.value = true
  })
}

const voice = createAssistantVoiceMode({
  isAvailable: () => asrAvailable.value,
  isTyping: () => sending.value,
  onSend: (text) => {
    toTextBanner.value = false
    void store.send(text)
  },
  onToText: (text) => {
    input.value = text
    toTextBanner.value = true
    kbHeight.value = 0
    focusInputAgain()
  },
})

const voiceButtonLabel = computed(() => {
  if (voice.transcribing.value) return '正在识别语音…'
  if (sending.value) return '小芬回复中…'
  if (voice.recording.value) {
    if (voice.gesture.value === 'cancel') return '松手取消发送'
    if (voice.gesture.value === 'to_text') return '松手转文字编辑'
    return '松手直接发送'
  }
  return '按住说话 · 松手直发'
})

function onHoldTouchStart(e: any) {
  holdTouchAt = Date.now()
  voice.pressVoiceStart(e)
}

function onHoldWindowMouseMove(e: MouseEvent) {
  if (!holdMouseActive) return
  voice.pressVoiceMove(e)
}

function onHoldWindowMouseUp(e: MouseEvent) {
  if (!holdMouseActive) return
  holdMouseActive = false
  detachHoldMouse()
  voice.pressVoiceEnd(e)
}

function detachHoldMouse() {
  // #ifdef H5
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onHoldWindowMouseMove)
    window.removeEventListener('mouseup', onHoldWindowMouseUp)
  }
  // #endif
}

function onHoldMouseDown(e: MouseEvent) {
  // #ifdef H5
  if (Date.now() - holdTouchAt < 500) return
  if (e.button !== 0) return
  e.preventDefault()
  holdMouseActive = true
  voice.pressVoiceStart(e)
  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', onHoldWindowMouseMove)
    window.addEventListener('mouseup', onHoldWindowMouseUp)
  }
  // #endif
}

// #ifdef H5
// uni-app H5 的 <uni-view> 不会透传 Vue 层的 @mousedown，直接绑定原生 DOM mousedown
watchEffect((onCleanup) => {
  const raw = holdBtnRef.value
  const el: HTMLElement | null = raw?.$el || (raw instanceof HTMLElement ? raw : null)
  if (!el || typeof el.addEventListener !== 'function') return
  el.addEventListener('mousedown', onHoldMouseDown)
  onCleanup(() => {
    el.removeEventListener('mousedown', onHoldMouseDown)
  })
})
// #endif

function onGlobalTouchMove(e: any) {
  if (voice.recording.value) voice.pressVoiceMove(e)
}
function onGlobalTouchEnd(e: any) {
  if (voice.recording.value) voice.pressVoiceEnd(e)
}

watch(panelVisible, (v) => {
  if (!v) {
    detachHoldMouse()
    holdMouseActive = false
    voice.cancelOnClose()
    toTextBanner.value = false
    kbHeight.value = 0
  } else {
    store.scrollToBottom()
  }
})

watch(input, (val) => {
  if (!val) toTextBanner.value = false
})

onUnmounted(() => {
  detachHoldMouse()
  voice.cancelOnClose()
})

// ── 交互动作 ──
function onMaskTap() {
  if (voice.recording.value) return
  onClose()
}

function onClose() {
  voice.cancelOnClose()
  kbHeight.value = 0
  toTextBanner.value = false
  if (props.standalone) {
    uni.navigateBack({ fail: () => {} })
    return
  }
  store.close()
}

function toggleFullMode() {
  store.setMode(isFull.value ? 'half' : 'full')
}

function onNewChat() {
  voice.cancelOnClose()
  toTextBanner.value = false
  store.createSession()
}

function onSend() {
  if (sending.value || voice.transcribing.value) return
  const val = input.value.trim()
  if (!val) return
  toTextBanner.value = false
  void store.send()
}

function onTapSuggestion(q: string) {
  if (sending.value) return
  void store.send(q)
}

function onCopy(text: string) {
  store.copyText(text, '已复制')
}

function onRetry(msgId: number) {
  if (sending.value) return
  store.retryMessage(msgId)
}

function onAction(action: AssistantSuggestedAction) {
  if (!props.standalone) store.close()
  store.runAction(action)
}

function hasPriorUser(index: number): boolean {
  for (let i = index - 1; i >= 0; i--) {
    if (messages.value[i]?.role === 'user') return true
  }
  return false
}

function showOps(index: number): boolean {
  const m = messages.value[index]
  if (!m || m.role !== 'assistant') return false
  if (m.typing || m.streaming) return false
  return hasPriorUser(index)
}

function onResetChat() {
  store.resetChat()
}

function onOpenHuman() {
  store.openHumanService()
}
</script>

<template>
  <view
    v-if="panelVisible"
    class="db-root"
    :class="{ 'is-full': isFull, 'is-standalone': standalone }"
    @touchmove="onGlobalTouchMove"
    @touchend="onGlobalTouchEnd"
    @touchcancel="onGlobalTouchEnd"
  >
    <!-- 半屏轻遮罩 -->
    <view v-if="!isFull && !standalone" class="db-scrim" @tap="onMaskTap" />

    <!-- 主对话面板（76% 半屏 ⇄ 全屏深聊） -->
    <view class="db-panel" :class="{ 'is-full': isFull }" :style="panelStyle">
      <view v-if="isFull" class="db-status-pad" :style="statusPadStyle" />

      <!-- 半屏顶部轻拖拽条（点击切全屏） -->
      <view v-if="!isFull" class="db-handle-wrap" @tap="toggleFullMode">
        <view class="db-handle" />
      </view>

      <!-- 极简顶栏 -->
      <view class="db-header" :class="{ 'is-full': isFull }" :style="headerStyle">
        <view class="db-header__left">
          <view v-if="standalone" class="db-icon-btn" @tap="onClose">
            <UiIcon name="back" :size="34" color="#2a2a2e" />
          </view>
          <view v-if="isFull" class="db-icon-btn" @tap="store.toggleDrawer(true)">
            <UiIcon name="menu" :size="34" color="#2a2a2e" />
          </view>
          <view class="db-brand">
            <view class="db-avatar">
              <text class="db-avatar__glyph">✦</text>
            </view>
            <view class="db-brand__text">
              <text class="db-name">小芬</text>
              <text class="db-sub">商品、订单、积分的事，问我就行</text>
            </view>
          </view>
        </view>

        <view class="db-header__right">
          <template v-if="standalone">
            <text class="db-head-pill" @tap="onOpenHuman">转人工</text>
            <text class="db-head-pill" @tap="onResetChat">重置</text>
          </template>
          <view class="db-icon-btn" @tap="onNewChat">
            <UiIcon name="plus" :size="32" color="#5c5c64" />
          </view>
          <view v-if="!standalone" class="db-icon-btn" @tap="toggleFullMode">
            <UiIcon :name="isFull ? 'collapse' : 'expand'" :size="30" color="#5c5c64" />
          </view>
          <view v-if="!standalone" class="db-icon-btn" @tap="onClose">
            <UiIcon name="close" :size="32" color="#5c5c64" />
          </view>
        </view>
      </view>

      <!-- AI 生成内容显著标识（合规：常驻，不随消息滚动消失） -->
      <AiContentNotice class="db-ai-notice" :text="AI_ASSISTANT_DISCLAIMER" />

      <!-- 商品上下文（商品详情页拉起时）：紧凑一行 -->
      <view v-if="context" class="db-ctx">
        <image
          v-if="context.coverImage"
          class="db-ctx__img"
          :src="context.coverImage"
          mode="aspectFill"
        />
        <view v-else class="db-ctx__img db-ctx__img--ph">🛍️</view>
        <text class="db-ctx__name">{{ context.name }}</text>
        <text class="db-ctx__price">{{ formatPrice(context.priceFen) }}</text>
      </view>

      <!-- 消息画布 -->
      <scroll-view
        class="db-canvas"
        scroll-y
        :scroll-into-view="anchorId"
        :scroll-with-animation="true"
      >
        <view class="db-canvas__inner">
          <view
            v-for="(m, mi) in messages"
            :id="`db-msg-${m.id}`"
            :key="m.id"
            class="db-msg"
            :class="m.role === 'user' ? 'is-user' : 'is-bot'"
          >
            <!-- 用户气泡 -->
            <view v-if="m.role === 'user'" class="db-bubble-user">
              <text class="db-bubble-user__text" user-select>{{ m.content }}</text>
            </view>

            <!-- 小芬回复块 -->
            <view v-else class="db-bot-block">
              <!-- 等待首包：思考动画 + 进度条 -->
              <view v-if="m.typing && !m.content" class="db-thinking">
                <view class="db-bubble-bot is-thinking">
                  <view class="db-dots">
                    <view class="db-dots__item d1" />
                    <view class="db-dots__item d2" />
                    <view class="db-dots__item d3" />
                  </view>
                  <text class="db-thinking-text">小芬正在思考…</text>
                </view>
                <view class="db-thinking-bar">
                  <view class="db-thinking-bar__inner" />
                </view>
              </view>

              <!-- 正文气泡（轻量 Markdown + 打字机光标） -->
              <view
                v-else-if="m.content || m.stopped"
                class="db-bubble-bot"
                :class="{ 'is-error': m.isError }"
              >
                <view v-if="m.role === 'assistant'" class="db-ai-tag">
                  <text class="db-ai-tag__text">{{ AI_CONTENT_BADGE }}</text>
                </view>
                <AiMarkdown v-if="m.content" :content="m.content" />
                <text v-if="m.streaming" class="db-caret">▍</text>
                <text v-if="m.stopped" class="db-stopped-tag">已停止生成</text>
                <view v-if="m.references?.length" class="db-refs">
                  <view
                    v-for="(r, ri) in m.references"
                    :key="ri"
                    class="db-ref-item"
                    @tap="store.copyReference(r)"
                  >
                    <text user-select>参考：{{ store.refTitle(r) }}</text>
                    <text class="db-ref-copy">复制链接</text>
                  </view>
                </view>
              </view>

              <!-- 建议动作卡片（点击先收起面板再执行） -->
              <view v-if="m.actions?.length && !m.typing && !m.streaming" class="db-actions">
                <view v-for="(a, ai) in m.actions" :key="ai" class="db-act-btn" @tap="onAction(a)">
                  <text class="db-act-btn__text">{{ a.label }}</text>
                  <UiIcon name="chevronRight" :size="22" color="#6e47b0" />
                </view>
              </view>

              <!-- 回复操作条：复制 / 重新生成（或重试） -->
              <view v-if="showOps(mi)" class="db-msg-ops">
                <view v-if="m.content" class="db-op-btn" @tap="onCopy(m.content)">
                  <UiIcon name="copy" :size="24" color="#8a8a92" />
                  <text class="db-op-btn__text">复制</text>
                </view>
                <view class="db-op-btn" :class="{ 'is-disabled': sending }" @tap="onRetry(m.id)">
                  <UiIcon name="refresh" :size="24" color="#8a8a92" />
                  <text class="db-op-btn__text">{{ m.isError ? '重试' : '重新生成' }}</text>
                </view>
              </view>
            </view>
          </view>
          <view id="chat-bottom" class="db-bottom-anchor" />
        </view>
      </scroll-view>

      <!-- 右滑转文字轻提示条 -->
      <view v-if="toTextBanner && !voice.voiceMode.value" class="db-totext-bar">
        <text class="db-totext-bar__text">已转为文字，可微调后发送</text>
        <view class="db-totext-bar__close" @tap="toTextBanner = false">
          <UiIcon name="close" :size="22" color="#6e47b0" />
        </view>
      </view>

      <!-- 底部输入区 -->
      <view class="db-composer-wrap" :style="composerWrapStyle">
        <scroll-view
          v-if="
            quickQuestions.length && !sending && !voice.recording.value && !voice.transcribing.value
          "
          class="db-chips"
          scroll-x
          :show-scrollbar="false"
        >
          <view v-for="(q, i) in quickQuestions" :key="i" class="db-chip" @tap="onTapSuggestion(q)">
            {{ q }}
          </view>
        </scroll-view>

        <view class="db-composer" :class="{ 'is-voice': voice.voiceMode.value }">
          <!-- #ifdef MP-WEIXIN -->
          <view
            v-if="asrAvailable && !voice.voiceMode.value"
            class="db-tool-btn"
            @tap="voice.toggleVoiceMode()"
          >
            <UiIcon name="mic" :size="36" color="#8a8a92" />
          </view>
          <template v-if="asrAvailable && voice.voiceMode.value">
            <view class="db-tool-btn is-active" @tap="voice.exitVoiceMode()">
              <UiIcon name="keyboard" :size="36" color="#1c1c22" />
            </view>
            <view
              ref="holdBtnRef"
              class="db-voice-hold"
              :class="{
                'is-recording': voice.recording.value,
                'is-cancel': voice.recording.value && voice.cancelPending.value,
                'is-totext': voice.recording.value && voice.gesture.value === 'to_text',
                'is-busy': voice.transcribing.value || sending,
              }"
              @touchstart.stop.prevent="onHoldTouchStart"
              @touchmove.stop.prevent="voice.pressVoiceMove"
              @touchend.stop="voice.pressVoiceEnd"
              @touchcancel.stop="voice.pressVoiceEnd"
            >
              <text class="db-voice-hold__text">{{ voiceButtonLabel }}</text>
            </view>
          </template>
          <input
            v-else
            v-model="input"
            class="db-input"
            placeholder-class="db-input__ph"
            type="text"
            placeholder="问问商品、订单、积分…"
            confirm-type="send"
            :focus="inputFocus"
            :disabled="sending || voice.transcribing.value"
            :adjust-position="false"
            @keyboardheightchange="onKb"
            @blur="onInputBlur"
            @confirm="onSend()"
          />
          <!-- #endif -->
          <!-- #ifndef MP-WEIXIN -->
          <input
            v-model="input"
            class="db-input"
            placeholder-class="db-input__ph"
            type="text"
            placeholder="问问商品、订单、积分…"
            confirm-type="send"
            :focus="inputFocus"
            :disabled="sending"
            @blur="onInputBlur"
            @confirm="onSend()"
          />
          <!-- #endif -->

          <view v-if="sending" class="db-stop-btn" @tap="store.stopGeneration()">
            <UiIcon name="stop" :size="22" color="#ffffff" fill />
            <text class="db-stop-btn__text">停止</text>
          </view>
          <view
            v-else-if="!voice.voiceMode.value"
            class="db-send-btn"
            :class="{ 'is-disabled': voice.transcribing.value || !input.trim() }"
            @tap="onSend()"
          >
            <UiIcon name="send" :size="28" color="#ffffff" />
          </view>
        </view>

        <text class="db-ai-foot">内容由 AI 生成，仅供参考</text>
      </view>

      <!-- 全屏左侧历史会话抽屉 -->
      <view v-if="isFull && drawerOpen" class="db-drawer-mask" @tap="store.toggleDrawer(false)">
        <view class="db-drawer" :style="drawerStyle" @tap.stop>
          <view class="db-drawer__head">
            <text class="db-drawer__title">历史对话</text>
            <view class="db-drawer__close" @tap="store.toggleDrawer(false)">
              <UiIcon name="close" :size="30" color="#5c5c64" />
            </view>
          </view>

          <view class="db-drawer__new" @tap="onNewChat">
            <UiIcon name="plus" :size="28" color="#ffffff" />
            <text class="db-drawer__new-text">开启新对话</text>
          </view>

          <scroll-view class="db-drawer__list" scroll-y>
            <view v-if="groupedSessions.length === 0" class="db-drawer__empty">
              <text class="db-drawer__empty-text">暂无历史对话</text>
            </view>
            <view v-for="group in groupedSessions" :key="group.label" class="db-drawer__group">
              <text class="db-drawer__group-label">{{ group.label }}</text>
              <view
                v-for="s in group.items"
                :key="s.id"
                class="db-drawer__item"
                :class="{ 'is-active': s.id === activeSessionId }"
                @tap="store.switchSession(s.id)"
              >
                <view class="db-drawer__item-main">
                  <text class="db-drawer__item-title">{{ s.title }}</text>
                  <text class="db-drawer__item-meta">{{ s.messages.length }} 条消息</text>
                </view>
                <view class="db-drawer__item-del" @tap.stop="store.deleteSession(s.id)">
                  <UiIcon name="trash" :size="26" color="#8a8a92" />
                </view>
              </view>
            </view>
          </scroll-view>
        </view>
      </view>
    </view>

    <!-- 全屏沉浸式语音聆听浮层（按住说话起录后覆盖全屏，松手/取消/转文字后淡出回面板） -->
    <AiVoiceOverlay
      :visible="voice.recording.value || voice.transcribing.value"
      :recording="voice.recording.value"
      :transcribing="voice.transcribing.value"
      :gesture="voice.gesture.value"
      :elapsed-seconds="voice.elapsed.value"
      :simulated="voice.simulated.value"
      @move="onGlobalTouchMove"
      @end="onGlobalTouchEnd"
    />
  </view>
</template>

<style scoped>
.db-root {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 1000;
}
.db-root.is-standalone {
  position: relative;
  width: 100%;
  height: 100vh;
  z-index: 1;
}
.db-scrim {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: rgba(17, 24, 39, 0.36);
  animation: dbFade 0.2s ease-out;
}
.db-panel {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 76vh;
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  background: #ffffff;
  border-radius: 36rpx 36rpx 0 0;
  border-top: 1rpx solid rgba(210, 194, 232, 0.5);
  box-shadow: 0 -12rpx 44rpx rgba(79, 61, 120, 0.14);
  box-sizing: border-box;
  overflow: hidden;
  transition:
    height 0.24s ease,
    border-radius 0.24s ease,
    bottom 0.22s ease-out;
}
.db-panel.is-full {
  top: 0;
  height: 100vh;
  max-height: 100vh;
  border-radius: 0;
  box-shadow: none;
}
@keyframes dbFade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
.db-status-pad {
  flex: none;
  background: #ffffff;
}
.db-handle-wrap {
  flex: none;
  padding: 16rpx 0 6rpx;
  display: flex;
  justify-content: center;
}
.db-handle {
  width: 68rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: rgba(42, 42, 46, 0.14);
}
.db-header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8rpx 20rpx 12rpx;
  background: #ffffff;
  border-bottom: 1rpx solid rgba(210, 194, 232, 0.28);
  box-sizing: border-box;
}
.db-header.is-full {
  padding-top: 8rpx;
  padding-bottom: 10rpx;
}
.db-header__left {
  display: flex;
  align-items: center;
  gap: 4rpx;
  min-width: 0;
  flex: 1;
}
.db-brand {
  display: flex;
  align-items: center;
  gap: 14rpx;
  min-width: 0;
}
.db-avatar {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #eef2d3;
  box-shadow: 0 4rpx 14rpx rgba(122, 138, 40, 0.18);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.db-avatar__glyph {
  font-size: 32rpx;
  color: #55611c;
  line-height: 1;
}
.db-brand__text {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}
.db-name {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
  line-height: 1.2;
}
.db-sub {
  font-size: 21rpx;
  color: #8a8a92;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.db-header__right {
  display: flex;
  align-items: center;
  gap: 4rpx;
  flex: none;
}
.db-icon-btn {
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.db-icon-btn:active {
  background: #f3f0f8;
}
.db-head-pill {
  margin-right: 6rpx;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: rgba(239, 232, 247, 0.7);
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  font-size: 23rpx;
  color: #2a2a2e;
  white-space: nowrap;
}
.db-head-pill:active {
  opacity: 0.7;
}
.db-ai-notice {
  flex-shrink: 0;
  margin: 12rpx 24rpx 8rpx;
}
.db-ctx {
  display: flex;
  align-items: center;
  margin: 0 24rpx 8rpx;
  padding: 12rpx 16rpx;
  background: #f6f5f8;
  border-radius: 16rpx;
  flex-shrink: 0;
}
.db-ctx__img {
  width: 64rpx;
  height: 64rpx;
  border-radius: 10rpx;
  flex-shrink: 0;
}
.db-ctx__img--ph {
  display: flex;
  align-items: center;
  justify-content: center;
  background: #efe8f7;
  font-size: 30rpx;
}
.db-ctx__name {
  flex: 1;
  min-width: 0;
  margin-left: 16rpx;
  font-size: 24rpx;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.db-ctx__price {
  margin-left: 16rpx;
  flex-shrink: 0;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 24rpx;
  font-weight: 600;
  color: #1c1c22;
}

/* ── 消息画布 ── */
.db-canvas {
  flex: 1;
  min-height: 0;
  width: 100%;
  background: #f6f5f8;
}
.db-canvas__inner {
  padding: 20rpx 24rpx 12rpx;
  box-sizing: border-box;
}
.db-bottom-anchor {
  height: 20rpx;
}
.db-msg {
  display: flex;
  margin-bottom: 22rpx;
}
.db-msg.is-user {
  justify-content: flex-end;
}
.db-msg.is-bot {
  justify-content: flex-start;
}
.db-bubble-user {
  max-width: 82%;
  padding: 18rpx 24rpx;
  border-radius: 32rpx;
  border-top-right-radius: 8rpx;
  background: #1c1c22;
  color: #ffffff;
  font-size: 28rpx;
  line-height: 1.6;
  box-sizing: border-box;
  word-break: break-word;
}
.db-bubble-user__text {
  white-space: pre-wrap;
}
.db-bot-block {
  max-width: 92%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.db-bubble-bot {
  max-width: 100%;
  padding: 18rpx 24rpx;
  border-radius: 32rpx;
  border-top-left-radius: 8rpx;
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  font-size: 28rpx;
  line-height: 1.6;
  color: #2a2a2e;
  box-sizing: border-box;
  word-break: break-word;
}
.db-bubble-bot.is-error {
  border-color: rgba(229, 72, 77, 0.4);
  background: #fff8f8;
}
.db-bubble-bot.is-thinking {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 22rpx 26rpx;
}
.db-ai-tag {
  display: inline-flex;
  margin-bottom: 8rpx;
}
.db-ai-tag__text {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  color: #57368e;
  font-size: 22rpx;
  font-weight: 600;
  line-height: 1.5;
}
.db-caret {
  display: inline-block;
  margin-left: 2rpx;
  color: #6e47b0;
  font-size: 26rpx;
  animation: dbCaretBlink 0.9s steps(2, start) infinite;
}
@keyframes dbCaretBlink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0;
  }
}
.db-stopped-tag {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #8a8a92;
}
.db-dots {
  display: flex;
  align-items: center;
  gap: 8rpx;
}
.db-dots__item {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #8a8a92;
  animation: dbBlink 1.2s infinite;
}
.db-dots__item.d2 {
  animation-delay: 0.2s;
}
.db-dots__item.d3 {
  animation-delay: 0.4s;
}
@keyframes dbBlink {
  0%,
  80%,
  100% {
    opacity: 0.3;
  }
  40% {
    opacity: 1;
  }
}
.db-thinking-text {
  font-size: 26rpx;
  color: #5c5c64;
}
.db-thinking {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10rpx;
}
.db-thinking-bar {
  width: 220rpx;
  height: 6rpx;
  border-radius: 999rpx;
  background: rgba(210, 194, 232, 0.4);
  overflow: hidden;
}
.db-thinking-bar__inner {
  width: 40%;
  height: 100%;
  border-radius: 999rpx;
  background: linear-gradient(90deg, #b7a4dc, #6e47b0);
  animation: dbThinkingSlide 1.2s ease-in-out infinite;
}
@keyframes dbThinkingSlide {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(250%);
  }
}
.db-refs {
  margin-top: 10rpx;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.db-ref-item {
  display: flex;
  align-items: center;
  gap: 8rpx;
  font-size: 20rpx;
  color: #999999;
  word-break: break-all;
  line-height: 1.4;
}
.db-ref-copy {
  flex-shrink: 0;
  color: #1d6fe3;
}
.db-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 12rpx;
}
.db-act-btn {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 12rpx 22rpx;
  border-radius: 999rpx;
  background: rgba(239, 232, 247, 0.75);
  border: 1rpx solid rgba(210, 194, 232, 0.55);
}
.db-act-btn:active {
  background: #efe8f7;
}
.db-act-btn__text {
  font-size: 24rpx;
  color: #2a2a2e;
  line-height: 1.2;
}
.db-msg-ops {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-top: 10rpx;
  padding-left: 4rpx;
}
.db-op-btn {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 6rpx 4rpx;
}
.db-op-btn:active {
  opacity: 0.6;
}
.db-op-btn.is-disabled {
  opacity: 0.4;
}
.db-op-btn__text {
  font-size: 22rpx;
  color: #8a8a92;
  line-height: 1.3;
}

/* 右滑转文字提示条 */
.db-totext-bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0 24rpx 8rpx;
  padding: 12rpx 18rpx;
  border-radius: 16rpx;
  background: #f3ecfa;
  border: 1rpx solid rgba(110, 71, 176, 0.24);
}
.db-totext-bar__text {
  font-size: 23rpx;
  color: #57368e;
}
.db-totext-bar__close {
  width: 44rpx;
  height: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* ── 底部输入区 ── */
.db-composer-wrap {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  padding: 12rpx 24rpx calc(env(safe-area-inset-bottom) + 12rpx);
  border-top: 1rpx solid rgba(210, 194, 232, 0.3);
  background: #ffffff;
  box-sizing: border-box;
}
.db-chips {
  width: 100%;
  white-space: nowrap;
  box-sizing: border-box;
}
.db-chip {
  display: inline-block;
  margin-right: 14rpx;
  padding: 10rpx 22rpx;
  font-size: 24rpx;
  color: #2a2a2e;
  background: rgba(239, 232, 247, 0.7);
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  border-radius: 999rpx;
  box-sizing: border-box;
}
.db-chip:active {
  background: #efe8f7;
}
.db-composer {
  display: flex;
  align-items: center;
  gap: 14rpx;
  width: 100%;
}
.db-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 76rpx;
  padding: 0 28rpx;
  background: #f6f5f8;
  border-radius: 999rpx;
  font-size: 28rpx;
  color: #2a2a2e;
  box-sizing: border-box;
}
.db-input__ph {
  color: #8a8a92;
}
.db-tool-btn {
  width: 76rpx;
  height: 76rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f6f5f8;
  border-radius: 999rpx;
  flex-shrink: 0;
}
.db-tool-btn.is-active {
  background: #efe8f7;
}
.db-voice-hold {
  flex: 1;
  min-width: 0;
  height: 76rpx;
  padding: 0 20rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  transition:
    background 0.2s ease,
    opacity 0.2s ease;
}
.db-voice-hold.is-recording {
  background: #57368e;
}
.db-voice-hold.is-cancel {
  background: #b3261e;
}
.db-voice-hold.is-totext {
  background: #6e47b0;
}
.db-voice-hold.is-busy {
  opacity: 0.72;
}
.db-voice-hold__text {
  font-size: 27rpx;
  font-weight: 600;
  color: #ffffff;
  line-height: 1;
}
.db-send-btn {
  width: 76rpx;
  height: 76rpx;
  border-radius: 50%;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition:
    transform 0.2s ease,
    opacity 0.2s ease;
}
.db-send-btn:active {
  transform: scale(0.96);
}
.db-send-btn.is-disabled {
  background: #e6e3ec;
}
.db-stop-btn {
  height: 76rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  flex-shrink: 0;
}
.db-stop-btn:active {
  opacity: 0.85;
}
.db-stop-btn__text {
  font-size: 25rpx;
  font-weight: 600;
  color: #ffffff;
  line-height: 1;
}
.db-ai-foot {
  text-align: center;
  font-size: 20rpx;
  color: #8a8a92;
  line-height: 1.3;
}

/* ── 历史会话抽屉 ── */
.db-drawer-mask {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: rgba(17, 24, 39, 0.36);
  z-index: 20;
  display: flex;
}
.db-drawer {
  width: 76%;
  max-width: 560rpx;
  height: 100%;
  background: #ffffff;
  box-shadow: 12rpx 0 40rpx rgba(79, 61, 120, 0.16);
  display: flex;
  flex-direction: column;
  padding: 0 24rpx 24rpx;
  box-sizing: border-box;
}
.db-drawer__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8rpx 0 16rpx;
  flex: none;
}
.db-drawer__title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
}
.db-drawer__close {
  width: 56rpx;
  height: 56rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.db-drawer__new {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  height: 76rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  margin-bottom: 16rpx;
}
.db-drawer__new:active {
  opacity: 0.85;
}
.db-drawer__new-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #ffffff;
}
.db-drawer__list {
  flex: 1;
  min-height: 0;
}
.db-drawer__empty {
  padding: 48rpx 0;
  text-align: center;
}
.db-drawer__empty-text {
  font-size: 24rpx;
  color: #8a8a92;
}
.db-drawer__group {
  margin-bottom: 16rpx;
}
.db-drawer__group-label {
  display: block;
  padding: 8rpx 4rpx;
  font-size: 21rpx;
  color: #8a8a92;
}
.db-drawer__item {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 16rpx 14rpx;
  border-radius: 18rpx;
  margin-bottom: 6rpx;
}
.db-drawer__item.is-active {
  background: #f3ecfa;
}
.db-drawer__item:active {
  background: #f6f5f8;
}
.db-drawer__item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.db-drawer__item-title {
  font-size: 26rpx;
  color: #2a2a2e;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.db-drawer__item-meta {
  font-size: 20rpx;
  color: #8a8a92;
}
.db-drawer__item-del {
  width: 52rpx;
  height: 52rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
</style>
