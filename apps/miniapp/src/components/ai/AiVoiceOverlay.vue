<script setup lang="ts">
import type { VoiceGesture } from '@/composables/useAssistantVoice'
import { computed, onUnmounted, ref, watch } from 'vue'
import UiIcon from '@/components/UiIcon.vue'
import { formatElapsed, MAX_RECORD_SECONDS } from '@/composables/useAssistantVoice'

/**
 * 全屏沉浸式语音聆听浮层（悬浮球长按 / 面板输入栏按住说话共用）：
 * - 覆盖整个视口的深紫沉浸背景 + 呼吸光晕 + 涟漪扩散 + 5 柱声波 + 倒计时；
 * - 手势三区高亮：↑ 松手取消 / 松手直接发送 / → 松手转文字编辑；
 * - 松手/取消/转文字后淡出回落到半屏面板（closing 过渡 180ms）。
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
      }, 180)
    }
  },
  { immediate: true },
)

onUnmounted(() => {
  if (closeTimer) clearTimeout(closeTimer)
})

const title = computed(() => {
  if (props.transcribing) return '正在识别语音…'
  if (props.recording) {
    if (props.gesture === 'cancel') return '松手取消发送'
    if (props.gesture === 'to_text') return '松手转文字编辑'
    return '松手直接发送'
  }
  return '按住说话'
})

const sub = computed(() => {
  if (props.simulated) return '演示环境模拟录音，转写请在微信小程序使用'
  return '松手直发 · 上滑取消 · 右滑转文字'
})
</script>

<template>
  <view
    v-if="rendered"
    class="aiv-root"
    :class="[{ 'is-closing': closing }, recording ? `is-${gesture}` : 'is-idle']"
    @touchmove.stop.prevent="emit('move', $event)"
    @touchend="emit('end', $event)"
    @touchcancel="emit('end', $event)"
  >
    <view class="aiv-glow" />
    <view class="aiv-content">
      <view class="aiv-orb">
        <view v-if="recording" class="aiv-ripple r1" />
        <view v-if="recording" class="aiv-ripple r2" />
        <view class="aiv-orb-core">
          <view v-if="recording" class="aiv-wave">
            <view v-for="i in 5" :key="i" class="aiv-wave__bar" :class="`w${i}`" />
          </view>
          <UiIcon v-else name="mic" :size="52" color="#FFFFFF" />
        </view>
      </view>

      <text class="aiv-title">{{ title }}</text>
      <text v-if="recording" class="aiv-timer">
        {{ formatElapsed(elapsedSeconds) }} / {{ MAX_RECORD_SECONDS }}s
      </text>
      <text v-else class="aiv-sub">请稍候，马上为你整理回复</text>

      <text v-if="recording" class="aiv-sub">{{ sub }}</text>

      <view v-if="recording" class="aiv-zones">
        <view class="aiv-zone" :class="{ 'is-cancel-on': gesture === 'cancel' }">
          <text class="aiv-zone__icon">↑</text>
          <text class="aiv-zone__t">松手取消发送</text>
        </view>
        <view class="aiv-zone" :class="{ 'is-send-on': gesture === 'send' }">
          <text class="aiv-zone__icon">●</text>
          <text class="aiv-zone__t">松手直接发送</text>
        </view>
        <view class="aiv-zone" :class="{ 'is-text-on': gesture === 'to_text' }">
          <text class="aiv-zone__icon">→</text>
          <text class="aiv-zone__t">松手转文字编辑</text>
        </view>
      </view>

      <view v-else-if="transcribing" class="aiv-dots">
        <view class="aiv-dots__item d1" />
        <view class="aiv-dots__item d2" />
        <view class="aiv-dots__item d3" />
      </view>
    </view>
  </view>
</template>

<style scoped>
.aiv-root {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 1200;
  background: linear-gradient(165deg, #241a3d 0%, #3a2868 58%, #4d2f86 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 60rpx 40rpx calc(env(safe-area-inset-bottom) + 60rpx);
  box-sizing: border-box;
  animation: aivIn 0.22s ease-out both;
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}
.aiv-root.is-closing {
  opacity: 0;
  transform: scale(1.02);
}
.aiv-root.is-cancel {
  background: linear-gradient(165deg, #3d1a1a 0%, #6b2020 60%, #8a2626 100%);
}
.aiv-root.is-to_text {
  background: linear-gradient(165deg, #1f2142 0%, #3b2f78 60%, #57368e 100%);
}
@keyframes aivIn {
  from {
    opacity: 0;
    transform: scale(0.98);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
.aiv-glow {
  position: absolute;
  left: 50%;
  top: 34%;
  width: 560rpx;
  height: 560rpx;
  margin: -280rpx 0 0 -280rpx;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(183, 200, 90, 0.22) 0%,
    rgba(139, 100, 196, 0.18) 45%,
    transparent 70%
  );
  animation: aivGlow 2.4s ease-in-out infinite;
  pointer-events: none;
}
.aiv-root.is-cancel .aiv-glow {
  background: radial-gradient(
    circle,
    rgba(239, 68, 68, 0.26) 0%,
    rgba(220, 38, 38, 0.16) 45%,
    transparent 70%
  );
}
@keyframes aivGlow {
  0%,
  100% {
    transform: scale(0.92);
    opacity: 0.75;
  }
  50% {
    transform: scale(1.08);
    opacity: 1;
  }
}
.aiv-content {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 620rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.aiv-orb {
  position: relative;
  width: 220rpx;
  height: 220rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 44rpx;
}
.aiv-ripple {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 200rpx;
  height: 200rpx;
  margin: -100rpx 0 0 -100rpx;
  border-radius: 50%;
  border: 2rpx solid rgba(255, 255, 255, 0.38);
  animation: aivRipple 1.8s ease-out infinite;
  pointer-events: none;
}
.aiv-ripple.r2 {
  animation-delay: 0.9s;
}
@keyframes aivRipple {
  0% {
    transform: scale(0.72);
    opacity: 0.7;
  }
  80% {
    opacity: 0.12;
  }
  100% {
    transform: scale(1.75);
    opacity: 0;
  }
}
.aiv-orb-core {
  position: relative;
  width: 168rpx;
  height: 168rpx;
  border-radius: 50%;
  background: linear-gradient(135deg, #b7c85a, #6e47b0 68%);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow:
    0 0 0 16rpx rgba(255, 255, 255, 0.06),
    0 16rpx 48rpx rgba(0, 0, 0, 0.32);
  animation: aivOrbPulse 1.4s ease-in-out infinite;
}
.aiv-root.is-cancel .aiv-orb-core {
  background: linear-gradient(135deg, #f87171, #dc2626);
}
.aiv-root.is-to_text .aiv-orb-core {
  background: linear-gradient(135deg, #a78ad0, #57368e);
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
.aiv-wave {
  height: 76rpx;
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.aiv-wave__bar {
  width: 10rpx;
  border-radius: 999rpx;
  background: #ffffff;
  animation: aivWave 0.72s ease-in-out infinite;
}
.aiv-wave__bar.w1 {
  height: 26rpx;
}
.aiv-wave__bar.w2 {
  height: 58rpx;
  animation-delay: 0.1s;
}
.aiv-wave__bar.w3 {
  height: 76rpx;
  animation-delay: 0.2s;
}
.aiv-wave__bar.w4 {
  height: 50rpx;
  animation-delay: 0.3s;
}
.aiv-wave__bar.w5 {
  height: 30rpx;
  animation-delay: 0.4s;
}
@keyframes aivWave {
  0%,
  100% {
    transform: scaleY(0.4);
  }
  50% {
    transform: scaleY(1);
  }
}
.aiv-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 44rpx;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: 2rpx;
  text-align: center;
}
.aiv-timer {
  margin-top: 16rpx;
  font-size: 32rpx;
  font-weight: 600;
  color: #e8edc8;
  font-variant-numeric: tabular-nums;
  letter-spacing: 1rpx;
}
.aiv-sub {
  margin-top: 16rpx;
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.72);
  text-align: center;
  line-height: 1.5;
}
.aiv-zones {
  margin-top: 72rpx;
  width: 100%;
  display: flex;
  align-items: stretch;
  gap: 16rpx;
}
.aiv-zone {
  flex: 1;
  min-width: 0;
  padding: 22rpx 10rpx;
  border-radius: 24rpx;
  background: rgba(255, 255, 255, 0.08);
  border: 2rpx solid transparent;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10rpx;
  transition: all 0.16s ease;
}
.aiv-zone.is-send-on {
  background: rgba(239, 232, 247, 0.24);
  border-color: rgba(255, 255, 255, 0.82);
}
.aiv-zone.is-cancel-on {
  background: rgba(220, 38, 38, 0.42);
  border-color: #fca5a5;
}
.aiv-zone.is-text-on {
  background: rgba(183, 200, 90, 0.28);
  border-color: #e8edc8;
}
.aiv-zone__icon {
  font-size: 30rpx;
  color: rgba(255, 255, 255, 0.86);
  line-height: 1;
}
.aiv-zone__t {
  font-size: 21rpx;
  color: rgba(255, 255, 255, 0.82);
  line-height: 1.3;
  text-align: center;
  white-space: nowrap;
}
.aiv-zone.is-send-on .aiv-zone__t,
.aiv-zone.is-cancel-on .aiv-zone__t,
.aiv-zone.is-text-on .aiv-zone__t {
  color: #ffffff;
  font-weight: 600;
}
.aiv-dots {
  margin-top: 40rpx;
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.aiv-dots__item {
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.82);
  animation: aivBlink 1.2s infinite;
}
.aiv-dots__item.d2 {
  animation-delay: 0.2s;
}
.aiv-dots__item.d3 {
  animation-delay: 0.4s;
}
@keyframes aivBlink {
  0%,
  80%,
  100% {
    opacity: 0.28;
  }
  40% {
    opacity: 1;
  }
}
</style>
