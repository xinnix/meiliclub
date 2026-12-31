<script setup lang="ts">
import type { OrderBeauticianGuideResponse } from '@meiliclub/shared'
import { computed } from 'vue'
import AdvisorCell from '@/components/AdvisorCell.vue'

/**
 * 购后引导加美容师企微卡片（支付结果页主卡 + 订单详情页常驻卡）：
 * - 仅当后端返回 shouldGuide=true 且 delivery 有效时渲染；
 * - 优先展示归属美容师头像/姓名/职务/门店名 + AdvisorCell（插件半屏直加 / 二维码长按识别）；
 * - 二级降级为门店活码时切换为门店美容师引导文案。
 */
const props = withDefaults(
  defineProps<{
    guide?: OrderBeauticianGuideResponse | null
    compact?: boolean
  }>(),
  {
    guide: null,
    compact: false,
  },
)

const isVisible = computed(() => {
  const g = props.guide
  if (!g?.shouldGuide || !g.delivery) return false
  return Boolean(g.delivery.configId || g.delivery.qrUrl)
})

const isStoreFallback = computed(() => props.guide?.targetType === 'STORE')

const headlineText = computed(() =>
  isStoreFallback.value ? '添加门店美容师企微' : '添加您的专属美容师企微',
)

const subtitleText = computed(() =>
  isStoreFallback.value ? '获取一对一护肤指导与订单售后协助' : '获取一对一护肤方案与售后贴心服务',
)

const avatarLetter = computed(() => {
  const name = props.guide?.staff?.name?.trim()
  return name ? name.slice(0, 1) : '美'
})
</script>

<template>
  <view v-if="isVisible && guide?.delivery" class="guide-card" :class="{ compact }">
    <view class="guide-head">
      <text class="guide-badge">{{ isStoreFallback ? '门店服务' : '专属美容师' }}</text>
      <text v-if="guide.storeName" class="guide-store">{{ guide.storeName }}</text>
    </view>

    <text class="guide-title serif-display">{{ headlineText }}</text>
    <text class="guide-sub">{{ subtitleText }}</text>

    <view v-if="guide.staff" class="staff-row">
      <image
        v-if="guide.staff.avatar"
        class="staff-avatar"
        :src="guide.staff.avatar"
        mode="aspectFill"
      />
      <view v-else class="staff-avatar staff-avatar--letter">
        <text class="staff-avatar-text">{{ avatarLetter }}</text>
      </view>
      <view class="staff-meta">
        <view class="staff-name-row">
          <text class="staff-name">{{ guide.staff.name }}</text>
          <text v-if="guide.staff.title" class="staff-title">{{ guide.staff.title }}</text>
        </view>
        <text class="staff-hint">下单已为您绑定归属，添加企微随时联系</text>
      </view>
    </view>

    <view class="cell-wrap">
      <AdvisorCell :delivery="guide.delivery" :employee-id="guide.staff?.employeeId ?? undefined" />
    </view>
  </view>
</template>

<style lang="scss" scoped>
.guide-card {
  width: 100%;
  box-sizing: border-box;
  margin-top: 28rpx;
  padding: 32rpx;
  border-radius: 32rpx;
  background: linear-gradient(160deg, $mc-lilac-tint 0%, $mc-paper 100%);
  border: 1rpx solid rgba(110, 71, 176, 0.25);
  box-shadow: 0 12rpx 36rpx rgba(79, 61, 120, 0.08);
  text-align: left;

  &.compact {
    margin-top: 24rpx;
    padding: 28rpx;
    border-radius: 24rpx;
  }
}

.guide-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 12rpx;
}

.guide-badge {
  flex-shrink: 0;
  font-size: 22rpx;
  font-weight: 600;
  color: $mc-purple;
  background: $mc-lilac;
  padding: 5rpx 18rpx;
  border-radius: 999rpx;
}

.guide-store {
  font-size: 24rpx;
  color: $mc-ink-2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.5;
}

.guide-title {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  color: $mc-purple-deep;
  line-height: 1.35;
}

.guide-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: $mc-ink-2;
  line-height: 1.5;
}

.staff-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-top: 24rpx;
  padding: 20rpx;
  border-radius: 20rpx;
  background: rgba(255, 255, 255, 0.85);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
}

.staff-avatar {
  width: 84rpx;
  height: 84rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: $mc-lime-soft;
}

.staff-avatar--letter {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid rgba(107, 122, 42, 0.35);
}

.staff-avatar-text {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: $mc-lime-ink;
}

.staff-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.staff-name-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
}

.staff-name {
  font-size: 28rpx;
  font-weight: 700;
  color: $mc-ink;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.staff-title {
  flex-shrink: 0;
  font-size: 22rpx;
  font-weight: 600;
  color: $mc-purple;
  background: $mc-lilac;
  padding: 3rpx 14rpx;
  border-radius: 999rpx;
}

.staff-hint {
  font-size: 24rpx;
  color: $mc-ink-2;
  line-height: 1.5;
}

.cell-wrap {
  margin-top: 24rpx;
}
</style>
