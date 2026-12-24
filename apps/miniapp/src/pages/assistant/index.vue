<script setup lang="ts">
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { formatPrice } from '@/api/mall'
import AiContentNotice from '@/components/AiContentNotice.vue'
import { createAssistantChat } from '@/composables/useAssistantChat'
import { formatElapsed, MAX_RECORD_SECONDS } from '@/composables/useAssistantVoice'
import { createAssistantVoiceMode } from '@/composables/useAssistantVoiceMode'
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

// 语音输入（仅微信小程序渲染入口，H5 隐藏）：话筒图标切到语音模式 → 按住大按钮说话、松手转写 →
// 转写结果在输入栏上方卡片可编辑，发送走现有 send，也可取消。与回复中（typing）互斥。
const {
  voiceMode,
  voiceText,
  recording,
  transcribing,
  elapsed,
  cancelPending,
  toggleVoiceMode,
  pressVoiceStart,
  pressVoiceMove,
  pressVoiceEnd,
  cancelRecording,
  cancelResult,
  sendResult,
  exitVoiceMode,
} = createAssistantVoiceMode({
  isAvailable: () => asrAvailable.value,
  isTyping: () => typing.value,
  send,
})

onUnload(() => {
  exitVoiceMode()
})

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
  <view
    class="page-root"
    @touchmove="pressVoiceMove"
    @touchend="pressVoiceEnd"
    @touchcancel="pressVoiceEnd"
    @mousemove="pressVoiceMove"
    @mouseup="pressVoiceEnd"
    @mouseleave="pressVoiceEnd"
  >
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

    <!-- 输入 dock（演示 chat-dock：快捷问 chips 一行 + 识别结果卡片 + 输入行；fixed：left/right 定位而非 w-full，规避 content-box 撑宽） -->
    <view class="input-bar">
      <scroll-view
        v-if="quickQuestions.length && !typing && !recording && !transcribing"
        class="chips"
        scroll-x
      >
        <view v-for="(q, i) in quickQuestions" :key="i" class="chip" @tap="send(q)">
          {{ q }}
        </view>
      </scroll-view>
      <!-- 语音识别结果：输入栏上方，可直接编辑后发送或取消 -->
      <view v-if="voiceMode && voiceText" class="voice-result">
        <view class="voice-result-head">
          <text class="voice-result-label">语音识别结果 · 可编辑</text>
        </view>
        <textarea
          v-model="voiceText"
          class="voice-result-input"
          placeholder-class="input-placeholder"
          :maxlength="500"
          auto-height
          :disabled="typing"
        />
        <view class="voice-result-actions">
          <view class="voice-result-btn" @tap="cancelResult">
            <text>取消</text>
          </view>
          <view
            class="voice-result-btn primary"
            :class="{ off: typing || !voiceText.trim() }"
            @tap="sendResult"
          >
            <text>发送</text>
          </view>
        </view>
      </view>
      <view class="input-row">
        <!-- #ifdef MP-WEIXIN -->
        <!-- 话筒图标：文字模式进入语音模式；语音模式显示键盘图标切回 -->
        <view
          v-if="asrAvailable"
          class="mic-btn"
          :class="{ active: voiceMode }"
          @tap="toggleVoiceMode"
        >
          <UiIcon
            :name="voiceMode ? 'keyboard' : 'mic'"
            :size="36"
            :color="voiceMode ? '#1c1c22' : '#8A8A92'"
          />
        </view>
        <!-- 语音模式：输入框位置替换为醒目大按钮（按住说话，松手结束；上滑取消） -->
        <template v-if="asrAvailable && voiceMode">
          <view
            class="voice-btn"
            :class="{ recording, canceling: cancelPending, busy: transcribing || typing }"
            @touchstart="pressVoiceStart"
            @mousedown="pressVoiceStart"
          >
            <template v-if="recording">
              <view class="voice-rec-dot" />
              <text class="voice-btn-main">{{ cancelPending ? '松开 取消' : '松开 结束' }}</text>
              <text class="voice-btn-sub"
                >{{ formatElapsed(elapsed) }} / 最长 {{ MAX_RECORD_SECONDS }} 秒</text
              >
            </template>
            <template v-else-if="transcribing">
              <text class="voice-btn-main">识别中…</text>
            </template>
            <template v-else-if="typing">
              <text class="voice-btn-main">小芬回复中…</text>
            </template>
            <template v-else>
              <UiIcon name="mic" :size="32" color="#ffffff" />
              <text class="voice-btn-main">按住 说话</text>
              <text class="voice-btn-sub">最长 {{ MAX_RECORD_SECONDS }} 秒</text>
            </template>
          </view>
          <view
            v-if="recording"
            class="voice-cancel"
            @touchend.stop="cancelRecording"
            @mouseup.stop="cancelRecording"
          >
            <text>取消</text>
          </view>
        </template>
        <input
          v-else
          v-model="input"
          class="input"
          placeholder-class="input-placeholder"
          type="text"
          placeholder="问问商品、订单、积分…"
          confirm-type="send"
          :disabled="typing || transcribing"
          @confirm="() => send()"
        />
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
        <button
          v-if="!voiceMode"
          class="send-btn"
          :disabled="typing || !input.trim()"
          @tap="() => send()"
        >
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
/* 话筒图标：文字模式进入语音模式，语音模式变为键盘图标切回；激活态 lilac 软底 */
.mic-btn {
  width: 72rpx;
  height: 72rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #ffffff;
  border-radius: 36rpx;
  flex-shrink: 0;
}
.mic-btn.active {
  background: #efe8f7;
}
/* 语音模式大按钮 */
.voice-btn {
  flex: 1;
  min-width: 0;
  height: 72rpx;
  padding: 0 24rpx;
  border-radius: 36rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12rpx;
  box-sizing: border-box;
  transition:
    transform 0.2s ease,
    background 0.2s ease,
    opacity 0.2s ease;
}
.voice-btn:active {
  transform: scale(0.98);
}
.voice-btn.recording {
  background: #b3261e;
}
.voice-btn.canceling {
  background: #7f1d1d;
}
.voice-btn.busy {
  opacity: 0.72;
}
.voice-btn-main {
  font-size: 28rpx;
  font-weight: 600;
  color: #ffffff;
  line-height: 1;
}
.voice-btn-sub {
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.78);
  line-height: 1;
}
.voice-rec-dot {
  width: 16rpx;
  height: 16rpx;
  border-radius: 50%;
  background: #ffffff;
  flex-shrink: 0;
  animation: voicePulse 1s ease-in-out infinite;
}
@keyframes voicePulse {
  0%,
  100% {
    opacity: 0.35;
    transform: scale(0.85);
  }
  50% {
    opacity: 1;
    transform: scale(1.1);
  }
}
.voice-cancel {
  flex-shrink: 0;
  height: 72rpx;
  padding: 0 22rpx;
  border-radius: 36rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  background: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24rpx;
  color: #5c5c64;
  box-sizing: border-box;
}
.voice-cancel:active {
  opacity: 0.7;
}
/* 识别结果卡片（输入栏上方，可编辑） */
.voice-result {
  padding: 16rpx 20rpx;
  border-radius: 24rpx;
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  box-sizing: border-box;
}
.voice-result-head {
  display: flex;
  align-items: center;
  margin-bottom: 8rpx;
}
.voice-result-label {
  font-size: 22rpx;
  color: #57368e;
}
.voice-result-input {
  width: 100%;
  min-height: 64rpx;
  font-size: 28rpx;
  line-height: 1.5;
  color: #2a2a2e;
  box-sizing: border-box;
}
.voice-result-actions {
  display: flex;
  justify-content: flex-end;
  gap: 14rpx;
  margin-top: 10rpx;
}
.voice-result-btn {
  padding: 8rpx 26rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: #2a2a2e;
  background: rgba(239, 232, 247, 0.7);
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  box-sizing: border-box;
}
.voice-result-btn.primary {
  background: #1c1c22;
  color: #ffffff;
  border-color: #1c1c22;
}
.voice-result-btn.primary.off {
  background: #e6e3ec;
  border-color: #e6e3ec;
  color: #ffffff;
}
.voice-result-btn:active {
  opacity: 0.8;
}
</style>
