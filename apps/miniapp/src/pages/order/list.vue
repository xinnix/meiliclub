<script setup lang="ts">
import type { MallOrder, OrderStatus } from '@/api/mall'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { formatPrice, mallApi, ORDER_STATUS_TEXT } from '@/api/mall'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
    enablePullDownRefresh: true,
  },
})

const TABS: { label: string; status?: OrderStatus }[] = [
  { label: '全部' },
  { label: '待支付', status: 'PENDING' },
  { label: '待发货', status: 'PAID' },
  { label: '待收货', status: 'SHIPPED' },
  { label: '已完成', status: 'COMPLETED' },
]

const activeTab = ref(0)
const orders = ref<MallOrder[]>([])
const page = ref(1)
const totalPages = ref(1)
const loading = ref(false)
const loadFailed = ref(false)

/** 请求代数：发起新请求即作废在途旧请求，防止切 tab 后旧响应串写 */
let reqSeq = 0

/** 多商品合单显示首商品名 + 件数概要；单商品/存量单回落 gift/product 名 */
function displayName(order: MallOrder): string {
  const items = order.items ?? []
  const first = items[0]?.product?.name ?? order.gift?.name ?? order.product?.name
  if (!first) return '商品已下架'
  return items.length > 1 ? `${first} 等${items.length}件商品` : first
}

function firstCover(order: MallOrder): string {
  return (
    order.items?.[0]?.product?.coverImage ||
    order.gift?.coverImage ||
    order.product?.coverImage ||
    '/static/logo-mark.png'
  )
}

onShow(() => {
  reload()
})

onPullDownRefresh(async () => {
  await reload()
  uni.stopPullDownRefresh()
})

async function reload() {
  reqSeq++ // 作废在途请求
  loading.value = false // 解除互斥，确保切 tab 后能立即重新加载
  page.value = 1
  orders.value = []
  loadFailed.value = false
  await loadPage()
}

async function loadPage(targetPage = 1) {
  if (loading.value) return // 同 tab 重复触发互斥
  const myReq = ++reqSeq
  loading.value = true
  try {
    const tab = TABS[activeTab.value]
    const res = await mallApi.listOrders({
      page: targetPage,
      limit: 10,
      status: tab.status,
    })
    if (myReq !== reqSeq) return // 过期响应丢弃
    orders.value = targetPage === 1 ? res.data : [...orders.value, ...res.data]
    totalPages.value = res.totalPages || 1
    page.value = targetPage
    loadFailed.value = false
  } catch (error) {
    if (myReq !== reqSeq) return
    console.error('加载订单失败:', error)
    loadFailed.value = true
    uni.showToast({ title: '订单加载失败', icon: 'none' })
  } finally {
    if (myReq === reqSeq) loading.value = false
  }
}

function switchTab(index: number) {
  if (activeTab.value === index) return
  activeTab.value = index
  reload()
}

function loadMore() {
  if (loading.value) return
  if (page.value < totalPages.value) {
    loadPage(page.value + 1)
  }
}

function payOrder(order: MallOrder) {
  uni.navigateTo({ url: `/pages/order/confirm/index?orderNo=${order.orderNo}` })
}

/** 积分+现金兑换单价签：积分 + 现金部分 */
function redeemPriceText(order: MallOrder): string {
  const cash = (order.totalAmountFen ?? 0) > 0 ? ` + ¥${formatPrice(order.totalAmountFen)}` : ''
  return `${order.pointsCost ?? 0} 积分${cash}`
}

/** 抖音订单导入（订单号核销领积分） */
function importDyOrders() {
  uni.navigateTo({ url: '/pages/order/external/redeem' })
}

function openDetail(order: MallOrder) {
  uni.navigateTo({ url: `/pages/order/detail?orderNo=${order.orderNo}` })
}

function goMall() {
  uni.switchTab({ url: '/pages/mall/index' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <!-- 状态 Tab -->
    <view class="tabs">
      <view
        v-for="(tab, index) in TABS"
        :key="tab.label"
        class="tab-item"
        :class="{ active: activeTab === index }"
        @tap="switchTab(index)"
      >
        <text class="tab-text">{{ tab.label }}</text>
      </view>
    </view>

    <!-- 抖音订单导入入口 -->
    <view class="import-entry" @tap="importDyOrders">
      <view class="import-icon">
        <text class="import-icon-text">导入</text>
      </view>
      <view class="import-text">
        <text class="import-title">导入抖音订单</text>
        <text class="import-sub">绑定公域订单，一键领取积分</text>
      </view>
      <text class="import-arrow">›</text>
    </view>

    <view v-if="loadFailed && orders.length === 0" class="section-error" @tap="reload">
      <text class="section-error-text">订单加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>

    <view v-else-if="orders.length === 0 && !loading && !loadFailed" class="py-20 text-center">
      <text class="block text-sm text-on-surface-variant"> 暂无订单 </text>
      <view class="mt-4" @tap="goMall">
        <text class="text-sm text-primary font-bold">去逛逛 ›</text>
      </view>
    </view>

    <!-- 订单列表 -->
    <view v-else-if="orders.length > 0" class="px-4 pb-8">
      <view
        v-for="order in orders"
        :key="order.id"
        class="card mt-3 rounded-xl p-4"
        @tap="openDetail(order)"
      >
        <view class="flex items-center justify-between">
          <text class="text-xs text-on-surface-variant"> {{ order.orderNo }} </text>
          <text
            class="text-sm font-bold"
            :class="order.status === 'PENDING' ? 'text-primary' : 'text-on-surface-variant'"
          >
            {{ ORDER_STATUS_TEXT[order.status] }}
          </text>
        </view>

        <view class="mt-3 flex gap-3">
          <image class="h-120rpx w-120rpx rounded-lg" :src="firstCover(order)" mode="aspectFill" />
          <view class="flex-1">
            <text class="block text-base text-on-surface font-bold">
              {{ displayName(order) }}
            </text>
            <text v-if="order.source === 'POINTS_REDEEM'" class="redeem-badge"> 积分兑换 </text>
            <text v-if="order.source === 'STORE'" class="redeem-badge"> 门店消费 </text>
            <text class="mt-1 block text-xs text-on-surface-variant">
              数量 ×{{ order.quantity }}
            </text>
            <text
              v-if="order.source === 'POINTS_REDEEM'"
              class="mt-1 block text-base text-primary font-bold"
            >
              {{ redeemPriceText(order) }}
            </text>
            <text v-else class="mt-1 block text-base text-primary font-bold">
              ¥{{ formatPrice(order.totalAmountFen) }}
            </text>
          </view>
        </view>

        <view
          v-if="
            order.status === 'PENDING' &&
            (order.source !== 'POINTS_REDEEM' || (order.totalAmountFen ?? 0) > 0)
          "
          class="mt-3 flex justify-end"
        >
          <view class="pay-mini-btn" @tap.stop="payOrder(order)">
            <text class="pay-mini-btn-text"> 去支付 </text>
          </view>
        </view>
      </view>

      <view v-if="page < totalPages" class="py-4 text-center" @tap="loadMore">
        <text class="text-sm text-on-surface-variant">
          {{ loading ? '加载中...' : '加载更多' }}
        </text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  /* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
  padding-bottom: calc(env(safe-area-inset-bottom) + 240rpx);
}

.tabs {
  display: flex;
  background: rgba(255, 255, 255, 0.95);
  border-bottom: 1rpx solid rgba(42, 42, 46, 0.06);
}

/* 抖音订单导入入口 */
.import-entry {
  display: flex;
  align-items: center;
  gap: 18rpx;
  margin: 20rpx 24rpx 0;
  padding: 20rpx 24rpx;
  background: #ffffff;
  border: 1rpx solid rgba(42, 42, 46, 0.08);
  border-radius: 20rpx;

  &:active {
    opacity: 0.75;
  }
}

.import-icon {
  width: 64rpx;
  height: 64rpx;
  border-radius: 16rpx;
  background: rgba(110, 71, 176, 0.12);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.import-icon-text {
  font-size: 22rpx;
  font-weight: 700;
  color: #6e47b0;
}

.import-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.import-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.import-sub {
  font-size: 22rpx;
  color: #8a8a92;
}

.import-arrow {
  font-size: 32rpx;
  color: #5c5c64;
}

.tab-item {
  flex: 1;
  padding: 24rpx 0;
  text-align: center;

  &.active .tab-text {
    color: #6e47b0;
    font-weight: 700;
    border-bottom: 4rpx solid #6e47b0;
    padding-bottom: 8rpx;
  }
}

.tab-text {
  font-size: 26rpx;
  color: #8a8a92;
}

.card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(42, 42, 46, 0.08);
}

.pay-mini-btn {
  padding: 10rpx 36rpx;
  background: #1c1c22;
  border-radius: 32rpx;
}

.redeem-badge {
  display: inline-block;
  margin-left: 12rpx;
  padding: 2rpx 12rpx;
  font-size: 20rpx;
  color: #6e47b0;
  background: rgba(110, 71, 176, 0.1);
  border-radius: 8rpx;
}

.pay-mini-btn-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #ffffff;
}

/* 区块加载失败错误行：白卡 + 发丝线，整行可点重试 */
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
