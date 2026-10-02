<script setup lang="ts">
import type { MallOrder } from '@/api/mall'
import { onLoad } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { formatPrice, mallApi, ORDER_STATUS_TEXT } from '@/api/mall'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#FBF7F4',
  },
})

const orderNo = ref('')
const order = ref<MallOrder | null>(null)
const loading = ref(true)

onLoad((options: any) => {
  orderNo.value = options?.orderNo || ''
  fetchOrder()
})

async function fetchOrder() {
  loading.value = true
  try {
    const res = await mallApi.getOrder(orderNo.value)
    order.value = res.data
  } catch {
    uni.showToast({ title: '订单加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

/** 状态副文案（与 ORDER_STATUS_TEXT 的短标签互补） */
const STATUS_HINT: Record<string, string> = {
  PAID: '商家将尽快为你安排发货',
  COMPLETED: '交易已完成，感谢你的信任',
  REFUNDING: '退款处理中，请留意到账通知',
  REFUNDED: '已退款，欢迎下次再来',
  CANCELLED: '订单已取消',
}

const SOURCE_TEXT: Record<string, string> = {
  KF_SESSION: '客服咨询下单',
  MINIAPP: '小程序下单',
  ADMIN_MANUAL: '后台代下单',
  POINTS_REDEEM: '积分兑换',
  COUPON_REDEEM: '兑换卡兑换',
}

function statusHint(o: MallOrder) {
  if (o.status === 'PENDING') {
    return o.expireAt ? `请在 ${formatTime(o.expireAt)} 前完成支付` : '请尽快完成支付'
  }
  return STATUS_HINT[o.status] ?? ''
}

function formatTime(val?: string) {
  return val ? new Date(val).toLocaleString('zh-CN') : ''
}

function copyOrderNo() {
  if (!order.value) return
  uni.setClipboardData({ data: order.value.orderNo, success: () => uni.hideToast() })
}

function payOrder() {
  uni.navigateTo({ url: `/pages/order/confirm/index?orderNo=${order.value?.orderNo}` })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar title="订单详情" />

    <view v-if="loading && !order" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 加载中... </text>
    </view>
    <view v-else-if="!order" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 订单不存在或已删除 </text>
    </view>

    <view v-else class="px-4 pb-40">
      <!-- 状态卡 -->
      <view class="card mt-3 rounded-xl p-5">
        <text
          class="block text-2xl font-extrabold"
          :class="order.status === 'PENDING' ? 'text-primary' : 'text-on-surface'"
        >
          {{ ORDER_STATUS_TEXT[order.status] }}
        </text>
        <text class="mt-2 block text-sm text-on-surface-variant">{{ statusHint(order) }}</text>
      </view>

      <!-- 收货地址 -->
      <view v-if="order.addressSnapshot" class="card mt-3 rounded-xl p-4">
        <view class="flex items-start gap-3">
          <text class="addr-icon">📍</text>
          <view class="flex-1">
            <view class="flex items-center gap-3">
              <text class="text-base text-on-surface font-bold">
                {{ order.addressSnapshot.receiver }}
              </text>
              <text class="text-sm text-on-surface-variant">{{ order.addressSnapshot.phone }}</text>
            </view>
            <text class="mt-1 block text-sm text-on-surface-variant">
              {{ order.addressSnapshot.province }}{{ order.addressSnapshot.city
              }}{{ order.addressSnapshot.district }} {{ order.addressSnapshot.detail }}
            </text>
          </view>
        </view>
      </view>

      <!-- 商品卡 -->
      <view class="card mt-3 rounded-xl p-4">
        <view class="flex gap-3">
          <image
            class="h-120rpx w-120rpx rounded-lg"
            :src="order.gift?.coverImage || order.product?.coverImage || '/static/logo-mark.png'"
            mode="aspectFill"
          />
          <view class="flex-1">
            <view class="flex items-start justify-between gap-3">
              <text class="block flex-1 text-base text-on-surface font-bold">
                {{ order.gift?.name || order.product?.name || '商品已下架' }}
              </text>
              <text class="text-base text-on-surface">
                ¥{{ formatPrice(order.unitPriceFen) }}
              </text>
            </view>
            <view class="mt-1 flex items-center justify-between">
              <text v-if="order.source === 'POINTS_REDEEM'" class="redeem-badge"> 积分兑换 </text>
              <text class="ml-auto text-sm text-on-surface-variant"> ×{{ order.quantity }} </text>
            </view>
          </view>
        </view>
      </view>

      <!-- 金额信息 -->
      <view class="card mt-3 rounded-xl p-4">
        <view class="info-row">
          <text class="info-label">订单总额</text>
          <text
            v-if="order.source === 'POINTS_REDEEM'"
            class="text-base text-primary font-extrabold"
          >
            {{ order.pointsCost ?? 0 }} 积分
          </text>
          <text v-else class="text-base text-primary font-extrabold">
            ¥{{ formatPrice(order.totalAmountFen) }}
          </text>
        </view>
        <view v-if="order.source !== 'POINTS_REDEEM' && order.quantity > 1" class="info-row mt-2">
          <text class="info-label">单价 × 数量</text>
          <text class="info-value"
            >¥{{ formatPrice(order.unitPriceFen) }} × {{ order.quantity }}</text
          >
        </view>
      </view>

      <!-- 订单信息 -->
      <view class="card mt-3 rounded-xl p-4">
        <view class="info-row">
          <text class="info-label">订单号</text>
          <view class="flex items-center gap-2" @tap="copyOrderNo">
            <text class="info-value">{{ order.orderNo }}</text>
            <text class="copy-btn">复制</text>
          </view>
        </view>
        <view v-if="order.source" class="info-row mt-2">
          <text class="info-label">订单类型</text>
          <text class="info-value">{{ SOURCE_TEXT[order.source] ?? order.source }}</text>
        </view>
        <view class="info-row mt-2">
          <text class="info-label">下单时间</text>
          <text class="info-value">{{ formatTime(order.createdAt) }}</text>
        </view>
        <view v-if="order.paidAt" class="info-row mt-2">
          <text class="info-label">支付时间</text>
          <text class="info-value">{{ formatTime(order.paidAt) }}</text>
        </view>
      </view>
    </view>

    <!-- 底部操作：待支付继续付款 -->
    <view v-if="order?.status === 'PENDING' && order.source !== 'POINTS_REDEEM'" class="btn-bar">
      <view class="btn primary" @tap="payOrder">
        <text class="btn-text">去支付 ¥{{ formatPrice(order.totalAmountFen) }}</text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #fbf7f4;
}

.card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(43, 34, 38, 0.08);
}

.addr-icon {
  font-size: 32rpx;
  line-height: 1.2;
}

.info-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24rpx;
}

.info-label {
  font-size: 26rpx;
  color: #9a8f92;
  flex-shrink: 0;
}

.info-value {
  font-size: 26rpx;
  color: #2b2226;
  word-break: break-all;
  text-align: right;
}

.copy-btn {
  flex-shrink: 0;
  padding: 2rpx 16rpx;
  font-size: 22rpx;
  color: #8e4553;
  border: 1rpx solid rgba(196, 115, 126, 0.4);
  border-radius: 20rpx;
}

.redeem-badge {
  display: inline-block;
  padding: 2rpx 12rpx;
  font-size: 20rpx;
  color: #8e4553;
  background: rgba(196, 115, 126, 0.1);
  border-radius: 8rpx;
}

.btn-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.98);
  border-top: 1rpx solid rgba(43, 34, 38, 0.08);
}

.btn {
  height: 88rpx;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &.primary {
    background: #c4737e;
    box-shadow: 0 8rpx 32rpx rgba(196, 115, 126, 0.25);
  }
}

.btn-text {
  font-size: 30rpx;
  font-weight: 700;
  color: #ffffff;
}
</style>
