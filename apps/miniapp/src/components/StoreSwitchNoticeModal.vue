<script setup lang="ts">
import type { ChannelSwitchNotice } from '@/api/channel'
import { computed } from 'vue'
import { buildSwitchNoticeText } from '@/utils/switch-notice'

interface Props {
  notice: ChannelSwitchNotice
}

const props = defineProps<Props>()
const emit = defineEmits<{
  close: []
}>()

const noticeText = computed(() => buildSwitchNoticeText(props.notice))

function handleClose() {
  emit('close')
}
</script>

<template>
  <view class="ss-mask" @tap="handleClose">
    <view class="ss-wrap" @tap.stop>
      <view class="ss-card">
        <view class="ss-hero">
          <text class="ss-eyebrow">STORE SWITCHED</text>
          <text class="ss-title">门店与美容师已切换</text>
          <view class="ss-close" @tap="handleClose">
            <text class="ss-close-icon">✕</text>
          </view>
        </view>

        <view class="ss-body">
          <text class="ss-desc">{{ noticeText }}</text>

          <view class="ss-summary">
            <view class="ss-summary-row">
              <text class="ss-summary-label">新门店</text>
              <text class="ss-summary-value">{{ notice.storeName }}</text>
            </view>
            <view class="ss-summary-row">
              <text class="ss-summary-label">新美容师</text>
              <text class="ss-summary-value">{{ notice.staffName }}</text>
            </view>
            <view class="ss-summary-row">
              <text class="ss-summary-label">剩余换绑次数</text>
              <text class="ss-summary-value">{{ notice.remainingRebinds }} 次</text>
            </view>
          </view>

          <view class="ss-btn-primary" @tap="handleClose">
            <text class="ss-btn-primary-text">我知道了</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.ss-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(28, 28, 34, 0.62);
  z-index: 10002;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
  box-sizing: border-box;
}

.ss-wrap {
  width: 100%;
  padding: 0 36rpx;
  display: flex;
  justify-content: center;
  box-sizing: border-box;
}

.ss-card {
  width: 620rpx;
  max-width: 88vw;
  background: #ffffff;
  border-radius: 32rpx;
  overflow: hidden;
  box-shadow: 0 16rpx 48rpx rgba(28, 28, 34, 0.22);
}

.ss-hero {
  position: relative;
  padding: 44rpx 36rpx 36rpx;
  background: linear-gradient(155deg, $mc-lilac 0%, $mc-lilac-tint 100%);
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.ss-eyebrow {
  font-size: 24rpx;
  letter-spacing: 4rpx;
  color: $mc-purple;
  font-weight: 600;
}

.ss-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 38rpx;
  font-weight: 700;
  color: $mc-ink;
  line-height: 1.3;
}

.ss-close {
  position: absolute;
  top: 18rpx;
  right: 18rpx;
  width: 48rpx;
  height: 48rpx;
  border-radius: 50%;
  background: rgba(28, 28, 34, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
}

.ss-close-icon {
  color: #ffffff;
  font-size: 24rpx;
}

.ss-body {
  padding: 28rpx 32rpx 32rpx;
  display: flex;
  flex-direction: column;
}

.ss-desc {
  font-size: 26rpx;
  color: $mc-ink-2;
  line-height: 1.6;
}

.ss-summary {
  margin-top: 20rpx;
  padding: 18rpx 22rpx;
  border-radius: 20rpx;
  background: $mc-bg;
  border: 1rpx solid rgba(110, 71, 176, 0.14);
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.ss-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.ss-summary-label {
  font-size: 24rpx;
  color: $mc-mute;
}

.ss-summary-value {
  font-size: 26rpx;
  font-weight: 600;
  color: $mc-ink;
  text-align: right;
}

.ss-btn-primary {
  margin-top: 26rpx;
  height: 84rpx;
  border-radius: 999rpx;
  background: $mc-cta;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    opacity: 0.85;
  }
}

.ss-btn-primary-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 2rpx;
}
</style>
