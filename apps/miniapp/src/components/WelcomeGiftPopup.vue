<script setup lang="ts">
import type { WelcomeGiftPackItemView, WelcomeGiftPackView } from '@/api/welcome-gift'
import { computed } from 'vue'
import { markWelcomeGiftPopupDismissedToday } from '@/utils/welcome-gift-popup'

interface Props {
  pack: WelcomeGiftPackView
}

const props = defineProps<Props>()
const emit = defineEmits<{
  close: []
  openPack: []
}>()

const KIND_LABEL: Record<string, string> = {
  MALL_DISCOUNT: '商城券',
  STORE_VISIT: '到店体验',
  REDEEM: '兑换卡',
}

const previewItems = computed(() => props.pack.items.slice(0, 3))
const totalCount = computed(() =>
  props.pack.items.reduce((sum, item) => sum + (item.quantity || 1), 0),
)

function fmtYuan(fen: number): string {
  if (fen <= 0) return '免费'
  return fen % 100 === 0 ? `${fen / 100}` : (fen / 100).toFixed(2)
}

function itemBadgeValue(item: WelcomeGiftPackItemView): string {
  const t = item.template
  if (t.kind === 'MALL_DISCOUNT') {
    return t.discountFen > 0 ? `¥${fmtYuan(t.discountFen)}` : '优惠'
  }
  if (t.kind === 'STORE_VISIT') {
    return t.displayPriceFen > 0 ? `¥${fmtYuan(t.displayPriceFen)}` : '到店礼'
  }
  return '免费兑'
}

function itemSubline(item: WelcomeGiftPackItemView): string {
  const t = item.template
  if (t.kind === 'MALL_DISCOUNT') {
    const threshold = t.minOrderFen > 0 ? `满 ¥${fmtYuan(t.minOrderFen)} 可用` : '无门槛立减'
    return t.applyScopeSummary ? `${threshold} · ${t.applyScopeSummary}` : threshold
  }
  if (t.kind === 'STORE_VISIT') {
    return t.applyScopeSummary || '先领入券包 · 随时选门店体验'
  }
  return t.applyScopeSummary || '0 元兑换精选好礼'
}

function handleDismiss() {
  markWelcomeGiftPopupDismissedToday(props.pack.id)
  emit('close')
}

function handleOpen() {
  emit('openPack')
}
</script>

<template>
  <view class="wg-mask" @tap="handleDismiss">
    <view class="wg-wrap" @tap.stop>
      <view class="wg-card">
        <view class="wg-hero">
          <image
            v-if="pack.coverImage"
            class="wg-hero-img"
            :src="pack.coverImage"
            mode="aspectFill"
          />
          <view v-else class="wg-hero-fallback">
            <text class="wg-hero-eyebrow">LUOLIH-FEN · WELCOME</text>
            <text class="wg-hero-title">{{ pack.title }}</text>
            <text v-if="pack.subtitle" class="wg-hero-sub">{{ pack.subtitle }}</text>
          </view>
          <view class="wg-pill">
            <text class="wg-pill-text">新人专享 · {{ totalCount }} 份礼遇</text>
          </view>
          <view class="wg-close" @tap="handleDismiss">
            <text class="wg-close-icon">✕</text>
          </view>
        </view>

        <view class="wg-body">
          <template v-if="pack.coverImage">
            <text class="wg-body-title">{{ pack.title }}</text>
            <text v-if="pack.subtitle" class="wg-body-sub">{{ pack.subtitle }}</text>
          </template>

          <view class="wg-items">
            <view
              v-for="item in previewItems"
              :key="item.id"
              class="wg-item"
              :class="item.template.kind === 'STORE_VISIT' ? 'wg-item--store' : 'wg-item--mall'"
            >
              <view class="wg-item-val">
                <text class="wg-item-val-text">{{ itemBadgeValue(item) }}</text>
                <text class="wg-item-kind">{{ KIND_LABEL[item.template.kind] || '礼券' }}</text>
              </view>
              <view class="wg-item-info">
                <text class="wg-item-name">
                  {{ item.template.name }}{{ item.quantity > 1 ? ` ×${item.quantity}` : '' }}
                </text>
                <text class="wg-item-desc">{{ itemSubline(item) }}</text>
              </view>
            </view>
          </view>

          <text v-if="pack.items.length > 3" class="wg-more">
            等共 {{ totalCount }} 张礼券，进入详情一键全领
          </text>

          <view class="wg-actions">
            <view class="wg-btn-primary" @tap="handleOpen">
              <text class="wg-btn-primary-text">一键领取新人礼</text>
            </view>
            <view class="wg-btn-later" @tap="handleDismiss">
              <text class="wg-btn-later-text">暂不领取</text>
            </view>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.wg-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(28, 28, 34, 0.62);
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
}

.wg-wrap {
  width: 100%;
  padding: 0 36rpx;
  display: flex;
  justify-content: center;
}

.wg-card {
  width: 620rpx;
  max-width: 88vw;
  background: #ffffff;
  border-radius: 32rpx;
  overflow: hidden;
  box-shadow: 0 16rpx 48rpx rgba(28, 28, 34, 0.22);
}

.wg-hero {
  position: relative;
  width: 100%;
  min-height: 240rpx;
}

.wg-hero-img {
  width: 100%;
  height: 260rpx;
  display: block;
}

.wg-hero-fallback {
  padding: 56rpx 36rpx 64rpx;
  background: linear-gradient(155deg, #efe8f7 0%, #f6f5f8 100%);
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.wg-hero-eyebrow {
  font-size: 24rpx;
  letter-spacing: 4rpx;
  color: #6e47b0;
  font-weight: 600;
}

.wg-hero-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 40rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.3;
}

.wg-hero-sub {
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.5;
}

.wg-pill {
  position: absolute;
  left: 28rpx;
  bottom: 20rpx;
  background: rgba(255, 255, 255, 0.94);
  border: 1rpx solid rgba(110, 71, 176, 0.25);
  border-radius: 999rpx;
  padding: 6rpx 22rpx;
}

.wg-pill-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
}

.wg-close {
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

.wg-close-icon {
  color: #ffffff;
  font-size: 24rpx;
}

.wg-body {
  padding: 28rpx 32rpx 32rpx;
  display: flex;
  flex-direction: column;
}

.wg-body-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.wg-body-sub {
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.5;
}

.wg-items {
  margin-top: 20rpx;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.wg-item {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 18rpx 20rpx;
  border-radius: 20rpx;
  background: #f6f5f8;
  border: 1rpx solid rgba(110, 71, 176, 0.14);

  &.wg-item--store {
    background: #efe8f7;
    border-color: rgba(110, 71, 176, 0.24);
  }
}

.wg-item-val {
  min-width: 118rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  border-right: 1rpx dashed rgba(110, 71, 176, 0.28);
  padding-right: 16rpx;
  flex-shrink: 0;
}

.wg-item-val-text {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #6e47b0;
}

.wg-item-kind {
  margin-top: 2rpx;
  font-size: 22rpx;
  color: #5c5c64;
}

.wg-item-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.wg-item-name {
  font-size: 26rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wg-item-desc {
  font-size: 24rpx;
  color: #5c5c64;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.4;
}

.wg-more {
  margin-top: 14rpx;
  text-align: center;
  font-size: 24rpx;
  color: #5c5c64;
}

.wg-actions {
  margin-top: 26rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.wg-btn-primary {
  height: 84rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    opacity: 0.85;
  }
}

.wg-btn-primary-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 2rpx;
}

.wg-btn-later {
  padding: 8rpx 0;
  display: flex;
  justify-content: center;
}

.wg-btn-later-text {
  font-size: 24rpx;
  color: #8a8a92;
}
</style>
