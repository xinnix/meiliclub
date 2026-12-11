<script setup lang="ts">
import type { ChannelLiveCode, ChannelStoreStaff } from '@/api/channel'
import { computed } from 'vue'
import { BEAUTICIAN_GUIDE_HEADLINE, resolveBeauticianGuideState } from './beautician-guide'

/**
 * 美容师卡三态（触点归一 B4 抽取，绑门店补全 B2 复用）：
 * 有美容师显卡（avatar/职务，企微好友关系已由活码线建立，不再引导加好友）/
 * 无美容师有启用中活码显「加门店美容师」（previewImage 长按识别）/ 都无不渲染。
 * highlight=true 为高亮引导形态（B2 挂点① bound 页顶卡）：lilac 渐变底 +
 * 引导标题 + 可关闭（emit close，频控由调用方落 storage）。
 */
const props = withDefaults(
  defineProps<{
    /** 绑定的门店美容师；null = 未绑美容师 */
    staff?: ChannelStoreStaff | null
    /** 门店活码（仅 status=ACTIVE 可长按识别引导） */
    liveCode?: ChannelLiveCode | null
    /** 已同步测肤报告（staff 态右上角 pill） */
    hasReport?: boolean
    /** 高亮引导形态（可关闭） */
    highlight?: boolean
  }>(),
  {
    staff: null,
    liveCode: null,
    hasReport: false,
    highlight: false,
  },
)

const emit = defineEmits<{ close: [] }>()

const state = computed(() => resolveBeauticianGuideState(props.staff, props.liveCode))

function avatarLetter(name: string): string {
  return name.trim().slice(0, 1) || '美'
}

// ─── 美容师引导：活码长按识别（AdvisorCell QR 兜底同款交互）──────

function previewLiveQr() {
  const url = props.liveCode?.qrUrl
  if (!url) {
    uni.showToast({ title: '二维码生成中', icon: 'none' })
    return
  }
  uni.previewImage({ urls: [url] })
}
</script>

<template>
  <!-- 有美容师：显卡 -->
  <view v-if="state === 'staff' && staff" class="advisor glass-card">
    <image v-if="staff.avatar" class="avatar" :src="staff.avatar" mode="aspectFill" />
    <view v-else class="avatar">{{ avatarLetter(staff.name) }}</view>
    <view class="advisor-meta">
      <view class="advisor-name-row">
        <text class="advisor-name">{{ staff.name }}</text>
        <text v-if="staff.title" class="advisor-title">{{ staff.title }}</text>
      </view>
      <text class="advisor-sub">你的专属美容师，企微保持联系</text>
    </view>
    <text v-if="hasReport" class="sync-pill">已同步报告</text>
  </view>

  <!-- 无美容师 + 门店活码启用：加门店美容师（highlight 为高亮引导形态） -->
  <view v-else-if="state === 'add'" class="advisor guide glass-card" :class="{ highlight }">
    <view v-if="highlight" class="highlight-close" @tap="emit('close')">
      <text class="highlight-close-text">✕</text>
    </view>
    <text v-if="highlight" class="highlight-title">{{ BEAUTICIAN_GUIDE_HEADLINE }}</text>
    <view class="guide-head">
      <view class="avatar add"><text class="avatar-plus">+</text></view>
      <view class="advisor-meta">
        <text class="advisor-name">添加门店美容师</text>
        <text class="advisor-sub">长按识别加上谁，谁就是你的专属美容师</text>
      </view>
    </view>
    <view class="qr-btn" @tap="previewLiveQr">
      <text class="qr-btn-text">加门店美容师</text>
    </view>
  </view>

  <!-- 都无：不渲染 -->
</template>

<style lang="scss" scoped>
/* 玻璃卡通用材质见 App.vue .glass-card */
.advisor {
  display: flex;
  align-items: center;
  gap: 22rpx;
  padding: 28rpx;
  margin-bottom: 24rpx;

  &.guide {
    flex-direction: column;
    align-items: stretch;
    gap: 20rpx;
  }

  /* 高亮引导（B2 挂点①）：lilac 渐变底 + 引导标题，比普通卡醒目 */
  &.highlight {
    position: relative;
    background: linear-gradient(160deg, #f3ecfa 0%, #efe8f7 45%, #e9ddf6 100%);
    border-color: rgba(110, 71, 176, 0.35);
    box-shadow: 0 16rpx 40rpx rgba(110, 71, 176, 0.12);
  }
}

.highlight-close {
  position: absolute;
  top: 16rpx;
  right: 20rpx;
  width: 48rpx;
  height: 48rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.5;
  }
}

.highlight-close-text {
  font-size: 28rpx;
  line-height: 1;
  color: #8a8a92;
}

.highlight-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: #57368e;
  padding-right: 48rpx;
}

.guide-head {
  display: flex;
  align-items: center;
  gap: 22rpx;
}

.avatar {
  width: 84rpx;
  height: 84rpx;
  border-radius: 50%;
  background: #e8edc8;
  border: 1rpx solid rgba(163, 178, 82, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #4d5817;

  &.add {
    background: #efe8f7;
    border-color: rgba(210, 194, 232, 0.8);
  }
}

.avatar-plus {
  font-size: 40rpx;
  font-weight: 400;
  color: #6e47b0;
  line-height: 1;
}

.advisor-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.advisor-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}

.advisor-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 职务 pill：lilac 底紫字（同首页 staff-title 材质） */
.advisor-title {
  flex-shrink: 0;
  font-size: 20rpx;
  font-weight: 600;
  color: #6e47b0;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 2rpx 12rpx;
  white-space: nowrap;
}

.advisor-sub {
  font-size: 22rpx;
  color: #8a8a92;
}

/* 「已同步报告」pill：lilac 底紫字（演示 .sync） */
.sync-pill {
  flex-shrink: 0;
  font-size: 20rpx;
  font-weight: 600;
  color: #6e47b0;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 6rpx 16rpx;
  white-space: nowrap;
}

/* 加门店美容师按钮：黑 pill（形态对齐 AdvisorCell QR 兜底），点击 previewImage 长按识别 */
.qr-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 88rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.8;
  }
}

.qr-btn-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}
</style>
