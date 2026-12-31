<script setup lang="ts">
import type { MallAddress, MallCoupon } from '@/api/mall'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { mallApi } from '@/api/mall'
import { isLoginRecentlyCancelled } from '@/utils/login-guard'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const token = ref('')
const coupon = ref<MallCoupon | null>(null)
const addresses = ref<MallAddress[]>([])
const selectedAddress = ref<MallAddress | null>(null)
const submitting = ref(false)
const loading = ref(true)
const errorMsg = ref('')
// onShow 首次完整初始化；返回时静默刷新地址（保留已选，新建地址可见）
const inited = ref(false)

onLoad((options: any) => {
  if (options?.token) token.value = options.token
})

onShow(() => {
  if (!token.value) {
    errorMsg.value = '兑换链接无效'
    loading.value = false
    return
  }
  // 卡片直进时 App.vue 静默登录可能未完成：轮询等待登录态（≤2s），失败引导登录
  if (!uni.getStorageSync('token')) {
    let tries = 0
    const timer = setInterval(() => {
      tries += 1
      if (uni.getStorageSync('token')) {
        clearInterval(timer)
        startOnce()
      } else if (tries >= 8) {
        clearInterval(timer)
        // 审核合规：用户已取消过登录时不再反复跳转，保持当前页面可返回
        if (isLoginRecentlyCancelled()) {
          loading.value = false
          errorMsg.value = '登录后即可查看兑换卡'
          return
        }
        uni.navigateTo({ url: '/pages/login' })
      }
    }, 250)
    return
  }
  startOnce()
})

function startOnce() {
  if (inited.value) {
    refreshAddresses()
    return
  }
  inited.value = true
  init()
}

async function refreshAddresses() {
  // 仅待兑换状态需要地址
  if (coupon.value?.status !== 'ISSUED') return
  try {
    const addressRes = await mallApi.listAddresses()
    addresses.value = addressRes.data || []
    // 已选地址还在则保留；未选或已被删时回落到默认/第一个
    if (!addresses.value.some((a) => a.id === selectedAddress.value?.id)) {
      selectedAddress.value = addresses.value.find((a) => a.isDefault) || addresses.value[0] || null
    }
  } catch {
    // 静默失败，不打扰返回流程
  }
}

async function init() {
  loading.value = true
  errorMsg.value = ''
  try {
    const detail = await mallApi.couponDetail(token.value)
    coupon.value = detail.data || null
    if (!coupon.value) {
      errorMsg.value = '兑换卡不存在'
      return
    }
    if (coupon.value.status === 'ISSUED') {
      const addressRes = await mallApi.listAddresses()
      addresses.value = addressRes.data || []
      selectedAddress.value = addresses.value.find((a) => a.isDefault) || addresses.value[0] || null
    }
  } catch (error: any) {
    errorMsg.value = error?.message || '加载失败'
  } finally {
    loading.value = false
  }
}

function chooseAddress() {
  uni.$once('address:selected', (addr: MallAddress) => {
    selectedAddress.value = addr
  })
  uni.navigateTo({ url: '/pages/address/list?select=1' })
}

function goAddAddress() {
  uni.navigateTo({ url: '/pages/address/edit' })
}

async function submitRedeem() {
  if (!coupon.value) return
  if (!selectedAddress.value) {
    uni.showToast({ title: '请选择收货地址', icon: 'none' })
    return
  }
  if (submitting.value) return
  submitting.value = true
  try {
    const res = await mallApi.couponRedeem(token.value, selectedAddress.value.id)
    uni.showToast({ title: '兑换成功', icon: 'success' })
    setTimeout(() => {
      uni.redirectTo({ url: `/pages/order/result?orderNo=${res.data?.orderNo}&status=success` })
    }, 800)
  } catch (error: any) {
    uni.showToast({ title: error?.message || '兑换失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function goOrder(orderNo: string) {
  uni.navigateTo({ url: `/pages/order/detail?orderNo=${orderNo}` })
}

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">专属兑换卡</text>
    <view v-if="loading" class="loading-text">加载中...</view>
    <template v-else-if="errorMsg">
      <view class="empty-text">{{ errorMsg }}</view>
      <view v-if="errorMsg === '登录后即可查看兑换卡'" class="login-cta" @tap="goToLogin">
        <text class="login-cta-text">去登录</text>
      </view>
    </template>
    <template v-else-if="coupon">
      <!-- 商品卡 -->
      <view class="gift-card">
        <image
          class="gift-cover"
          :src="coupon.template.product.coverImage || '/static/default-gift.png'"
          mode="aspectFill"
        />
        <view class="gift-info">
          <text class="gift-name">{{ coupon.template.product.name }}</text>
          <view class="price-row">
            <text class="coupon-price">0 元</text>
            <text class="origin-price"
              >¥{{ (coupon.template.product.priceFen / 100).toFixed(0) }}</text
            >
          </view>
          <text class="coupon-name">{{ coupon.template.name }}</text>
        </view>
      </view>

      <!-- 已兑换：引导看订单 -->
      <view v-if="coupon.status === 'REDEEMED'" class="state-card">
        <text class="state-text">该兑换卡已使用</text>
        <button v-if="coupon.order" class="redeem-btn" @tap="goOrder(coupon.order.orderNo)">
          查看兑换订单
        </button>
      </view>

      <!-- 已过期 -->
      <view v-else-if="coupon.status === 'EXPIRED'" class="state-card">
        <text class="state-text">该兑换卡已过期，请联系客服</text>
      </view>

      <!-- 待兑换：地址 + 提交 -->
      <template v-else>
        <view class="section-card">
          <view v-if="selectedAddress" class="address-item" @tap="chooseAddress">
            <view class="address-info">
              <view class="address-top">
                <text class="address-receiver">{{ selectedAddress.receiver }}</text>
                <text class="address-phone">{{ selectedAddress.phone }}</text>
              </view>
              <text class="address-detail">
                {{ selectedAddress.province }}{{ selectedAddress.city }}{{ selectedAddress.district
                }}{{ selectedAddress.detail }}
              </text>
            </view>
            <view class="menu-arrow" />
          </view>
          <view v-else class="address-item" @tap="chooseAddress">
            <text class="address-empty">请选择收货地址</text>
            <view class="menu-arrow" />
          </view>
          <view v-if="addresses.length === 0" class="address-add" @tap="goAddAddress">
            <text class="address-add-text">+ 新增收货地址</text>
          </view>
        </view>

        <view class="expire-hint">
          <text>有效期至 {{ coupon.expireAt.slice(0, 10) }}</text>
        </view>

        <view class="footer-bar">
          <button class="redeem-btn" :disabled="submitting || !selectedAddress" @tap="submitRedeem">
            确认兑换（0 元）
          </button>
        </view>
      </template>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 20rpx 32rpx 180rpx;
  box-sizing: border-box;
}

.gift-card {
  display: flex;
  gap: 24rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
}

.gift-cover {
  width: 200rpx;
  height: 200rpx;
  border-radius: 16rpx;
  flex-shrink: 0;
  background: rgba(210, 194, 232, 0.4);
}

.gift-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  overflow: hidden;
}

.gift-name {
  font-size: 32rpx;
  font-weight: 600;
  color: #2a2a2e;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.price-row {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
}

.coupon-price {
  font-size: 36rpx;
  font-weight: 700;
  color: $mc-danger;
}

.origin-price {
  font-size: 24rpx;
  color: #8a8a92;
  text-decoration: line-through;
}

.coupon-name {
  font-size: 24rpx;
  color: #8a8a92;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.state-card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 48rpx 32rpx;
  display: flex;
  flex-direction: column;
  gap: 32rpx;
  align-items: center;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
}

.state-text {
  font-size: 28rpx;
  color: #8a8a92;
}

.section-card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 0 32rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
}

.address-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  padding: 32rpx 0;

  &:active {
    opacity: 0.7;
  }
}

.address-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  overflow: hidden;
}

.address-top {
  display: flex;
  gap: 16rpx;
  align-items: center;
}

.address-receiver {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.address-phone {
  font-size: 24rpx;
  color: #8a8a92;
}

.address-detail {
  font-size: 26rpx;
  color: #2a2a2e;
  line-height: 1.4;
}

.address-empty {
  flex: 1;
  font-size: 28rpx;
  color: #8a8a92;
}

.address-add {
  padding: 0 0 28rpx;

  &:active {
    opacity: 0.7;
  }
}

.address-add-text {
  font-size: 26rpx;
  color: #6e47b0;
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

.expire-hint {
  text-align: center;
  font-size: 24rpx;
  color: #5c5c64;
}

.footer-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: #f6f5f8;
}

.redeem-btn {
  width: 100%;
  height: 92rpx;
  line-height: 92rpx;
  background: #1c1c22;
  color: #ffffff;
  font-size: 32rpx;
  font-weight: 600;
  border-radius: 46rpx;
  border: none;

  &::after {
    border: none;
  }

  &[disabled] {
    background: #e6e6ec;
    color: #ffffff;
  }

  &:active {
    opacity: 0.85;
  }
}

.loading-text,
.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #8a8a92;
}

.login-cta {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 24rpx;
  padding: 20rpx 80rpx;
  background: rgba(110, 71, 176, 0.1);
  border-radius: 999rpx;

  &:active {
    opacity: 0.6;
  }
}

.login-cta-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #6e47b0;
}
</style>
