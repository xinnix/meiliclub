<script setup lang="ts">
import type { MallAddress } from '@/api/mall'
import type { GiftCard } from '@/api/points'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { mallApi } from '@/api/mall'
import { giftApi, pointsApi } from '@/api/points'
import { clearLoginCancelled, isLoginRecentlyCancelled } from '@/utils/login-guard'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const giftId = ref('')
const gift = ref<GiftCard | null>(null)
const addresses = ref<MallAddress[]>([])
const selectedAddress = ref<MallAddress | null>(null)
const submitting = ref(false)
const loading = ref(true)
const errorMsg = ref('')
// onShow 首次完整初始化；返回时静默刷新地址（保留已选，新建地址可见）
const inited = ref(false)

onLoad((options: any) => {
  if (options?.id) giftId.value = options.id
})

onShow(() => {
  if (!uni.getStorageSync('token')) {
    // 审核合规：兑换虽需登录，但用户已取消过登录时不再反复跳转，轻提示后返回上一页
    if (isLoginRecentlyCancelled()) {
      uni.showToast({ title: '登录后即可兑换，可在「我的」页登录', icon: 'none' })
      uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/index' }) })
      return
    }
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  clearLoginCancelled()
  if (inited.value) {
    refreshAddresses()
    return
  }
  inited.value = true
  init()
})

async function refreshAddresses() {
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
    const [giftRes, addressRes] = await Promise.all([giftApi.list(), mallApi.listAddresses()])
    gift.value = (giftRes.data || []).find((g) => g.id === giftId.value) || null
    addresses.value = addressRes.data || []
    selectedAddress.value = addresses.value.find((a) => a.isDefault) || addresses.value[0] || null

    if (!gift.value) {
      errorMsg.value = '礼品不存在或已下架'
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

/** 价签：纯积分「X 积分」；换购「X 积分 + ¥y」 */
function priceText(item: GiftCard) {
  const cash =
    item.cashPriceFen && item.cashPriceFen > 0 ? ` + ¥${(item.cashPriceFen / 100).toFixed(2)}` : ''
  return `${item.pointsPrice} 积分${cash}`
}

async function submitRedeem() {
  if (!gift.value) return
  if (!selectedAddress.value) {
    uni.showToast({ title: '请选择收货地址', icon: 'none' })
    return
  }
  if (submitting.value) return
  submitting.value = true
  try {
    const res = await pointsApi.redeem({
      giftId: gift.value.id,
      addressId: selectedAddress.value.id,
    })
    const order = res.data
    // 积分+现金单：积分已扣，跳订单确认页支付现金部分；超时未支付系统自动退回积分与名额
    if (order && order.status === 'PENDING' && (order.totalAmountFen ?? 0) > 0) {
      uni.redirectTo({ url: `/pages/order/confirm/index?orderNo=${order.orderNo}` })
      return
    }
    uni.showToast({ title: '兑换成功', icon: 'success' })
    setTimeout(() => {
      uni.redirectTo({ url: '/pages/points/orders' })
    }, 800)
  } catch (error: any) {
    uni.showToast({ title: error?.message || '兑换失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">兑换确认</text>
    <view v-if="loading" class="loading-text">加载中...</view>
    <view v-else-if="errorMsg" class="empty-text">{{ errorMsg }}</view>
    <template v-else-if="gift">
      <!-- 礼品摘要 -->
      <view class="gift-card">
        <image
          class="gift-cover"
          :src="gift.coverImage || '/static/default-gift.png'"
          mode="aspectFill"
        />
        <view class="gift-info">
          <text class="gift-name">{{ gift.name }}</text>
          <text class="gift-desc">{{ gift.description || '暂无描述' }}</text>
          <text class="gift-price">{{ priceText(gift) }}</text>
          <text v-if="(gift.cashPriceFen ?? 0) > 0" class="gift-hint">
            积分立即扣除，超时未完成支付将自动退回积分与名额
          </text>
        </view>
      </view>

      <!-- 收货地址 -->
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

      <!-- 提交 -->
      <view class="footer-bar">
        <button
          class="redeem-btn"
          :disabled="submitting || !selectedAddress || gift.stock <= 0"
          @tap="submitRedeem"
        >
          {{ gift.stock <= 0 ? '已售罄' : `确认兑换（${priceText(gift)}）` }}
        </button>
      </view>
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

/* 礼品卡 */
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

.gift-desc {
  font-size: 24rpx;
  color: #8a8a92;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.gift-price {
  font-size: 28rpx;
  font-weight: 700;
  color: #6e47b0;
}

.gift-hint {
  font-size: 22rpx;
  color: #6e47b0;
  line-height: 1.4;
}

/* 地址卡 */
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

/* 底部按钮 */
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
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;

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
</style>
