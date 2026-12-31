<script setup lang="ts">
import type { GiftCard, PointsSummary } from '@/api/points'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { giftApi, pointsApi } from '@/api/points'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const isLoggedIn = ref(false)
const summary = ref<PointsSummary | null>(null)
const gifts = ref<GiftCard[]>([])
const giftsError = ref(false)
const loading = ref(true)

const levelText = computed(() => summary.value?.level?.name || '普通会员')

async function loadGifts() {
  try {
    const giftRes = await giftApi.list()
    gifts.value = giftRes.data || []
    giftsError.value = false
  } catch (error: any) {
    giftsError.value = true
    console.error('礼品加载失败:', error)
    uni.showToast({ title: '礼品加载失败', icon: 'none' })
  }
}

onShow(async () => {
  isLoggedIn.value = !!uni.getStorageSync('token')
  loading.value = true
  // 礼品公开可见；积分摘要需登录
  const summaryTask = isLoggedIn.value
    ? pointsApi.getSummary()
    : Promise.resolve({ data: null } as any)
  await loadGifts()
  try {
    const summaryRes = await summaryTask
    summary.value = summaryRes.data
  } catch (error: any) {
    console.error('积分摘要加载失败:', error)
  } finally {
    loading.value = false
  }
})

onPullDownRefresh(async () => {
  try {
    const [giftRes, summaryRes] = await Promise.all([
      giftApi.list(),
      isLoggedIn.value ? pointsApi.getSummary() : Promise.resolve({ data: null } as any),
    ])
    gifts.value = giftRes.data || []
    giftsError.value = false
    summary.value = summaryRes.data
  } catch (error: any) {
    console.error('下拉刷新失败:', error)
    uni.showToast({ title: '刷新失败', icon: 'none' })
  } finally {
    uni.stopPullDownRefresh()
  }
})

function requireLogin(): boolean {
  if (isLoggedIn.value) return true
  uni.navigateTo({ url: '/pages/login' })
  return false
}

function goLedger() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/points/ledger' })
}

function goOrders() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/points/orders' })
}

function goRedeem(gift: GiftCard) {
  if (!requireLogin()) return
  if (gift.stock <= 0) {
    uni.showToast({ title: '该礼品已售罄', icon: 'none' })
    return
  }
  uni.navigateTo({ url: `/pages/points/confirm?id=${gift.id}` })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">积分商城</text>
    <!-- 余额 + 等级卡 -->
    <view class="balance-card" @tap="goLedger">
      <view class="balance-left">
        <text class="balance-label">我的积分</text>
        <text class="balance-value">{{ isLoggedIn && summary ? summary.pointsBalance : '—' }}</text>
      </view>
      <view class="balance-right">
        <view class="level-badge">
          <text class="level-text">{{ isLoggedIn ? levelText : '未登录' }}</text>
        </view>
        <text
          v-if="isLoggedIn && summary?.nextLevel && summary.nextGapGrowth != null"
          class="level-gap"
        >
          还差 {{ summary.nextGapGrowth }} 成长值升级{{ summary.nextLevel.name }}
        </text>
        <text v-if="isLoggedIn" class="ledger-link">积分明细 ›</text>
      </view>
    </view>

    <!-- 兑换记录入口 -->
    <view class="orders-entry" @tap="goOrders">
      <text class="orders-entry-text">兑换记录</text>
      <view class="menu-arrow" />
    </view>

    <!-- 礼品网格 -->
    <view v-if="loading" class="loading-text">加载中...</view>
    <view v-else-if="giftsError" class="section-error" @tap="loadGifts">
      <text class="section-error-text">礼品加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="gifts.length === 0" class="empty-text">暂无可兑换礼品</view>
    <view v-else class="gift-grid">
      <view
        v-for="gift in gifts"
        :key="gift.id"
        class="gift-card"
        :class="{ soldout: gift.stock <= 0 }"
        @tap="goRedeem(gift)"
      >
        <image
          class="gift-cover"
          :src="gift.coverImage || '/static/default-gift.png'"
          mode="aspectFill"
        />
        <view class="gift-info">
          <text class="gift-name">{{ gift.name }}</text>
          <view class="gift-bottom">
            <text class="gift-price">
              {{ gift.pointsPrice }} 积分
              <text v-if="(gift.cashPriceFen ?? 0) > 0" class="gift-cash">
                + ¥{{ ((gift.cashPriceFen ?? 0) / 100).toFixed(2) }}
              </text>
            </text>
            <text v-if="gift.stock <= 0" class="gift-soldout">售罄</text>
            <text v-else-if="gift.stock <= 5" class="gift-stock-low">仅剩 {{ gift.stock }} 件</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

/* 余额卡 */
.balance-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  border-radius: 24rpx;
  padding: 40rpx 36rpx;
  margin-bottom: 24rpx;

  &:active {
    opacity: 0.9;
  }
}

.balance-left {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  min-width: 0;
}

.balance-label {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.8);
}

.balance-value {
  font-size: 72rpx;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.1;
}

.balance-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10rpx;
  min-width: 0;
}

.level-badge {
  padding: 8rpx 24rpx;
  background: rgba(255, 255, 255, 0.22);
  border-radius: 28rpx;
}

.level-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #ffffff;
}

.level-gap {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.85);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ledger-link {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.8);
}

/* 兑换记录入口 */
.orders-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 28rpx 32rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);

  &:active {
    opacity: 0.7;
  }
}

.orders-entry-text {
  font-size: 32rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.menu-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 4rpx solid #e6e6ec;
  border-right: 4rpx solid #e6e6ec;
  transform: rotate(45deg);
}

/* 礼品网格 */
.gift-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 20rpx;
}

.gift-card {
  background: #ffffff;
  border-radius: 24rpx;
  overflow: hidden;
  border: 2rpx solid rgba(42, 42, 46, 0.08);

  &:active {
    opacity: 0.8;
  }

  &.soldout {
    opacity: 0.55;
  }
}

.gift-cover {
  width: 100%;
  height: 320rpx;
  background: rgba(210, 194, 232, 0.4);
}

.gift-info {
  padding: 20rpx 24rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.gift-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gift-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
}

.gift-price {
  font-size: 26rpx;
  font-weight: 700;
  color: #6e47b0;
  white-space: nowrap;
}

.gift-cash {
  font-size: 24rpx;
}

.gift-soldout {
  font-size: 24rpx;
  color: $mc-mute;
}

.gift-stock-low {
  font-size: 24rpx;
  color: $mc-warning;
}

.loading-text,
.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #8a8a92;
}

.section-error {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  margin: 40rpx 32rpx 0;
  padding: 24rpx;
  background: #ffffff;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
  border-radius: 24rpx;

  &:active {
    opacity: 0.6;
  }
}

.section-error-text {
  font-size: 24rpx;
  color: #5c5c64;
}

.section-error-retry {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}
</style>
