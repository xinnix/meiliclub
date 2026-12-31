<script setup lang="ts">
import type { ChannelsLiveCardView } from '@/composables/useChannelsLive'
import { computed, onMounted, ref } from 'vue'
import {
  formatNoticeStartTime,
  getChannelsLiveSnapshot,
  openChannelsLive,
  pickChannelsLiveCardView,
  reserveChannelsLive,
} from '@/composables/useChannelsLive'
import { CHANNELS_FINDER_USER_NAME } from '@/config/channels'

/**
 * 视频号直播卡（首页插位）
 * - 三态：直播中 → 进入直播间；有可预约预告 → 封面+开播时间+预约；其余不渲染
 * - 降级红线：配置缺 sph id / wx API 不存在 / 接口 fail（100008 等）/ 非微信端
 *   一律静默不渲染，禁止报错提示（逻辑见 useChannelsLive）
 * - 点击回调直接用挂载时缓存的数据调 wx.openChannelsLive / reserveChannelsLive
 *   （官方明确 get 类回调不继承用户点击事件）
 */
const view = ref<ChannelsLiveCardView | null>(null)

const noticeTimeText = computed(() =>
  view.value?.kind === 'notice' ? formatNoticeStartTime(view.value.startTime) : '',
)

onMounted(async () => {
  const snapshot = await getChannelsLiveSnapshot()
  // 快照 null（未配置/非微信端）或接口 fail 时 pick 返回 null → 整卡不渲染
  view.value = pickChannelsLiveCardView(snapshot?.live ?? null, snapshot?.notice ?? null)
})

/** 进入直播间：点击回调里用挂载时缓存的配置直调 wx.openChannelsLive（其 get 回调不继承点击事件） */
function enterLive() {
  if (view.value?.kind !== 'live') return
  openChannelsLive(CHANNELS_FINDER_USER_NAME)
}

function reserveNotice() {
  if (view.value?.kind !== 'notice') return
  reserveChannelsLive(view.value.noticeId)
}
</script>

<template>
  <view v-if="view" class="px-4 pt-3">
    <!-- 直播中：整卡可点进直播间 -->
    <view v-if="view.kind === 'live'" class="channels-card" @tap="enterLive">
      <view class="live-badge">
        <text class="live-badge-text">直播中</text>
      </view>
      <view class="channels-info">
        <text class="channels-title">{{ view.nickname || '品牌直播间' }}</text>
        <text class="channels-sub">正在直播 · 进来聊聊</text>
      </view>
      <view class="channels-cta">
        <text class="channels-cta-text">进入直播间 ›</text>
      </view>
    </view>

    <!-- 预告：封面 + 开播时间 + 预约 -->
    <view v-else class="channels-card" @tap="reserveNotice">
      <image v-if="view.headUrl" class="notice-cover" :src="view.headUrl" mode="aspectFill" />
      <view v-else class="notice-cover notice-cover-fallback">
        <text class="notice-cover-glyph">播</text>
      </view>
      <view class="channels-info">
        <view class="notice-badge-row">
          <view class="notice-badge">
            <text class="notice-badge-text">直播预告</text>
          </view>
          <text v-if="noticeTimeText" class="notice-time">{{ noticeTimeText }} 开播</text>
        </view>
        <text class="channels-sub">订阅开播提醒，不错过直播</text>
      </view>
      <view class="channels-cta">
        <text class="channels-cta-text">预约直播</text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
/* 卡片风格跟随首页白卡语言：白底 + 发丝线 + 40rpx 圆角 */
.channels-card {
  display: flex;
  align-items: center;
  gap: 20rpx;
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 40rpx;
  box-shadow: 0 10rpx 28rpx rgba(79, 61, 120, 0.05);
  padding: 24rpx 28rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

/* 直播中徽标：品牌紫底白字 */
.live-badge {
  flex-shrink: 0;
  background: #6e47b0;
  border-radius: 10rpx;
  padding: 8rpx 16rpx;
}

.live-badge-text {
  font-size: 22rpx;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: 2rpx;
}

/* 预告封面：160rpx 方图，无封面时浅紫占位（跟随首页无图占位惯例） */
.notice-cover {
  width: 120rpx;
  height: 120rpx;
  border-radius: 16rpx;
  background: rgba(110, 71, 176, 0.08);
  flex-shrink: 0;
}

.notice-cover-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}

.notice-cover-glyph {
  font-size: 40rpx;
  font-weight: 700;
  color: #6e47b0;
}

.channels-info {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  min-width: 0;
  flex: 1;
}

.notice-badge-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.notice-badge {
  background: #efe8f7;
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
  flex-shrink: 0;
}

.notice-badge-text {
  font-size: 22rpx;
  color: #6e47b0;
  font-weight: 600;
  letter-spacing: 1rpx;
}

.notice-time {
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.5;
}

.channels-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.channels-sub {
  font-size: 24rpx;
  color: #5c5c64;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.5;
}

/* CTA：黑 pill（跟随 brand-cta / login-entry 同款） */
.channels-cta {
  flex-shrink: 0;
  background: #1c1c22;
  border-radius: 999rpx;
  padding: 16rpx 26rpx;
}

.channels-cta-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 1rpx;
}
</style>
