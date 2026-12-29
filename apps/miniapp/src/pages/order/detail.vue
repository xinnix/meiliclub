<script setup lang="ts">
import type { MallOrder, OrderBeauticianGuideResponse } from '@/api/mall'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { formatPrice, mallApi, ORDER_STATUS_TEXT } from '@/api/mall'
import BeauticianOrderGuideCard from '@/components/BeauticianOrderGuideCard.vue'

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
const order = ref<MallOrder | null>(null)
const beauticianGuide = ref<OrderBeauticianGuideResponse | null>(null)
const loading = ref(true)
/** 深链直进未登录：显示登录引导而不是误导性的「订单不存在」 */
const notLoggedIn = ref(false)

onLoad((options: any) => {
  orderNo.value = options?.orderNo || ''
  // 服务消息卡片直进时 App.vue 静默登录可能未完成：无 token 时轮询等待（≤2s）再拉取
  if (uni.getStorageSync('token')) {
    fetchOrder()
  } else {
    let tries = 0
    const timer = setInterval(() => {
      tries += 1
      if (tries >= 8 || uni.getStorageSync('token')) {
        clearInterval(timer)
        fetchOrder() // 无 token 也拉一次，让页面落到登录引导态
      }
    }, 250)
  }
})

// 从微信确认收货组件/服务消息返回时刷新（onLoad 已拉过一次，跳过首次 onShow）
let skipNextShow = true
onShow(() => {
  if (skipNextShow) {
    skipNextShow = false
    return
  }
  if (orderNo.value) fetchOrder()
})

async function fetchBeauticianGuide(targetOrderNo: string) {
  try {
    const res = await mallApi.getOrderBeauticianGuide(targetOrderNo)
    beauticianGuide.value = res.data ?? null
  } catch {
    beauticianGuide.value = null
  }
}

async function fetchOrder() {
  loading.value = true
  try {
    const res = await mallApi.getOrder(orderNo.value)
    order.value = res.data
    // 已支付 / 已发货 / 已完成订单：未加归属美容师企微时常驻引导卡片
    if (res.data && ['PAID', 'SHIPPED', 'COMPLETED'].includes(res.data.status)) {
      void fetchBeauticianGuide(res.data.orderNo)
    } else {
      beauticianGuide.value = null
    }
  } catch {
    notLoggedIn.value = !uni.getStorageSync('token')
    if (!notLoggedIn.value) {
      uni.showToast({ title: '订单加载失败', icon: 'none' })
    }
  } finally {
    loading.value = false
  }
}

/** 未登录兜底：登录成功后 navigateBack 回到本页，onShow 自然重新拉取 */
function goLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

/** 状态副文案（与 ORDER_STATUS_TEXT 的短标签互补） */
const STATUS_HINT: Record<string, string> = {
  PAID: '商家将尽快为你安排发货',
  SHIPPED: '包裹运输中，请留意物流信息',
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
  STORE: '门店消费',
}

function statusHint(o: MallOrder) {
  if (o.status === 'PENDING') {
    return o.expireAt ? `请在 ${formatTime(o.expireAt)} 前完成支付` : '请尽快完成支付'
  }
  return STATUS_HINT[o.status] ?? ''
}

function formatTime(val?: string | null) {
  return val ? new Date(val).toLocaleString('zh-CN') : ''
}

function copyOrderNo() {
  if (!order.value) return
  uni.setClipboardData({ data: order.value.orderNo, success: () => uni.hideToast() })
}

function copyShipNo() {
  if (!order.value?.shipNo) return
  uni.setClipboardData({ data: order.value.shipNo, success: () => uni.hideToast() })
}

function payOrder() {
  uni.navigateTo({ url: `/pages/order/confirm/index?orderNo=${order.value?.orderNo}` })
}

/** 积分+现金兑换单价签：积分 + 现金部分 */
function redeemPriceText(o: MallOrder): string {
  const cash = (o.totalAmountFen ?? 0) > 0 ? ` + ¥${formatPrice(o.totalAmountFen)}` : ''
  return `${o.pointsCost ?? 0} 积分${cash}`
}

/** 提交确认收货（服务端复核微信侧状态后才落地完成）；retryOnPending 供组件回调时序兜底重试 */
async function submitConfirmReceipt(retryOnPending = false) {
  const o = order.value
  if (!o) return
  try {
    const res = await mallApi.confirmReceipt(o.orderNo)
    order.value = res.data
    uni.showToast({ title: '确认收货成功', icon: 'success' })
  } catch (e: any) {
    const msg: string = e?.message || ''
    if (retryOnPending && msg.includes('确认')) {
      // 组件刚返回、微信侧状态可能尚未落库，稍等重试一次
      setTimeout(() => submitConfirmReceipt(false), 2000)
      return
    }
    uni.showToast({ title: msg || '确认收货失败，请稍后再试', icon: 'none' })
  }
}

function confirmReceipt() {
  const o = order.value
  if (!o) return

  // 微信支付单：拉起官方确认收货组件，用户在微信侧确认后服务端复核落地
  if (o.paidTransactionId) {
    // #ifdef MP-WEIXIN
    // openBusinessView 尚未收录进项目的 Wx 类型定义，运行时按基础库能力判断
    const wxApi = wx as any
    if (!wxApi?.openBusinessView) {
      uni.showModal({
        title: '无法打开确认收货',
        content: '请将微信升级到最新版本后，在手机上完成确认收货',
        showCancel: false,
      })
      return
    }
    wxApi.openBusinessView({
      businessType: 'weappOrderConfirm',
      extraData: { transaction_id: o.paidTransactionId },
      success: () => {
        setTimeout(() => submitConfirmReceipt(true), 1500)
      },
      fail: (err: any) => {
        console.warn('[order] openBusinessView fail:', err?.errMsg)
        uni.showToast({ title: '未完成确认收货', icon: 'none' })
      },
    })
    // #endif

    // #ifndef MP-WEIXIN
    uni.showModal({
      title: '请在手机微信中操作',
      content: '微信支付订单需在手机微信内打开小程序完成确认收货',
      showCancel: false,
    })
    // #endif
    return
  }

  // 积分兑换等无微信支付单号的订单：直接确认
  submitConfirmReceipt()
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">订单详情</text>

    <view v-if="loading && !order" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 加载中... </text>
    </view>
    <view v-else-if="notLoggedIn" class="py-20 text-center">
      <text class="block text-sm text-on-surface-variant"> 登录后即可查看订单 </text>
      <view class="login-cta" @tap="goLogin"> 登录查看订单 </view>
    </view>
    <view v-else-if="!order" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 订单不存在或已删除 </text>
    </view>

    <view v-else class="px-4 pb-40">
      <!-- 状态卡 -->
      <view class="card mt-3 rounded-xl p-5">
        <text
          class="block text-lg font-semibold"
          :class="order.status === 'PENDING' ? 'text-primary' : 'text-on-surface'"
        >
          {{ ORDER_STATUS_TEXT[order.status] }}
        </text>
        <text class="mt-2 block text-sm text-on-surface-variant">{{ statusHint(order) }}</text>
      </view>

      <!-- 购后引导加美容师企微常驻卡（已支付且未加企微时展示） -->
      <BeauticianOrderGuideCard :guide="beauticianGuide" compact />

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

      <!-- 物流信息 -->
      <view v-if="order.shipNo" class="card mt-3 rounded-xl p-4">
        <text class="text-base text-on-surface font-bold"> 物流信息 </text>
        <view class="info-row mt-3">
          <text class="info-label">快递公司</text>
          <text class="info-value">{{ order.shipCompany || '-' }}</text>
        </view>
        <view class="info-row mt-2">
          <text class="info-label">快递单号</text>
          <view class="flex items-center gap-2" @tap="copyShipNo">
            <text class="info-value">{{ order.shipNo }}</text>
            <text class="copy-btn">复制</text>
          </view>
        </view>
        <view v-if="order.shippedAt" class="info-row mt-2">
          <text class="info-label">发货时间</text>
          <text class="info-value">{{ formatTime(order.shippedAt) }}</text>
        </view>
      </view>

      <!-- 商品卡 -->
      <!-- 多商品明细（存量单无 items 回落单商品卡） -->
      <view v-if="order.items?.length" class="card mt-3 rounded-xl p-4">
        <view
          v-for="item in order.items"
          :key="item.id"
          class="flex gap-3"
          :class="{ 'mt-3': item.id !== order.items![0].id }"
        >
          <image
            class="h-120rpx w-120rpx rounded-lg"
            :src="item.product?.coverImage || '/static/logo-mark.png'"
            mode="aspectFill"
          />
          <view class="flex-1">
            <view class="flex items-start justify-between gap-3">
              <text class="block flex-1 text-base text-on-surface font-bold">
                {{ item.product?.name ?? '商品' }}
              </text>
              <text class="text-base text-on-surface"> ¥{{ formatPrice(item.unitPriceFen) }} </text>
            </view>
            <view class="mt-1 flex items-center justify-between">
              <text v-if="order.source === 'POINTS_REDEEM'" class="redeem-badge"> 积分兑换 </text>
              <text class="ml-auto text-sm text-on-surface-variant"> ×{{ item.quantity }} </text>
            </view>
          </view>
        </view>
      </view>

      <view v-else class="card mt-3 rounded-xl p-4">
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
          <text v-if="order.source === 'POINTS_REDEEM'" class="text-base text-primary font-bold">
            {{ redeemPriceText(order) }}
          </text>
          <text v-else class="text-base text-primary font-bold">
            ¥{{ formatPrice(order.totalAmountFen) }}
          </text>
        </view>
        <!-- 单价 × 数量 仅存量单商品卡展示（多商品明细已含单价数量） -->
        <view
          v-if="order.source !== 'POINTS_REDEEM' && !order.items?.length && order.quantity > 1"
          class="info-row mt-2"
        >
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

    <!-- 底部操作：待支付继续付款（含积分+现金单现金部分）/ 待收货确认收货 -->
    <view
      v-if="
        order?.status === 'PENDING' &&
        (order.source !== 'POINTS_REDEEM' || (order.totalAmountFen ?? 0) > 0)
      "
      class="btn-bar"
    >
      <view class="btn primary" @tap="payOrder">
        <text class="btn-text">去支付 ¥{{ formatPrice(order.totalAmountFen) }}</text>
      </view>
    </view>
    <view v-else-if="order?.status === 'SHIPPED'" class="btn-bar">
      <view class="btn primary" @tap="confirmReceipt">
        <text class="btn-text">确认收货</text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
}

.card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(42, 42, 46, 0.08);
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
  color: #8a8a92;
  flex-shrink: 0;
}

.info-value {
  font-size: 26rpx;
  line-height: 1.5;
  color: #2a2a2e;
  word-break: break-all;
  text-align: right;
}

.copy-btn {
  flex-shrink: 0;
  padding: 2rpx 16rpx;
  font-size: 22rpx;
  color: #6e47b0;
  border: 1rpx solid rgba(110, 71, 176, 0.4);
  border-radius: 20rpx;
}

.redeem-badge {
  display: inline-block;
  padding: 2rpx 12rpx;
  font-size: 20rpx;
  color: #6e47b0;
  background: rgba(110, 71, 176, 0.1);
  border-radius: 8rpx;
}

.btn-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.98);
  border-top: 1rpx solid rgba(42, 42, 46, 0.08);
}

.btn {
  height: 88rpx;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &.primary {
    background: #1c1c22;
    box-shadow: 0 8rpx 32rpx rgba(110, 71, 176, 0.25);
  }
}

.btn-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}

/* 深链未登录引导 CTA：樱粉浅底次级层级（让位于会员卡实底主按钮） */
.login-cta {
  display: inline-block;
  margin-top: 32rpx;
  padding: 20rpx 56rpx;
  background: rgba(110, 71, 176, 0.1);
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: #6e47b0;

  &:active {
    opacity: 0.6;
  }
}
</style>
