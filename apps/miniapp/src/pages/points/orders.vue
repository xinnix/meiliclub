<script setup lang="ts">
import type { RedeemOrder } from '@/api/points'
import { onPullDownRefresh, onReachBottom, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { pointsApi } from '@/api/points'

definePage({
  style: {
    navigationStyle: 'custom',
    enablePullDownRefresh: true,
    backgroundColor: '#F6F5F8',
  },
})

const orders = ref<RedeemOrder[]>([])
const page = ref(1)
const totalPages = ref(1)
const loading = ref(false)
// 审核合规：未登录不再自动跳转登录页，展示可浏览空态，由用户主动选择登录
const notLoggedIn = ref(false)

// PENDING = 积分+现金单待支付现金部分；PAID = 已支付等待发货；SHIPPED = 已发货待确认收货；COMPLETED = 已确认收货
function statusText(order: RedeemOrder) {
  if (order.status === 'PENDING') return '待支付'
  if (order.status === 'PAID') return '待发货'
  if (order.status === 'SHIPPED') return '待收货'
  if (order.status === 'COMPLETED') return '已完成'
  return '已取消'
}

/** 积分+现金单去支付现金部分（订单确认页 pay 模式） */
function goPay(order: RedeemOrder) {
  uni.redirectTo({ url: `/pages/order/confirm/index?orderNo=${order.orderNo}` })
}

async function reload() {
  page.value = 1
  loading.value = true
  try {
    const res = await pointsApi.listRedeemOrders({ page: 1 })
    orders.value = res.data || []
    totalPages.value = res.totalPages || 1
  } catch (error: any) {
    console.error('兑换记录加载失败:', error)
    // 401/未登录（http 层刷新失败已清凭证）→ 走登录引导空态；其余错误提示并保留旧数据
    if (error?.statusCode === 401 || String(error?.message || '').includes('Unauthorized')) {
      notLoggedIn.value = true
    } else {
      uni.showToast({ title: '加载失败', icon: 'none' })
    }
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (loading.value || page.value >= totalPages.value) return
  loading.value = true
  try {
    const next = page.value + 1
    const res = await pointsApi.listRedeemOrders({ page: next })
    orders.value = [...orders.value, ...(res.data || [])]
    page.value = next
    totalPages.value = res.totalPages || 1
  } catch {
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

onShow(() => {
  // 审核合规：未登录不强制跳转，展示引导空态，用户可随时返回或主动登录
  if (!uni.getStorageSync('token')) {
    notLoggedIn.value = true
    return
  }
  notLoggedIn.value = false
  reload()
})

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

onPullDownRefresh(async () => {
  await reload()
  uni.stopPullDownRefresh()
})

onReachBottom(() => {
  loadMore()
})

function formatTime(val: string) {
  return val ? new Date(val).toLocaleString('zh-CN') : ''
}

function copyShipNo(shipNo: string) {
  uni.setClipboardData({
    data: shipNo,
    success: () => uni.showToast({ title: '单号已复制', icon: 'none' }),
  })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">兑换记录</text>
    <view v-if="notLoggedIn" class="empty-wrap">
      <text class="empty-text">登录后查看兑换记录</text>
      <view class="login-cta" @tap="goToLogin">
        <text class="login-cta-text"> 去登录 </text>
      </view>
    </view>
    <view v-else-if="orders.length === 0 && !loading" class="empty-text">暂无兑换记录</view>
    <view v-else class="order-list">
      <view v-for="order in orders" :key="order.id" class="order-card">
        <view class="order-top">
          <text class="order-no">{{ order.orderNo }}</text>
          <text
            class="order-status"
            :class="{ done: order.status === 'COMPLETED', cancelled: order.status === 'CANCELLED' }"
          >
            {{ statusText(order) }}
          </text>
        </view>
        <view class="order-body">
          <image
            class="order-cover"
            :src="order.gift?.coverImage || '/static/default-gift.png'"
            mode="aspectFill"
          />
          <view class="order-info">
            <text class="order-name">{{ order.gift?.name || '礼品' }}</text>
            <text class="order-cost">{{ order.pointsCost ?? 0 }} 积分</text>
            <text class="order-time">{{ formatTime(order.createdAt) }}</text>
          </view>
        </view>
        <view v-if="order.shipCompany || order.shipNo" class="order-ship">
          <text class="ship-text"> {{ order.shipCompany || '' }} {{ order.shipNo || '' }} </text>
          <text v-if="order.shipNo" class="ship-copy" @tap="copyShipNo(order.shipNo)">复制</text>
        </view>
        <view v-if="order.status === 'PENDING'" class="order-pay">
          <text class="order-pay-hint">积分已锁定，支付现金部分后完成兑换</text>
          <view class="pay-mini-btn" @tap="goPay(order)">
            <text class="pay-mini-btn-text">去支付</text>
          </view>
        </view>
      </view>
      <view v-if="page >= totalPages && orders.length > 0" class="list-end">没有更多了</view>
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

.order-list {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.order-card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 28rpx 32rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
}

.order-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20rpx;
}

.order-no {
  font-size: 24rpx;
  color: #8a8a92;
}

.order-status {
  font-size: 24rpx;
  font-weight: 600;
  color: $mc-warning;

  &.done {
    color: $mc-success;
  }

  &.cancelled {
    color: #e6e6ec;
  }
}

.order-body {
  display: flex;
  gap: 24rpx;
}

.order-cover {
  width: 140rpx;
  height: 140rpx;
  border-radius: 16rpx;
  flex-shrink: 0;
  background: rgba(210, 194, 232, 0.4);
}

.order-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.order-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.order-cost {
  font-size: 26rpx;
  font-weight: 700;
  color: #6e47b0;
}

.order-time {
  font-size: 24rpx;
  color: #5c5c64;
}

.order-ship {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid rgba(42, 42, 46, 0.06);
}

.ship-text {
  font-size: 24rpx;
  color: #2a2a2e;
}

.ship-copy {
  font-size: 24rpx;
  color: #6e47b0;
  font-weight: 600;
}

.order-pay {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid rgba(42, 42, 46, 0.06);
}

.order-pay-hint {
  flex: 1;
  font-size: 24rpx;
  color: #5c5c64;
}

.pay-mini-btn {
  padding: 10rpx 32rpx;
  background: #1c1c22;
  border-radius: 28rpx;

  &:active {
    opacity: 0.85;
  }
}

.pay-mini-btn-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
}

.list-end {
  text-align: center;
  padding: 24rpx 0;
  font-size: 24rpx;
  color: $mc-mute;
}

.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #8a8a92;
}

/* 未登录空态与登录引导 */
.empty-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.empty-wrap .empty-text {
  padding-bottom: 0;
}

.login-cta {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 32rpx;
  padding: 20rpx 80rpx;
  background: #1c1c22;
  border-radius: 44rpx;

  &:active {
    opacity: 0.85;
  }
}

.login-cta-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}
</style>
