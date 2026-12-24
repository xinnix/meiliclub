<script setup lang="ts">
import { onLoad } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { formatPrice } from '@/api/mall'
import AiContentNotice from '@/components/AiContentNotice.vue'
import { createAssistantChat } from '@/composables/useAssistantChat'
import { createAssistantVoice } from '@/composables/useAssistantVoice'
import { AI_ASSISTANT_DISCLAIMER, AI_CONTENT_BADGE } from '@/config/ai-disclaimer'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

// 会话编排（config/session/chat/reset）与底部抽屉（AssistantSheet）共用 createAssistantChat；
// 本页保留为深聊兜底：带 转人工/重置对话 操作行与商品上下文头。
const chat = createAssistantChat()
const {
  context,
  messages,
  typing,
  scrollInto,
  input,
  quickQuestions,
  asrAvailable,
  init,
  send,
  refTitle,
  copyReference,
  runAction,
  resetChat,
  openHumanService,
} = chat

// 长按输入框说话（仅微信小程序渲染入口，H5 隐藏）：转写文字回填输入框，可编辑再发送。
// 按住中提示走 VoiceHoldOverlay 中央浮层（微信原生范式）；手势在 input 与外层 wrapper 双绑，
// 部分平台原生组件触摸事件不冒泡，handler 幂等去重。
const voice = createAssistantVoice(
  (text) => {
    input.value = text
  },
  { canHold: () => !typing.value },
)
const { recording, transcribing, cancelPending, startHold, moveHold, endHold } = voice

// focus 受控：点按拦截层/编辑时同步 true，blur（含系统收起键盘）归位 false；
// 长按起录前置 false 收键盘（focus true→false 驱动 blur）。不归位的话键盘被系统
// 收起后值僵在 true，快速点按拦截层再设 true 是同值不会触发重新聚焦。
const inputFocus = ref(false)
function onInputFocus() {
  inputFocus.value = true
}
function onInputBlur() {
  inputFocus.value = false
}
/** 长按输入框起录：先收键盘再起录；语音不可用时不介入（input 行为完全原生） */
function beginVoice(e: { touches: { clientY: number }[] }) {
  if (!asrAvailable.value) return
  inputFocus.value = false
  startHold(e)
}
function onMicHintTap() {
  uni.showToast({ title: '长按输入框即可语音输入', icon: 'none' })
}

// 语音可用态输入框被透明拦截层覆盖（input 不直接接收触摸，根治长按触发原生 focus 弹键盘）：
// 快速抬起（<300ms）视为点按 → 编程式聚焦真 input（键盘弹出，光标落尾部可接受）；
// 按住 ≥350ms → 自控计时起录（替代 longpress 事件：catch 形态在部分环境吞 longpress，
// 自控计时跨模拟器/真机行为一致）；语音不可用态不渲染拦截层，input 行为完全原生。
const INTERCEPT_TAP_MS = 300
const INTERCEPT_HOLD_MS = 350
let interceptTouchStartAt = 0
let interceptHoldY = 0
let interceptHoldTimer: ReturnType<typeof setTimeout> | null = null
function clearInterceptTimer() {
  if (interceptHoldTimer) {
    clearTimeout(interceptHoldTimer)
    interceptHoldTimer = null
  }
}
function onInterceptTouchStart(e: { touches: { clientY: number }[] }) {
  interceptTouchStartAt = Date.now()
  interceptHoldY = e.touches[0]?.clientY ?? 0
  clearInterceptTimer()
  interceptHoldTimer = setTimeout(() => {
    interceptHoldTimer = null
    beginVoice({ touches: [{ clientY: interceptHoldY }] })
  }, INTERCEPT_HOLD_MS)
}
function onInterceptTouchEnd() {
  clearInterceptTimer()
  endHold() // 未起录时幂等 no-op；按住起录过则走既有收尾
  if (!recording.value && Date.now() - interceptTouchStartAt < INTERCEPT_TAP_MS) {
    inputFocus.value = true
  }
}
function onInterceptTouchCancel() {
  clearInterceptTimer()
  endHold()
}

onLoad(async (options: any) => {
  // 开屏 chips 带初始问题进入：session 建立后自动发送一次（query 由 navigateTo 自动解码）
  const ok = await init({
    slug: options?.slug ? String(options.slug) : undefined,
    q: options?.q ? String(options.q) : undefined,
  })
  // 助手未开放：toast 已提示，返回上一页（抽屉场景由抽屉自行收起）
  if (!ok) setTimeout(() => uni.navigateBack(), 800)
})
</script>

<template>
  <view class="page-root">
    <!-- 与全 App 统一的品牌头导航（状态栏高度/返回/品牌区由 AppNavBar 处理） -->
    <AppNavBar />
    <text class="mc-page-title">问小芬</text>
    <!-- AI 生成内容标识（合规：常驻标题下方，不随消息滚动消失） -->
    <AiContentNotice class="ai-notice" :text="AI_ASSISTANT_DISCLAIMER" />
    <!-- 操作行：转人工 / 重置 -->
    <view class="action-row">
      <text class="action-pill" @tap="openHumanService">转人工</text>
      <text class="action-pill" @tap="resetChat">重置对话</text>
    </view>

    <!-- 商品上下文头 -->
    <view v-if="context" class="ctx-card">
      <image
        v-if="context.coverImage"
        class="ctx-img"
        :src="context.coverImage"
        mode="aspectFill"
      />
      <view v-else class="ctx-img ctx-img-placeholder">🛍️</view>
      <view class="ctx-info">
        <text class="ctx-name">{{ context.name }}</text>
        <text class="ctx-price">{{ formatPrice(context.priceFen) }}</text>
      </view>
      <text class="ctx-tag">正在解答此商品</text>
    </view>

    <!-- 消息列表 -->
    <scroll-view class="msg-list" scroll-y :scroll-into-view="scrollInto" scroll-with-animation>
      <view class="msg-pad">
        <view
          v-for="(m, i) in messages"
          :id="`msg-${i + 1}`"
          :key="i"
          class="msg-row"
          :class="m.role"
        >
          <!-- AI 头像（演示 remoAva：lime-soft 圆 + lime 点） -->
          <view v-if="m.role === 'assistant'" class="ai-ava">
            <view class="ai-ava-dot" />
          </view>
          <view class="msg-col">
            <view class="bubble" :class="m.role">
              <view v-if="m.role === 'assistant'" class="bubble-ai-tag">
                <text class="bubble-ai-tag-text">{{ AI_CONTENT_BADGE }}</text>
              </view>
              <text class="bubble-text" user-select>{{ m.content }}</text>
              <view v-if="m.references?.length" class="refs">
                <view
                  v-for="(r, ri) in m.references"
                  :key="ri"
                  class="ref-item"
                  @tap="copyReference(r)"
                >
                  <text user-select>参考：{{ refTitle(r) }}</text>
                  <text class="ref-copy">复制链接</text>
                </view>
              </view>
            </view>
            <view v-if="m.actions?.length" class="actions">
              <button
                v-for="(a, ai) in m.actions"
                :key="ai"
                class="action-btn"
                size="mini"
                @tap="runAction(a)"
              >
                {{ a.label }}
              </button>
            </view>
          </view>
        </view>
        <view v-if="typing" class="msg-row assistant">
          <view class="ai-ava">
            <view class="ai-ava-dot" />
          </view>
          <view class="msg-col">
            <view class="bubble assistant typing">
              <text class="dot" />
              <text class="dot d2" />
              <text class="dot d3" />
            </view>
          </view>
        </view>
        <view :id="`msg-${messages.length + 1}`" class="list-end" />
      </view>
    </scroll-view>

    <!-- 输入 dock（演示 chat-dock：快捷问 chips 一行 + 输入行；fixed：left/right 定位而非 w-full，规避 content-box 撑宽） -->
    <VoiceHoldOverlay :recording="recording" :cancel="cancelPending" />
    <view class="input-bar">
      <scroll-view v-if="quickQuestions.length && !typing" class="chips" scroll-x>
        <view v-for="(q, i) in quickQuestions" :key="i" class="chip" @tap="send(q)">
          {{ q }}
        </view>
      </scroll-view>
      <view class="input-row">
        <!-- #ifdef MP-WEIXIN -->
        <view v-if="asrAvailable" class="mic-btn" @tap="onMicHintTap">
          <UiIcon name="mic" :size="36" color="#8A8A92" />
        </view>
        <view
          class="input-wrap"
          @longpress="beginVoice"
          @touchmove="moveHold"
          @touchend="endHold"
          @touchcancel="endHold"
        >
          <input
            v-model="input"
            class="input"
            placeholder-class="input-placeholder"
            type="text"
            :placeholder="asrAvailable ? '可按住转文字' : '问问商品、订单、积分…'"
            confirm-type="send"
            :disabled="typing || transcribing"
            :focus="inputFocus"
            @focus="onInputFocus"
            @blur="onInputBlur"
            @confirm="() => send()"
            @longpress="beginVoice"
            @touchmove="moveHold"
            @touchend="endHold"
            @touchcancel="endHold"
          />
          <!-- 语音可用态：透明拦截层盖住 input 承接手势（按住计时起录/快速抬起点按聚焦），input 不再是触摸目标 -->
          <view
            v-if="asrAvailable"
            class="input-intercept"
            @touchstart="onInterceptTouchStart"
            @touchmove="moveHold"
            @touchend="onInterceptTouchEnd"
            @touchcancel="onInterceptTouchCancel"
          />
        </view>
        <!-- #endif -->
        <!-- #ifndef MP-WEIXIN -->
        <input
          v-model="input"
          class="input"
          placeholder-class="input-placeholder"
          type="text"
          placeholder="问问商品、订单、积分…"
          confirm-type="send"
          :disabled="typing"
          @confirm="() => send()"
        />
        <!-- #endif -->
        <button class="send-btn" :disabled="typing || !input.trim()" @tap="() => send()">
          发送
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.page-root {
  width: 100%;
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: #f6f5f8;
}

.action-row {
  display: flex;
  justify-content: flex-end;
  gap: 16rpx;
  padding: 0 24rpx 8rpx;
}
/* 转人工 / 重置对话（演示 chat-tools chip：lilac 软底 + lilac 边） */
.action-pill {
  font-size: 24rpx;
  color: #2a2a2e;
  padding: 8rpx 20rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  border-radius: 999rpx;
  background: rgba(239, 232, 247, 0.7);
}

.ctx-card {
  display: flex;
  align-items: center;
  margin: 0 24rpx 12rpx;
  padding: 16rpx;
  background: #fff;
  border-radius: 16rpx;
  box-sizing: border-box;
}
.ctx-img {
  width: 88rpx;
  height: 88rpx;
  border-radius: 12rpx;
  flex-shrink: 0;
}
.ctx-img-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  background: #efe8f7;
  font-size: 40rpx;
}
.ctx-info {
  flex: 1;
  margin: 0 16rpx;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  overflow: hidden;
}
.ctx-name {
  font-size: 28rpx;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ctx-price {
  font-size: 26rpx;
  color: #1c1c22;
  font-weight: 600;
}
.ctx-tag {
  font-size: 20rpx;
  color: #5c5c64;
  background: #efe8f7;
  border-radius: 16rpx;
  padding: 6rpx 14rpx;
  flex-shrink: 0;
}

.msg-list {
  flex: 1;
  min-height: 0;
  width: 100%;
}
.msg-pad {
  /* 底部给固定输入 dock（chips 行 + 输入行）让位 */
  padding: 12rpx 24rpx 180rpx;
  box-sizing: border-box;
}
.msg-row {
  display: flex;
  align-items: flex-start;
  margin-bottom: 20rpx;
}
.msg-row.user {
  justify-content: flex-end;
}
.msg-row.assistant {
  justify-content: flex-start;
  gap: 14rpx;
}
.msg-col {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  max-width: 80%;
  min-width: 0;
}
.msg-row.user .msg-col {
  align-items: flex-end;
}
/* AI 头像（演示 remoAva：lime-soft 圆底 + lime 点，36px 等比） */
.ai-ava {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #e8edc8;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 2rpx;
}
.ai-ava-dot {
  width: 16rpx;
  height: 16rpx;
  border-radius: 50%;
  background: #b7c85a;
}
.bubble {
  max-width: 100%;
  padding: 18rpx 24rpx;
  border-radius: 32rpx;
  font-size: 28rpx;
  line-height: 1.6;
  box-sizing: border-box;
  word-break: break-all;
}
.bubble.user {
  background: #1c1c22;
  color: #fff;
  border-top-right-radius: 8rpx;
}
.bubble.assistant {
  background: #fff;
  color: #2a2a2e;
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-top-left-radius: 8rpx;
}
.bubble-text {
  white-space: pre-wrap;
}
.ai-notice {
  margin: 12rpx 24rpx 8rpx;
}
.bubble-ai-tag {
  display: inline-flex;
  margin-bottom: 8rpx;
}
.bubble-ai-tag-text {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  color: #57368e;
  font-size: 24rpx;
  font-weight: 600;
  line-height: 1.5;
}
.refs {
  margin-top: 10rpx;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.ref-item {
  display: flex;
  align-items: center;
  gap: 8rpx;
  font-size: 20rpx;
  color: #999;
  word-break: break-all;
  line-height: 1.4;
}
.ref-copy {
  flex-shrink: 0;
  color: #1d6fe3;
}
.actions {
  display: flex;
  gap: 12rpx;
  margin-top: 12rpx;
}
/* 建议动作（演示 bacts：lilac 软底 + lilac 边 + 深字） */
.action-btn {
  background: rgba(239, 232, 247, 0.7);
  color: #2a2a2e;
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  border-radius: 999rpx;
  font-size: 24rpx;
  line-height: 2.2;
}

.bubble.typing {
  display: flex;
  gap: 8rpx;
  align-items: center;
  padding: 22rpx 28rpx;
}
.dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #8a8a92;
  animation: blink 1.2s infinite;
}
.dot.d2 {
  animation-delay: 0.2s;
}
.dot.d3 {
  animation-delay: 0.4s;
}
@keyframes blink {
  0%,
  80%,
  100% {
    opacity: 0.3;
  }
  40% {
    opacity: 1;
  }
}

.chips {
  width: 100%;
  white-space: nowrap;
  box-sizing: border-box;
}
.chip {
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

.input-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  padding: 16rpx 24rpx calc(env(safe-area-inset-bottom) + 16rpx);
  background: rgba(246, 245, 248, 0.96);
  border-top: 1rpx solid rgba(210, 194, 232, 0.3);
  box-sizing: border-box;
}
.input-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  width: 100%;
}
.input {
  width: 100%;
  height: 72rpx;
  padding: 0 24rpx;
  background: #fff;
  border-radius: 36rpx;
  font-size: 28rpx;
  /* 显式声明文字色：darkmode 下微信原生 input 默认文字随系统变白，浅色底上不可见 */
  color: #2a2a2e;
  box-sizing: border-box;
}
.input-placeholder {
  color: #8a8a92;
}
.send-btn {
  background: #1c1c22;
  color: #fff;
  font-size: 26rpx;
  border-radius: 36rpx;
  padding: 0 30rpx;
  line-height: 72rpx;
}
.send-btn[disabled] {
  background: #e6e3ec;
  color: #ffffff;
}
/* 长按输入框说话：mic 提示图标（点击出提示）+ input 包裹层（longpress 起录） */
.mic-btn {
  width: 72rpx;
  height: 72rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  border-radius: 36rpx;
  flex-shrink: 0;
}
.input-wrap {
  flex: 1;
  min-width: 0;
  position: relative;
}
/* 语音可用态拦截层：盖住 input 承接手势（longpress 起录/快速抬起点按聚焦），input 不接收触摸 */
.input-intercept {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 2;
}
</style>
