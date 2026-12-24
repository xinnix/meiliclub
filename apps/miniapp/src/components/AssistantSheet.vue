<script setup lang="ts">
import type { AssistantSuggestedAction } from '@/api/assistant'
import { watch } from 'vue'
import { formatPrice } from '@/api/mall'
import AiContentNotice from '@/components/AiContentNotice.vue'
import { createAssistantChat } from '@/composables/useAssistantChat'
import {
  closeAssistantSheet,
  sheetOpen,
  initialQuestion as sheetQuestion,
  contextSlug as sheetSlug,
} from '@/composables/useAssistantSheet'
import { formatElapsed, MAX_RECORD_SECONDS } from '@/composables/useAssistantVoice'
import { createAssistantVoiceMode } from '@/composables/useAssistantVoiceMode'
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
    exitVoiceMode()
    uni.showTabBar({ fail: () => {} })
  }
})

function close() {
  closeAssistantSheet()
}

/** 遮罩点按关闭；录音中忽略（松手落在遮罩上时先由根节点收尾录音，避免误关抽屉） */
function onMaskTap() {
  if (recording.value) return
  close()
}

/** 建议动作：先收起抽屉再执行（跳转/拉起客服），返回时落在原页面 */
function runAction(action: AssistantSuggestedAction) {
  closeAssistantSheet()
  runChatAction(action)
}
</script>

<template>
  <view
    v-if="sheetOpen"
    class="as-root"
    @touchmove="pressVoiceMove"
    @touchend="pressVoiceEnd"
    @touchcancel="pressVoiceEnd"
    @mousemove="pressVoiceMove"
    @mouseup="pressVoiceEnd"
    @mouseleave="pressVoiceEnd"
  >
    <view class="as-mask" @tap="onMaskTap" @touchmove.stop.prevent="pressVoiceMove" />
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

      <!-- 输入区：建议 chips 一行 + 识别结果卡片 + 输入行 -->
      <view class="as-foot">
        <scroll-view
          v-if="quickQuestions.length && !typing && !recording && !transcribing"
          class="chips"
          scroll-x
          :show-scrollbar="false"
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
          <view
            v-if="!voiceMode"
            class="send-btn"
            :class="{ off: typing || !input.trim() }"
            @tap="() => send()"
          >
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
/* 话筒图标：文字模式进入语音模式，语音模式变为键盘图标切回；激活态 lilac 软底 */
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
.mic-btn.active {
  background: #efe8f7;
}
/* 语音模式大按钮 */
.voice-btn {
  flex: 1;
  min-width: 0;
  height: 76rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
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
  height: 76rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  background: #f6f5f8;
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
  background: #f6f5f8;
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
  background: #ffffff;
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
