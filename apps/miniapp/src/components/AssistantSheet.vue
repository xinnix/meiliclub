<script setup lang="ts">
import type { AssistantSuggestedAction } from '@/api/assistant'
import { ref, watch } from 'vue'
import { formatPrice } from '@/api/mall'
import AiContentNotice from '@/components/AiContentNotice.vue'
import { createAssistantChat } from '@/composables/useAssistantChat'
import {
  closeAssistantSheet,
  sheetOpen,
  initialQuestion as sheetQuestion,
  contextSlug as sheetSlug,
} from '@/composables/useAssistantSheet'
import { createAssistantVoice } from '@/composables/useAssistantVoice'
import { AI_ASSISTANT_DISCLAIMER, AI_CONTENT_BADGE } from '@/config/ai-disclaimer'

/**
 * 问小芬底部抽屉（挂载于 layouts/default.vue，全页面自动覆盖）。
 * 交互模式对齐 1204 演示稿：暗遮罩 + 底部上滑面板——头部（lime 四芒星头像/小芬/副题/×）、
 * 顶部 AI 生成标识、问候气泡、建议 chips、输入行（圆形发送键）；遮罩点击关闭。
 * 入口：AssistantDock 问一问条（每页常驻）/客服页；会话编排与独立对话页共用
 * createAssistantChat（session TTL + 历史回放保证连续）。
 */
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
  runAction: runChatAction,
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

// immediate：兜底组件 mount 时 sheetOpen 已为 true 的场景（正常路径由 useAssistantSheet
// 里的跳转拦截器在跳转前收起抽屉）
watch(sheetOpen, (open) => {
  if (open) {
    // tabBar 页沉浸式：遮罩下不再露出 tabBar；非 tabBar 页 fail 静默
    uni.hideTabBar({ fail: () => {} })
    init({ slug: sheetSlug.value || undefined, q: sheetQuestion.value || undefined }).then((ok) => {
      if (!ok) closeAssistantSheet()
    })
  } else {
    uni.showTabBar({ fail: () => {} })
  }
})

function close() {
  closeAssistantSheet()
}

/** 建议动作：先收起抽屉再执行（跳转/拉起客服），返回时落在原页面 */
function runAction(action: AssistantSuggestedAction) {
  closeAssistantSheet()
  runChatAction(action)
}
</script>

<template>
  <view v-if="sheetOpen" class="as-root">
    <view class="as-mask" @tap="close" @touchmove.stop.prevent />
    <!-- 按住说话浮层挂 as-root（as-panel 的 translateY 动画会劫持子级 fixed 定位） -->
    <VoiceHoldOverlay :recording="recording" :cancel="cancelPending" />
    <view class="as-panel">
      <view class="as-grip" />
      <!-- 头部：小芬 lime 四芒星 + 副题 + 关闭（88rpx 热区包视觉体） -->
      <view class="as-head">
        <view class="as-ava">
          <text class="as-ava-glyph">✦</text>
        </view>
        <view class="as-head-line">
          <text class="as-title">小芬</text>
          <text class="as-sub">商品、订单、积分的事，问我就行</text>
        </view>
        <view class="as-close-hit" @tap="close">
          <text class="as-close">✕</text>
        </view>
      </view>

      <!-- AI 生成内容标识（合规：抽屉顶部常驻，不随消息滚动消失） -->
      <AiContentNotice class="as-ai-notice" :text="AI_ASSISTANT_DISCLAIMER" />

      <!-- 商品上下文（商品详情页拉起时）：紧凑一行 -->
      <view v-if="context" class="as-ctx">
        <image
          v-if="context.coverImage"
          class="as-ctx-img"
          :src="context.coverImage"
          mode="aspectFill"
        />
        <view v-else class="as-ctx-img as-ctx-img-placeholder">🛍️</view>
        <text class="as-ctx-name">{{ context.name }}</text>
        <text class="as-ctx-price">{{ formatPrice(context.priceFen) }}</text>
      </view>

      <!-- 消息列表 -->
      <scroll-view class="as-msgs" scroll-y :scroll-into-view="scrollInto" scroll-with-animation>
        <view class="as-msgs-pad">
          <view
            v-for="(m, i) in messages"
            :id="`msg-${i + 1}`"
            :key="i"
            class="msg-row"
            :class="m.role"
          >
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

      <!-- 输入区：建议 chips 一行 + 输入行 -->
      <view class="as-foot">
        <scroll-view
          v-if="quickQuestions.length && !typing"
          class="chips"
          scroll-x
          :show-scrollbar="false"
        >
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
          <view class="send-btn" :class="{ off: typing || !input.trim() }" @tap="() => send()">
            <text class="send-glyph">➤</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.as-root {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 1000;
}
.as-mask {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.45);
  animation: asFade 0.2s ease-out;
}
/* 面板：白底上滑卡（顶部圆角 + lilac 描边），高度固定保证消息区可滚 */
.as-panel {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 72vh;
  display: flex;
  flex-direction: column;
  background: #ffffff;
  border-radius: 32rpx 32rpx 0 0;
  border-top: 1rpx solid rgba(210, 194, 232, 0.5);
  box-shadow: 0 -8rpx 30rpx rgba(79, 61, 120, 0.12);
  box-sizing: border-box;
  animation: asUp 0.25s ease-out;
}
@keyframes asFade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@keyframes asUp {
  from {
    transform: translateY(24%);
    opacity: 0.6;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}
/* 拖拽条（视觉指示，关闭走 ×/遮罩） */
.as-grip {
  width: 72rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: rgba(42, 42, 46, 0.12);
  margin: 14rpx auto 0;
  flex-shrink: 0;
}
.as-head {
  display: flex;
  align-items: center;
  padding: 16rpx 24rpx 8rpx;
  flex-shrink: 0;
}
/* 小芬头像：lime 圆底 + 四芒星（与首页服务台卡同族视觉锤） */
.as-ava {
  width: 76rpx;
  height: 76rpx;
  border-radius: 50%;
  background: #eef2d3;
  box-shadow: 0 4rpx 14rpx rgba(122, 138, 40, 0.18);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.as-ava-glyph {
  font-size: 36rpx;
  color: #55611c;
  line-height: 1;
}
.as-head-line {
  flex: 1;
  min-width: 0;
  margin-left: 20rpx;
  display: flex;
  flex-direction: column;
  gap: 2rpx;
}
.as-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}
.as-sub {
  font-size: 22rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.as-close-hit {
  width: 88rpx;
  height: 88rpx;
  margin: -22rpx -20rpx -22rpx 0;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.as-close-hit:active {
  opacity: 0.6;
}
.as-close {
  font-size: 30rpx;
  color: #5c5c64;
  line-height: 1;
}
/* 商品上下文：紧凑一行（缩略图 + 名称 + 价格） */
.as-ctx {
  display: flex;
  align-items: center;
  margin: 0 24rpx 8rpx;
  padding: 12rpx 16rpx;
  background: #f6f5f8;
  border-radius: 16rpx;
  flex-shrink: 0;
}
.as-ctx-img {
  width: 64rpx;
  height: 64rpx;
  border-radius: 10rpx;
  flex-shrink: 0;
}
.as-ctx-img-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  background: #efe8f7;
  font-size: 30rpx;
}
.as-ctx-name {
  flex: 1;
  min-width: 0;
  margin-left: 16rpx;
  font-size: 24rpx;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.as-ctx-price {
  margin-left: 16rpx;
  flex-shrink: 0;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 24rpx;
  font-weight: 600;
  color: #1c1c22;
}
.as-msgs {
  flex: 1;
  min-height: 0;
  width: 100%;
}
.as-msgs-pad {
  padding: 8rpx 24rpx 16rpx;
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
}
.msg-col {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  max-width: 86%;
  min-width: 0;
}
.msg-row.user .msg-col {
  align-items: flex-end;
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
/* 白面板上用页面底色气泡 + lilac 边（纯白气泡会没进面板） */
.bubble.assistant {
  background: #f6f5f8;
  color: #2a2a2e;
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-top-left-radius: 8rpx;
}
.bubble-text {
  white-space: pre-wrap;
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
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 12rpx;
}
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
.as-ai-notice {
  flex-shrink: 0;
  margin: 0 24rpx 10rpx;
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
.as-foot {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  padding: 12rpx 24rpx calc(env(safe-area-inset-bottom) + 12rpx);
  border-top: 1rpx solid rgba(210, 194, 232, 0.3);
  box-sizing: border-box;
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
.chip:active {
  background: #efe8f7;
}
.input-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  width: 100%;
}
.input {
  width: 100%;
  height: 76rpx;
  padding: 0 28rpx;
  background: #f6f5f8;
  border-radius: 999rpx;
  font-size: 28rpx;
  /* 显式声明文字色：darkmode 下微信原生 input 默认文字随系统变白，浅色底上不可见 */
  color: #2a2a2e;
  box-sizing: border-box;
}
.input-placeholder {
  color: #8a8a92;
}
/* 长按输入框说话：mic 提示图标（点击出提示）+ input 包裹层（longpress 起录） */
.mic-btn {
  width: 76rpx;
  height: 76rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f6f5f8;
  border-radius: 999rpx;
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
/* 发送：黑 pill 圆键（DESIGN.md 主按钮语言），禁用态灰 */
.send-btn {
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
.send-btn:active {
  transform: scale(0.96);
}
.send-btn.off {
  background: #e6e3ec;
}
.send-glyph {
  font-size: 30rpx;
  color: #ffffff;
  line-height: 1;
  padding-left: 4rpx;
}
</style>
