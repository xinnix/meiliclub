<script setup lang="ts">
import type { MallOrder, OrderBeauticianGuideResponse } from '@/api/mall'
import { onLoad } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { formatPrice, mallApi } from '@/api/mall'
import BeauticianOrderGuideCard from '@/components/BeauticianOrderGuideCard.vue'
import { navigateHome } from '@/utils/nav-entry'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
    usingComponents: {
      'contact-plugin-cell': 'plugin://contactPlugin/cell',
    },
  },
})

const orderNo = ref('')
const payStatus = ref<'success' | 'pending'>('pending')
const order = ref<MallOrder | null>(null)
const beauticianGuide = ref<OrderBeauticianGuideResponse | null>(null)

onLoad(async (options: any) => {
  orderNo.value = options?.orderNo || ''
  payStatus.value = options?.status === 'success' ? 'success' : 'pending'

  if (orderNo.value) {
    // 支付成功立即拉取购后加美容师企微引导（失败静默，不阻断结果页展示）
    if (payStatus.value === 'success') {
      void fetchBeauticianGuide()
    }
    // 支付回调为异步入账，稍等后拉一次真实订单状态
    setTimeout(fetchOrder, 1500)
  }
})

async function fetchBeauticianGuide() {
  if (!orderNo.value) return
  try {
    const res = await mallApi.getOrderBeauticianGuide(orderNo.value)
    beauticianGuide.value = res.data ?? null
  } catch {
    // 引导卡是增值能力，失败静默
  }
}

async function fetchOrder() {
  try {
    const res = await mallApi.getOrder(orderNo.value)
    order.value = res.data
    if (res.data.status !== 'PENDING') {
      payStatus.value = 'success'
      if (!beauticianGuide.value) {
        void fetchBeauticianGuide()
      }
    }
  } catch {
    // 状态查询失败不影响结果页展示
  }
}

function goOrders() {
  // order/list 已去 tabBar（非 tab 页）：redirectTo 替换结果页，避免返回落回「支付成功」页
  uni.redirectTo({
    url: '/pages/order/list',
    fail: () => uni.reLaunch({ url: '/pages/order/list' }),
  })
}

function goDetail() {
  uni.navigateTo({ url: `/pages/order/detail?orderNo=${orderNo.value}` })
}

function goHome() {
  navigateHome()
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <view class="result-wrap">
      <!-- 到账徽章（演示 paid-hero yen-seal：lime-soft 底 + 衬线 ¥ / 环光） -->
      <view class="seal" :class="payStatus === 'success' ? 'success' : 'pending'">
        <text class="seal-text serif-display">{{ payStatus === 'success' ? '¥' : '…' }}</text>
      </view>

      <text class="title serif-display">
        {{ payStatus === 'success' ? '支付成功' : '支付处理中' }}
      </text>
      <text class="subtitle">
        {{
          payStatus === 'success'
            ? '感谢购买，商品将尽快为你安排发货'
            : '支付结果确认中，可在订单列表查看最新状态'
        }}
      </text>

      <!-- 收据卡（演示 receipt：实付 serif 大数字 + 订单号） -->
      <view v-if="order" class="receipt mt-6 rounded-xl p-4">
        <view class="receipt-big">
          <text class="receipt-lab">实付</text>
          <text class="receipt-amt serif-display">¥{{ formatPrice(order.totalAmountFen) }}</text>
        </view>
        <view class="receipt-row">
          <text class="text-sm text-on-surface-variant"> 订单号 </text>
          <text class="text-sm text-on-surface">{{ order.orderNo }}</text>
        </view>
        <view class="detail-link mt-3 flex justify-center" @tap="goDetail">
          <text class="detail-link-text">查看订单详情 ›</text>
        </view>
      </view>

      <!-- 购后引导加美容师企微主卡（未加时出现；已加或无可用活码自动隐藏） -->
      <BeauticianOrderGuideCard :guide="beauticianGuide" />
    </view>

    <view class="btn-group">
      <view class="btn primary" @tap="goOrders">
        <text class="btn-text"> 查看订单 </text>
      </view>
      <view class="btn plain" @tap="goHome">
        <text class="btn-plain-text"> 回到首页 </text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
}

.result-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 100rpx 44rpx calc(180rpx + env(safe-area-inset-bottom));
}

/* 到账徽章（演示 yen-seal） */
.seal {
  width: 176rpx;
  height: 176rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;

  &.success {
    background: #e8edc8;
    box-shadow:
      0 0 0 16rpx rgba(232, 237, 200, 0.5),
      0 0 48rpx rgba(183, 200, 90, 0.3);
  }

  &.pending {
    background: rgba(138, 138, 146, 0.12);
  }
}

.seal-text {
  font-size: 72rpx;
  color: #2a2a2e;
}

.pending .seal-text {
  color: #8a8a92;
}

.title {
  margin-top: 40rpx;
  font-size: 44rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 4rpx;
}

.subtitle {
  margin-top: 16rpx;
  font-size: 26rpx;
  color: #8a8a92;
  text-align: center;
}

/* 收据卡（演示 receipt） */
.receipt {
  width: 100%;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  box-shadow: 0 16rpx 40rpx rgba(79, 61, 120, 0.07);
  text-align: center;
}

.receipt-big {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 16rpx;
  padding-bottom: 16rpx;
}

.receipt-lab {
  font-size: 28rpx;
  color: #5c5c64;
}

.receipt-amt {
  font-size: 44rpx;
  color: #2a2a2e;
  font-variant-numeric: tabular-nums;
}

.receipt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 16rpx;
  border-top: 1rpx solid #e6e6ec;
}

.detail-link-text {
  font-size: 26rpx;
  color: #6e47b0;
  font-weight: 600;
}

.btn-group {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  gap: 24rpx;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.98);
  border-top: 1rpx solid rgba(42, 42, 46, 0.08);
}

.btn {
  flex: 1;
  height: 88rpx;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &.primary {
    background: #1c1c22;
    box-shadow: 0 8rpx 32rpx rgba(28, 28, 34, 0.16);
  }

  &.plain {
    border: 2rpx solid rgba(210, 194, 232, 0.8);
    background: rgba(255, 255, 255, 0.8);
  }
}

.btn-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}

.btn-plain-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #5c5c64;
}
</style>
