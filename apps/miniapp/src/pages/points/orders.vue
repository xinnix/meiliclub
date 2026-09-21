<script setup lang="ts">
import type { RedeemOrder } from '@/api/points'
import { onPullDownRefresh, onReachBottom, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { pointsApi } from '@/api/points'

definePage({
  style: {
    navigationStyle: 'default',
    navigationBarBackgroundColor: '#F5FAFF',
    navigationBarTextStyle: 'black',
    navigationBarTitleText: '兑换记录',
    enablePullDownRefresh: true,
    backgroundColor: '#F5FAFF',
  },
})

const orders = ref<RedeemOrder[]>([])
const page = ref(1)
const totalPages = ref(1)
const loading = ref(false)

// PAID = 积分已结算等待发货；COMPLETED = 已发货完成
function statusText(order: RedeemOrder) {
  if (order.status === 'PAID') return '待发货'
  if (order.status === 'COMPLETED') return '已完成'
  return '已取消'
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
  } finally {
    loading.value = false
  }
}

onShow(() => {
  if (!uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  reload()
})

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
    <view v-if="orders.length === 0 && !loading" class="empty-text">暂无兑换记录</view>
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
      </view>
      <view v-if="page >= totalPages && orders.length > 0" class="list-end">没有更多了</view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f5faff;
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
  border: 2rpx solid rgba(189, 200, 209, 0.2);
}

.order-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20rpx;
}

.order-no {
  font-size: 24rpx;
  color: #6e7881;
}

.order-status {
  font-size: 24rpx;
  font-weight: 600;
  color: #fa8c16;

  &.done {
    color: #22a06b;
  }

  &.cancelled {
    color: #bdc8d1;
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
  background: rgba(221, 244, 255, 0.3);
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
  color: #171c20;
}

.order-cost {
  font-size: 26rpx;
  font-weight: 700;
  color: #00658d;
}

.order-time {
  font-size: 22rpx;
  color: #6e7881;
}

.order-ship {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 2rpx solid rgba(189, 200, 209, 0.1);
}

.ship-text {
  font-size: 24rpx;
  color: #171c20;
}

.ship-copy {
  font-size: 24rpx;
  color: #00658d;
  font-weight: 600;
}

.list-end {
  text-align: center;
  padding: 24rpx 0;
  font-size: 22rpx;
  color: #bdc8d1;
}

.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #6e7881;
}
</style>
