<script setup lang="ts">
import type { StaffGift, StaffPointsSummary } from '@/api/staff-points'
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { staffGiftList, staffPointsSummary } from '@/api/staff-points'
import { getStaffSession } from '@/utils/staff-session'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

/**
 * 员工积分商城（D5-B 员工钱包兑换的承接页）：
 * staffapp「我的积分 → 去兑换」跳入（App.onShow 已把 extraData 的员工会话落 storage），
 * 本页展示员工销售积分余额 + 共用礼品目录，选中礼品去确认页下单。
 * 员工单为纯积分兑换（积分+现金礼品不可用），无支付环节，下单即 PAID。
 */

const sessionName = ref('')
const hasSession = ref(false)
const summary = ref<StaffPointsSummary | null>(null)
const gifts = ref<StaffGift[]>([])
const loading = ref(true)
const giftsError = ref(false)

async function loadSummary() {
  try {
    summary.value = await staffPointsSummary()
  } catch (error: any) {
    // 会话过期/接口异常：清空摘要，页面展示引导态（错误信息在兑换时也会拦截）
    summary.value = null
    if (String(error?.message || '').includes('重新进入')) {
      uni.showToast({ title: error.message, icon: 'none' })
    }
  }
}

async function loadGifts() {
  try {
    gifts.value = (await staffGiftList()) || []
    giftsError.value = false
  } catch {
    giftsError.value = true
  }
}

onShow(async () => {
  const session = getStaffSession()
  hasSession.value = !!session
  sessionName.value = session?.name || ''
  loading.value = true
  await Promise.all([loadSummary(), loadGifts()])
  loading.value = false
})

function goLedgerHint() {
  // 明细在员工端（罗丽芬员工App「我的积分」）；本页专注兑换
  uni.showToast({ title: '积分明细请到员工端「我的积分」查看', icon: 'none' })
}

function goOrders() {
  uni.navigateTo({ url: '/pages/staff-points/orders' })
}

function goConfirm(gift: StaffGift) {
  if (!summary.value?.hasAccount) {
    uni.showToast({ title: '暂无员工积分账户，无法兑换', icon: 'none' })
    return
  }
  if (gift.stock <= 0) {
    uni.showToast({ title: '该礼品已售罄', icon: 'none' })
    return
  }
  if ((gift.cashPriceFen ?? 0) > 0) {
    uni.showToast({ title: '积分+现金礼品暂不支持员工钱包兑换', icon: 'none' })
    return
  }
  uni.navigateTo({ url: `/pages/staff-points/confirm?id=${gift.id}` })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">员工积分商城</text>

    <!-- 无会话：引导态（正常入口是员工端跳转，直接打开时展示引导） -->
    <view v-if="!hasSession" class="guide-card">
      <text class="guide-title">员工积分兑换</text>
      <text class="guide-text">
        请在罗丽芬员工端「我的积分」页点击「去兑换」进入，即可使用销售积分兑换礼品。
      </text>
    </view>

    <template v-else>
      <!-- 员工余额卡 -->
      <view class="balance-card">
        <view class="balance-left">
          <text class="balance-label">{{ sessionName || '我的' }}的销售积分</text>
          <text class="balance-value">
            {{ summary?.hasAccount ? summary.balance : '—' }}
          </text>
          <text v-if="summary?.hasAccount" class="balance-sub">
            累计 {{ summary.totalEarned }}
          </text>
        </view>
        <view class="balance-right" @tap="goLedgerHint">
          <text class="ledger-link">明细在员工端 ›</text>
        </view>
      </view>

      <!-- 兑换记录入口 -->
      <view class="orders-entry" @tap="goOrders">
        <text class="orders-entry-text">我的兑换</text>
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
          :class="{ 'soldout': gift.stock <= 0, 'cash-gift': (gift.cashPriceFen ?? 0) > 0 }"
          @tap="goConfirm(gift)"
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
              <text v-else-if="gift.stock <= 5" class="gift-stock-low"
                >仅剩 {{ gift.stock }} 件</text
              >
            </view>
            <text v-if="(gift.cashPriceFen ?? 0) > 0" class="gift-staff-note">
              员工钱包不可兑
            </text>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

/* 引导态 */
.guide-card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 60rpx 40rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
}

.guide-title {
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.guide-text {
  font-size: 26rpx;
  color: #8a8a92;
  line-height: 1.7;
}

/* 余额卡（沿用顾客积分页的紫渐变卡语言） */
.balance-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  border-radius: 24rpx;
  padding: 40rpx 36rpx;
  margin-bottom: 24rpx;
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
}

.balance-sub {
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.72);
}

.balance-right {
  padding: 12rpx 0;
  &:active {
    opacity: 0.7;
  }
}

.ledger-link {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.85);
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
    opacity: 0.8;
  }
}

.orders-entry-text {
  font-size: 28rpx;
  color: #2a2a2e;
  font-weight: 600;
}

.menu-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 4rpx solid #e6e6ec;
  border-right: 4rpx solid #e6e6ec;
  transform: rotate(45deg);
  flex-shrink: 0;
}

.loading-text,
.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #8a8a92;
}

.section-error {
  text-align: center;
  padding: 100rpx 0;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.section-error-text {
  font-size: 26rpx;
  color: #8a8a92;
}

.section-error-retry {
  font-size: 26rpx;
  color: #6e47b0;
  font-weight: 600;
}

/* 礼品网格（与顾客积分商城同语言） */
.gift-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 20rpx;
}

.gift-card {
  width: calc(50% - 10rpx);
  background: #ffffff;
  border-radius: 24rpx;
  overflow: hidden;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
  box-sizing: border-box;

  &:active {
    opacity: 0.85;
  }

  &.soldout {
    opacity: 0.55;
  }
}

.gift-cover {
  width: 100%;
  height: 280rpx;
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
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.gift-bottom {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
}

.gift-price {
  font-size: 26rpx;
  font-weight: 700;
  color: #6e47b0;
}

.gift-cash {
  font-size: 22rpx;
  color: #8a8a92;
  font-weight: 400;
}

.gift-soldout {
  font-size: 22rpx;
  color: $mc-danger;
}

.gift-stock-low {
  font-size: 22rpx;
  color: $mc-warning;
}

.gift-staff-note {
  font-size: 22rpx;
  color: #8a8a92;
}
</style>
