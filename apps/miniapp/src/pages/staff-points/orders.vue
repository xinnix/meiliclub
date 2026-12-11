<script setup lang="ts">
import type { StaffRedeemOrder } from '@/api/staff-points'
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { staffRedeemOrders } from '@/api/staff-points'
import { getStaffSession } from '@/utils/staff-session'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

/**
 * 员工兑换记录（D5-B）：walletType=STAFF 按 staffExtId 归属本人口径；
 * 展示状态/积分/礼品/下单时间（不展示顾客侧字段）。
 */

const orders = ref<StaffRedeemOrder[]>([])
const loading = ref(true)
const errorMsg = ref('')

const STATUS_LABELS: Record<string, string> = {
  PENDING: '待支付',
  PAID: '待发货',
  SHIPPED: '已发货',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
}

onShow(async () => {
  if (!getStaffSession()) {
    errorMsg.value = '请从员工端重新进入'
    loading.value = false
    return
  }
  loading.value = true
  errorMsg.value = ''
  try {
    const res = await staffRedeemOrders(1, 50)
    orders.value = res?.data || []
  } catch (error: any) {
    errorMsg.value = error?.message || '加载失败'
  } finally {
    loading.value = false
  }
})

function statusLabel(status: string) {
  return STATUS_LABELS[status] || status
}

function timeText(iso: string) {
  if (!iso) return ''
  return iso.replace('T', ' ').slice(0, 16)
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">我的兑换</text>
    <view v-if="loading" class="loading-text">加载中...</view>
    <view v-else-if="errorMsg" class="empty-text">{{ errorMsg }}</view>
    <view v-else-if="orders.length === 0" class="empty-text">还没有兑换记录</view>
    <view v-else class="order-list">
      <view v-for="order in orders" :key="order.id" class="order-card">
        <image
          class="order-cover"
          :src="order.gift?.coverImage || '/static/default-gift.png'"
          mode="aspectFill"
        />
        <view class="order-info">
          <view class="order-top">
            <text class="order-name">{{ order.gift?.name || '礼品' }}</text>
            <text class="order-status">{{ statusLabel(order.status) }}</text>
          </view>
          <text class="order-points">{{ order.pointsCost ?? 0 }} 积分</text>
          <text class="order-time">{{ timeText(order.createdAt) }}</text>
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

.order-list {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.order-card {
  display: flex;
  gap: 24rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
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
  overflow: hidden;
}

.order-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.order-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.order-status {
  font-size: 22rpx;
  color: #6e47b0;
  flex-shrink: 0;
}

.order-points {
  font-size: 26rpx;
  font-weight: 700;
  color: #6e47b0;
}

.order-time {
  font-size: 22rpx;
  color: #8a8a92;
}

.loading-text,
.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #8a8a92;
}
</style>
