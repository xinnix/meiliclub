<script setup lang="ts">
import type { VoiceGesture } from '@/composables/useAssistantVoice'
import { computed, onUnmounted, ref, watch } from 'vue'
import UiIcon from '@/components/UiIcon.vue'
import { formatElapsed } from '@/composables/useAssistantVoice'

/**
 * 全屏沉浸式语音聆听浮层（悬浮球长按 / 面板输入栏按住说话共用）：
 * - 对齐员工端 staffapp 聆听浮层：深底 + 径向 glow + 顶部 badge + 360rpx 涟漪舞台 + 7 柱声波 + 计时；
 * - 手势三区高亮：↑ 上滑取消 / 松手直接发送 / → 右滑转文字；
 * - 进场 0.26s scale 1.04→1，离场 0.22s scale 1→0.96 后淡出回面板。
 */
const props = defineProps<{
  visible: boolean
  recording: boolean
  transcribing: boolean
  gesture: VoiceGesture
  elapsedSeconds: number
  simulated?: boolean
}>()

const emit = defineEmits<{
  move: [e: any]
  end: [e: any]
}>()

const LEAVE_MS = 220
const rendered = ref(false)
const closing = ref(false)
let closeTimer: ReturnType<typeof setTimeout> | null = null

watch(
  () => props.visible,
  (v) => {
    if (closeTimer) {
      clearTimeout(closeTimer)
      closeTimer = null
    }
    if (v) {
      rendered.value = true
      closing.value = false
    } else if (rendered.value) {
      closing.value = true
      closeTimer = setTimeout(() => {
        rendered.value = false
        closing.value = false
        closeTimer = null
      }, LEAVE_MS)
    }
  },
  { immediate: true },
)

onUnmounted(() => {
  if (closeTimer) clearTimeout(closeTimer)
})

const statusText = computed(() => {
  if (props.transcribing) return '正在识别语音…'
  if (props.recording) {
    if (props.gesture === 'cancel') return '松手取消发送'
    if (props.gesture === 'to_text') return '松手转文字编辑'
    return '松手直接发送'
  }
  return props.simulated ? '演示环境模拟录音，转写请在微信小程序使用' : '按住说话'
})
</script>

<template>
  <view
    v-if="rendered"
    class="aiv-root"
    :class="[
      { 'is-closing': closing, 'is-transcribing': transcribing },
      recording ? `is-${gesture}` : 'is-idle',
    ]"
    @touchmove.stop.prevent="emit('move', $event)"
    @touchend="emit('end', $event)"
    @touchcancel="emit('end', $event)"
  >
    <view class="aiv-glow" />

    <view class="aiv-head">
      <view class="aiv-badge">
        <UiIcon name="spark" :size="24" color="#FFFFFF" />
        <text class="aiv-badge__text">小芬 · 语音输入</text>
      </view>
    </view>

    <view class="aiv-stage">
      <view class="aiv-ripple-wrap">
        <view v-if="recording" class="aiv-ripple r1" />
        <view v-if="recording" class="aiv-ripple r2" />
        <view v-if="recording" class="aiv-ripple r3" />
        <view class="aiv-orb" :class="recording ? `is-${gesture}` : ''">
          <view v-if="recording" class="aiv-wave">
            <view v-for="i in 7" :key="i" class="aiv-wave__bar" :class="`b${i}`" />
          </view>
          <UiIcon v-else name="mic" :size="52" color="#FFFFFF" />
        </view>
      </view>

      <text v-if="recording" class="aiv-time">{{ formatElapsed(elapsedSeconds) }}</text>
      <text v-else-if="transcribing" class="aiv-time is-transcribing">识别中</text>

      <text class="aiv-status">{{ statusText }}</text>
    </view>

    <view class="aiv-foot">
      <view v-if="recording" class="aiv-hints">
        <view class="aiv-hint" :class="{ 'is-cancel-on': gesture === 'cancel' }">
          <text class="aiv-hint__icon">↑</text>
          <text class="aiv-hint__text">上滑取消</text>
        </view>
        <view class="aiv-hint" :class="{ 'is-send-on': gesture === 'send' }">
          <text class="aiv-hint__icon">●</text>
          <text class="aiv-hint__text">松手直接发送</text>
        </view>
        <view class="aiv-hint" :class="{ 'is-text-on': gesture === 'to_text' }">
          <text class="aiv-hint__icon">→</text>
          <text class="aiv-hint__text">右滑转文字</text>
        </view>
      </view>
      <text v-else class="aiv-sub">请稍候，马上为你整理并回到对话</text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.aiv-root {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 1200;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 96rpx 48rpx calc(84rpx + constant(safe-area-inset-bottom));
  padding: 96rpx 48rpx calc(84rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  overflow: hidden;
  background-color: #1a1435;
  color: #ffffff;
  transition: background-color 0.22s ease;
  animation: aivIn 0.26s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.aiv-root.is-closing {
  pointer-events: none;
  animation: aivOut 0.22s ease-in both;
}
.aiv-root.is-cancel {
  background-color: #3a121d;
}
.aiv-root.is-to_text {
  background-color: #191a45;
}
@keyframes aivIn {
  from {
    opacity: 0;
    transform: scale(1.04);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
@keyframes aivOut {
  from {
    opacity: 1;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(0.96);
  }
}
.aiv-glow {
  position: absolute;
  left: 50%;
  top: 40%;
  width: 760rpx;
  height: 760rpx;
  margin: -380rpx 0 0 -380rpx;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(139, 100, 196, 0.42) 0%, rgba(139, 100, 196, 0) 70%);
  pointer-events: none;
  transition: background 0.22s ease;
}
.aiv-root.is-cancel .aiv-glow {
  background: radial-gradient(circle, rgba(239, 68, 68, 0.4) 0%, rgba(239, 68, 68, 0) 70%);
}
.aiv-root.is-to_text .aiv-glow {
  background: radial-gradient(circle, rgba(99, 102, 241, 0.42) 0%, rgba(99, 102, 241, 0) 70%);
}
.aiv-head {
  position: relative;
  z-index: 1;
  display: flex;
  justify-content: center;
}
.aiv-badge {
  display: inline-flex;
  align-items: center;
  gap: 10rpx;
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.12);
  border: 1rpx solid rgba(255, 255, 255, 0.16);
}
.aiv-badge__text {
  font-size: 24rpx;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.9);
  letter-spacing: 1rpx;
}
.aiv-stage {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.aiv-ripple-wrap {
  position: relative;
  width: 360rpx;
  height: 360rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.aiv-ripple {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 220rpx;
  height: 220rpx;
  margin: -110rpx 0 0 -110rpx;
  border-radius: 50%;
  border: 2rpx solid rgba(190, 170, 255, 0.6);
  animation: aivRipple 2.1s ease-out infinite;
}
.aiv-ripple.r2 {
  animation-delay: 0.7s;
}
.aiv-ripple.r3 {
  animation-delay: 1.4s;
}
.aiv-root.is-cancel .aiv-ripple {
  border-color: rgba(248, 113, 113, 0.62);
}
.aiv-orb {
  position: relative;
  z-index: 1;
  width: 220rpx;
  height: 220rpx;
  border-radius: 50%;
  background: linear-gradient(135deg, $mc-purple-light, $mc-purple-deep);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 0 70rpx rgba(110, 71, 176, 0.62);
  transition:
    background 0.2s ease,
    box-shadow 0.2s ease;
  animation: aivOrbPulse 1.8s ease-in-out infinite;
}
.aiv-orb.is-cancel {
  background: linear-gradient(135deg, #f87171, #dc2626);
  box-shadow: 0 0 70rpx rgba(220, 38, 38, 0.62);
}
.aiv-orb.is-to_text {
  background: linear-gradient(135deg, #818cf8, #4338ca);
  box-shadow: 0 0 70rpx rgba(67, 56, 202, 0.62);
}
@keyframes aivOrbPulse {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.05);
  }
}
@keyframes aivRipple {
  0% {
    transform: scale(1);
    opacity: 0.75;
  }
  100% {
    transform: scale(1.85);
    opacity: 0;
  }
}
.aiv-wave {
  height: 110rpx;
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.aiv-wave__bar {
  width: 10rpx;
  height: 90rpx;
  border-radius: 999rpx;
  background: #ffffff;
  transform-origin: center;
  animation: aivWave 0.86s ease-in-out infinite;
}
.aiv-wave__bar.b1 {
  height: 42rpx;
  animation-delay: 0s;
}
.aiv-wave__bar.b2 {
  height: 66rpx;
  animation-delay: 0.12s;
}
.aiv-wave__bar.b3 {
  height: 86rpx;
  animation-delay: 0.24s;
}
.aiv-wave__bar.b4 {
  height: 104rpx;
  animation-delay: 0.36s;
}
.aiv-wave__bar.b5 {
  height: 82rpx;
  animation-delay: 0.48s;
}
.aiv-wave__bar.b6 {
  height: 60rpx;
  animation-delay: 0.6s;
}
.aiv-wave__bar.b7 {
  height: 40rpx;
  animation-delay: 0.72s;
}
@keyframes aivWave {
  0%,
  100% {
    transform: scaleY(0.42);
  }
  50% {
    transform: scaleY(1);
  }
}
.aiv-time {
  margin-top: 32rpx;
  font-size: 68rpx;
  line-height: 1;
  font-weight: 600;
  color: #ffffff;
  font-variant-numeric: tabular-nums;
  letter-spacing: 3rpx;
}
.aiv-time.is-transcribing {
  font-size: 44rpx;
  letter-spacing: 6rpx;
  color: rgba(255, 255, 255, 0.85);
}
.aiv-status {
  margin-top: 22rpx;
  font-size: 30rpx;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.86);
  text-align: center;
}
.aiv-foot {
  position: relative;
  z-index: 1;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.aiv-hints {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}
.aiv-hint {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  padding: 20rpx 8rpx;
  border-radius: 28rpx;
  background: rgba(255, 255, 255, 0.08);
  border: 1rpx solid rgba(255, 255, 255, 0.12);
  transition:
    background 0.18s ease,
    border-color 0.18s ease,
    transform 0.18s ease;
}
.aiv-hint.is-send-on {
  background: rgba(255, 255, 255, 0.2);
  border-color: rgba(255, 255, 255, 0.46);
  transform: translateY(-6rpx);
}
.aiv-hint.is-cancel-on {
  background: rgba(220, 38, 38, 0.3);
  border-color: rgba(248, 113, 113, 0.9);
  transform: translateY(-6rpx);
}
.aiv-hint.is-text-on {
  background: rgba(99, 102, 241, 0.36);
  border-color: rgba(165, 180, 252, 0.9);
  transform: translateY(-6rpx);
}
.aiv-hint__icon {
  font-size: 32rpx;
  line-height: 1;
  color: #ffffff;
}
.aiv-hint__text {
  font-size: 24rpx;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.82);
  white-space: nowrap;
  line-height: 1.4;
}
.aiv-sub {
  font-size: 25rpx;
  color: rgba(255, 255, 255, 0.62);
  text-align: center;
}
</style>
