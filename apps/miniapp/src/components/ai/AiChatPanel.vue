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
import { resolveWelcomeGreeting } from '@/utils/ai-chat-helpers'

/**
 * 问小芬统一对话面板（挂载于 AssistantSheet / 独立全屏页）：
 * - 半屏 76vh ⇄ 全屏深聊无缝切换；全屏左侧历史会话抽屉（今天 / 近 7 天 / 更早）；
 * - 复用用户端同步接口：显示思考动画 + 回复打字机展示，支持停止生成 / 复制 / 重新生成；
 * - 空会话展示空态欢迎页（问候语 + 3 条推荐提问 + 语音轻引导），发出首条消息自动收起；
 * - 合规标识常驻（AiContentNotice + 每条 AI 气泡「AI生成」徽章 + 底部免责声明）；
 * - 商品上下文、建议动作卡片、知识库参考标注完整保留；
 * - 输入栏语音模式（微信小程序）：按住说话松手直发 / 上滑取消 / 右滑转文字可编辑。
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
  welcome,
  welcomeSuggestions,
} = store

const panelVisible = computed(() => (props.standalone ? true : visible.value))
const isFull = computed(() => (props.standalone ? true : mode.value === 'full'))
const emptyGreeting = computed(() => resolveWelcomeGreeting(welcome.value))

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

let voicePlatformSupported = false
// #ifdef MP-WEIXIN
voicePlatformSupported = true
// #endif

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

/** 空态语音轻引导：仅微信小程序且 ASR 可用时展示 */
const voiceHintVisible = computed(
  () => voicePlatformSupported && asrAvailable.value && !voice.voiceMode.value,
)

function onQuickEnterVoice() {
  kbHeight.value = 0
  toTextBanner.value = false
  voice.enterVoiceMode()
}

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
            <UiIcon name="back" :size="34" color="#1f2329" />
          </view>
          <view v-if="isFull" class="db-icon-btn" @tap="store.toggleDrawer(true)">
            <UiIcon name="menu" :size="36" color="#1f2329" />
          </view>
          <view class="db-brand">
            <view class="db-avatar">
              <UiIcon name="spark" :size="28" color="#FFFFFF" />
            </view>
            <text class="db-name">小芬</text>
            <view class="db-role-pill">
              <text class="db-role-pill__text">智能助手</text>
            </view>
          </view>
        </view>

        <view class="db-header__right">
          <template v-if="standalone">
            <text class="db-head-pill" @tap="onOpenHuman">转人工</text>
            <text class="db-head-pill" @tap="onResetChat">重置</text>
          </template>
          <view class="db-icon-btn" @tap="onNewChat">
            <UiIcon name="plus" :size="34" color="#3B3E4A" />
          </view>
          <view v-if="!standalone" class="db-icon-btn" @tap="toggleFullMode">
            <UiIcon :name="isFull ? 'collapse' : 'expand'" :size="32" color="#3B3E4A" />
          </view>
          <view v-if="!standalone" class="db-icon-btn" @tap="onClose">
            <UiIcon name="close" :size="34" color="#6B7280" />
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
          <!-- 空态：欢迎语 + 3 条推荐提问卡 + 语音轻引导（发出首条消息收起） -->
          <view v-if="messages.length === 0" class="db-empty">
            <view class="db-empty__emblem">
              <UiIcon name="spark" :size="48" color="#6E4BC4" />
            </view>
            <text class="db-empty__title">你好，我是小芬</text>
            <text class="db-empty__sub">{{ emptyGreeting }}</text>

            <view v-if="welcomeSuggestions.length" class="db-suggests">
              <view
                v-for="(q, qi) in welcomeSuggestions"
                :key="qi"
                class="db-suggest"
                @tap="onTapSuggestion(q)"
              >
                <text class="db-suggest__text">{{ q }}</text>
                <UiIcon name="chevronRight" :size="26" color="#9CA3AF" />
              </view>
            </view>

            <view v-if="voiceHintVisible" class="db-empty__voice-hint" @tap="onQuickEnterVoice">
              <UiIcon name="mic" :size="26" color="#6E4BC4" />
              <text class="db-empty__voice-text">试试点左下角话筒，按住直接开口问我</text>
            </view>
          </view>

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
              <!-- 等待首包：思考中三点动画 -->
              <view v-if="m.typing && !m.content" class="db-bubble-bot is-thinking">
                <view class="db-dots">
                  <view class="db-dots__item d1" />
                  <view class="db-dots__item d2" />
                  <view class="db-dots__item d3" />
                </view>
                <text class="db-thinking-text">小芬正在思考…</text>
              </view>

              <!-- 正文气泡（轻量 Markdown + 打字机光标 + AI生成标签） -->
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
                  <UiIcon name="chevronRight" :size="22" color="#6E4BC4" />
                </view>
              </view>

              <!-- 回复操作条：复制 / 重新生成（或重试） -->
              <view v-if="showOps(mi)" class="db-msg-ops">
                <view v-if="m.content" class="db-op-btn" @tap="onCopy(m.content)">
                  <UiIcon name="copy" :size="24" color="#86909C" />
                  <text class="db-op-btn__text">复制</text>
                </view>
                <view class="db-op-btn" :class="{ 'is-disabled': sending }" @tap="onRetry(m.id)">
                  <UiIcon name="refresh" :size="24" color="#86909C" />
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
          <UiIcon name="close" :size="22" color="#6E4BC4" />
        </view>
      </view>

      <!-- 底部输入区 -->
      <view class="db-composer-wrap" :style="composerWrapStyle">
        <scroll-view
          v-if="
            messages.length > 0 &&
            quickQuestions.length &&
            !sending &&
            !voice.recording.value &&
            !voice.transcribing.value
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
            <UiIcon name="mic" :size="36" color="#4E5969" />
          </view>
          <template v-if="asrAvailable && voice.voiceMode.value">
            <view class="db-tool-btn is-active" @tap="voice.exitVoiceMode()">
              <UiIcon name="keyboard" :size="36" color="#4E5969" />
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
              <UiIcon name="close" :size="32" color="#6B7280" />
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
                  <UiIcon name="trash" :size="26" color="#9CA3AF" />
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
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Helvetica Neue', sans-serif;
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
  background: rgba(17, 24, 39, 0.34);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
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
  box-shadow: 0 -16rpx 56rpx rgba(17, 24, 39, 0.12);
  box-sizing: border-box;
  overflow: hidden;
  transition:
    height 0.24s cubic-bezier(0.2, 0.8, 0.2, 1),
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
  background: #e2e4ec;
}
.db-header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10rpx 24rpx 18rpx;
  background: #ffffff;
  border-bottom: 1rpx solid #f0f1f6;
  box-sizing: border-box;
}
.db-header.is-full {
  padding-top: 8rpx;
  padding-bottom: 12rpx;
}
.db-header__left {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
  flex: 1;
}
.db-brand {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}
.db-avatar {
  width: 52rpx;
  height: 52rpx;
  border-radius: 50%;
  background: linear-gradient(135deg, #7c5ce0, #6e4bc4);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  box-shadow: 0 4rpx 14rpx rgba(110, 75, 196, 0.28);
}
.db-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #161823;
  flex: none;
}
.db-role-pill {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: #f4f0fc;
  border: 1rpx solid #e4dbf9;
  max-width: 240rpx;
  overflow: hidden;
}
.db-role-pill__text {
  font-size: 20rpx;
  font-weight: 500;
  color: #6e4bc4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: block;
}
.db-header__right {
  display: flex;
  align-items: center;
  gap: 6rpx;
  flex: none;
}
.db-icon-btn {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.db-icon-btn:active {
  background: #f3f4f8;
}
.db-head-pill {
  margin-right: 6rpx;
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #f4f0fc;
  border: 1rpx solid #e4dbf9;
  font-size: 22rpx;
  font-weight: 500;
  color: #6e4bc4;
  line-height: 1.3;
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
  background: #f4f0fc;
  border: 1rpx solid #e6defa;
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
  background: #e6defa;
  font-size: 30rpx;
}
.db-ctx__name {
  flex: 1;
  min-width: 0;
  margin-left: 16rpx;
  font-size: 24rpx;
  color: #1f2329;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.db-ctx__price {
  margin-left: 16rpx;
  flex-shrink: 0;
  font-size: 24rpx;
  font-weight: 600;
  color: #6e4bc4;
}

/* ── 消息画布 ── */
.db-canvas {
  flex: 1;
  min-height: 0;
  width: 100%;
  background: #fafbfd;
}
.db-canvas__inner {
  padding: 24rpx 28rpx 16rpx;
  box-sizing: border-box;
}
.db-bottom-anchor {
  height: 24rpx;
}

/* ── 空态欢迎与 3 条推荐提问卡 ── */
.db-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 42rpx 12rpx 20rpx;
}
.db-empty__emblem {
  width: 96rpx;
  height: 96rpx;
  border-radius: 30rpx;
  background: #f4f0fc;
  border: 1rpx solid #e6defa;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 20rpx;
}
.db-empty__title {
  font-size: 36rpx;
  font-weight: 600;
  color: #161823;
}
.db-empty__sub {
  margin-top: 12rpx;
  font-size: 25rpx;
  line-height: 1.55;
  color: #6b7280;
  text-align: center;
  max-width: 560rpx;
}
.db-suggests {
  width: 100%;
  margin-top: 34rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.db-suggest {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 24rpx 28rpx;
  background: #ffffff;
  border: 1rpx solid #eceef4;
  border-radius: 24rpx;
  box-shadow: 0 4rpx 16rpx rgba(17, 24, 39, 0.03);
}
.db-suggest:active {
  background: #f6f3fd;
  border-color: #dfd6f6;
}
.db-suggest__text {
  flex: 1;
  font-size: 26rpx;
  color: #1f2329;
  font-weight: 500;
  line-height: 1.4;
}
.db-empty__voice-hint {
  margin-top: 26rpx;
  padding: 12rpx 22rpx;
  border-radius: 999rpx;
  background: #f4f0fc;
  border: 1rpx solid #e4dbf9;
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
}
.db-empty__voice-hint:active {
  background: #ebe3fa;
}
.db-empty__voice-text {
  font-size: 22rpx;
  color: #5b38b2;
  font-weight: 500;
}

/* ── 消息气泡 ── */
.db-msg {
  display: flex;
  flex-direction: column;
  margin-bottom: 24rpx;
}
.db-msg.is-user {
  align-items: flex-end;
}
.db-msg.is-bot {
  align-items: flex-start;
}
.db-bubble-user {
  max-width: 82%;
  padding: 20rpx 26rpx;
  border-radius: 28rpx 28rpx 8rpx 28rpx;
  background: #6e4bc4;
  color: #ffffff;
  box-shadow: 0 6rpx 18rpx rgba(110, 75, 196, 0.2);
  box-sizing: border-box;
  word-break: break-word;
}
.db-bubble-user__text {
  font-size: 27rpx;
  line-height: 1.55;
  white-space: pre-wrap;
}
.db-bot-block {
  width: 100%;
  max-width: 96%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.db-bubble-bot {
  width: 100%;
  padding: 22rpx 26rpx;
  border-radius: 8rpx 28rpx 28rpx 28rpx;
  background: #ffffff;
  border: 1rpx solid #eceef4;
  box-shadow: 0 4rpx 14rpx rgba(17, 24, 39, 0.03);
  font-size: 27rpx;
  line-height: 1.62;
  color: #1f2329;
  box-sizing: border-box;
  word-break: break-word;
}
.db-bubble-bot.is-thinking {
  width: auto;
  display: inline-flex;
  align-items: center;
  gap: 14rpx;
  padding: 18rpx 24rpx;
}
.db-bubble-bot.is-error {
  background: #fff5f5;
  border-color: #fecaca;
}
.db-ai-tag {
  display: inline-flex;
  margin-bottom: 8rpx;
}
.db-ai-tag__text {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #f4f0fc;
  border: 1rpx solid #e6defa;
  color: #6e4bc4;
  font-size: 22rpx;
  font-weight: 600;
  line-height: 1.5;
}
.db-caret {
  display: inline-block;
  margin-left: 2rpx;
  color: #6e4bc4;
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
  display: inline-block;
  margin-top: 10rpx;
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  background: #f3f4f6;
  font-size: 21rpx;
  color: #86909c;
}
.db-dots {
  display: flex;
  align-items: center;
  gap: 8rpx;
}
.db-dots__item {
  width: 10rpx;
  height: 10rpx;
  border-radius: 50%;
  background: #6e4bc4;
  animation: dbBounce 1.1s ease-in-out infinite;
}
.db-dots__item.d2 {
  animation-delay: 0.16s;
}
.db-dots__item.d3 {
  animation-delay: 0.32s;
}
@keyframes dbBounce {
  0%,
  80%,
  100% {
    transform: scale(0.65);
    opacity: 0.45;
  }
  40% {
    transform: scale(1);
    opacity: 1;
  }
}
.db-thinking-text {
  font-size: 24rpx;
  color: #6b7280;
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
  color: #9ca3af;
  word-break: break-all;
  line-height: 1.4;
}
.db-ref-copy {
  flex-shrink: 0;
  color: #6e4bc4;
}
.db-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 14rpx;
}
.db-act-btn {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 14rpx 24rpx;
  border-radius: 999rpx;
  background: #f4f0fc;
  border: 1rpx solid #ddd3f8;
}
.db-act-btn:active {
  background: #ebe3fa;
}
.db-act-btn__text {
  font-size: 24rpx;
  font-weight: 500;
  color: #6e4bc4;
  line-height: 1;
}
.db-msg-ops {
  display: flex;
  align-items: center;
  gap: 22rpx;
  margin-top: 10rpx;
  padding-left: 6rpx;
}
.db-op-btn {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 6rpx 10rpx;
  border-radius: 12rpx;
}
.db-op-btn:active {
  background: #eef0f6;
}
.db-op-btn.is-disabled {
  opacity: 0.45;
}
.db-op-btn__text {
  font-size: 22rpx;
  color: #86909c;
  line-height: 1.3;
}

/* 右滑转文字提示条 */
.db-totext-bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10rpx 28rpx;
  background: #f4f0fc;
  border-top: 1rpx solid #e6defa;
}
.db-totext-bar__text {
  font-size: 22rpx;
  color: #5b38b2;
  font-weight: 500;
}
.db-totext-bar__close {
  width: 40rpx;
  height: 40rpx;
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
  padding: 14rpx 24rpx calc(12rpx + constant(safe-area-inset-bottom));
  padding: 14rpx 24rpx calc(12rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #f0f1f6;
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
  color: #5b38b2;
  background: #f4f0fc;
  border: 1rpx solid #e4dbf9;
  border-radius: 999rpx;
  box-sizing: border-box;
}
.db-chip:active {
  background: #ebe3fa;
}
.db-composer {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 10rpx 12rpx;
  border-radius: 999rpx;
  background: #f5f6fa;
  border: 1rpx solid #e8eaf2;
  box-sizing: border-box;
}
.db-input {
  flex: 1;
  min-width: 0;
  height: 60rpx;
  line-height: 60rpx;
  padding: 0 10rpx;
  font-size: 27rpx;
  color: #1f2329;
  box-sizing: border-box;
}
.db-input__ph {
  color: #9ca3af;
}
.db-tool-btn {
  width: 60rpx;
  height: 60rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.db-tool-btn:active {
  background: #e9ebf2;
}
.db-tool-btn.is-active {
  background: #ebe3fa;
}
.db-voice-hold {
  flex: 1;
  min-width: 0;
  height: 64rpx;
  padding: 0 20rpx;
  border-radius: 999rpx;
  background: #6e4bc4;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  transition:
    background 0.2s ease,
    opacity 0.2s ease;
}
.db-voice-hold.is-recording {
  background: #5b38b2;
}
.db-voice-hold.is-cancel {
  background: #dc2626;
}
.db-voice-hold.is-totext {
  background: #4338ca;
}
.db-voice-hold.is-busy {
  opacity: 0.55;
}
.db-voice-hold__text {
  font-size: 26rpx;
  font-weight: 500;
  color: #ffffff;
  line-height: 1;
}
.db-send-btn {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #6e4bc4;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  transition:
    transform 0.2s ease,
    opacity 0.2s ease;
}
.db-send-btn:active {
  transform: scale(0.96);
}
.db-send-btn.is-disabled {
  opacity: 0.4;
}
.db-stop-btn {
  height: 64rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  background: #1f2329;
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
  font-size: 24rpx;
  font-weight: 500;
  color: #ffffff;
  line-height: 1;
}
.db-ai-foot {
  display: block;
  text-align: center;
  font-size: 19rpx;
  color: #b5bcc7;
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
  box-shadow: 16rpx 0 48rpx rgba(17, 24, 39, 0.14);
  display: flex;
  flex-direction: column;
  padding: 28rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}
.db-drawer__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20rpx;
  flex: none;
}
.db-drawer__title {
  font-size: 32rpx;
  font-weight: 600;
  color: #161823;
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
  border-radius: 22rpx;
  background: #6e4bc4;
  margin-bottom: 24rpx;
}
.db-drawer__new:active {
  opacity: 0.9;
}
.db-drawer__new-text {
  font-size: 26rpx;
  font-weight: 500;
  color: #ffffff;
}
.db-drawer__list {
  flex: 1;
  min-height: 0;
}
.db-drawer__empty {
  padding: 64rpx 0;
  text-align: center;
}
.db-drawer__empty-text {
  font-size: 24rpx;
  color: #9ca3af;
}
.db-drawer__group {
  margin-bottom: 22rpx;
}
.db-drawer__group-label {
  display: block;
  padding: 8rpx 12rpx;
  font-size: 22rpx;
  color: #86909c;
  font-weight: 500;
}
.db-drawer__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding: 18rpx 16rpx;
  border-radius: 18rpx;
  margin-top: 6rpx;
}
.db-drawer__item.is-active {
  background: #f4f0fc;
}
.db-drawer__item:active {
  background: #f3f4f8;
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
  color: #1f2329;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.db-drawer__item-meta {
  font-size: 21rpx;
  color: #9ca3af;
}
.db-drawer__item-del {
  width: 52rpx;
  height: 52rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.db-drawer__item-del:active {
  background: #fee2e2;
}
</style>
