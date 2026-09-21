<script setup lang="ts">
import type { MallAddress } from '@/api/mall'
import type { GiftCard } from '@/api/points'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { mallApi } from '@/api/mall'
import { giftApi, pointsApi } from '@/api/points'

definePage({
  style: {
    navigationStyle: 'default',
    navigationBarBackgroundColor: '#F5FAFF',
    navigationBarTextStyle: 'black',
    navigationBarTitleText: '兑换确认',
    backgroundColor: '#F5FAFF',
  },
})

const giftId = ref('')
const gift = ref<GiftCard | null>(null)
const addresses = ref<MallAddress[]>([])
const selectedAddress = ref<MallAddress | null>(null)
const submitting = ref(false)
const loading = ref(true)
const errorMsg = ref('')
// onShow 只初始化一次；地址选择返回时不覆盖已选
const inited = ref(false)

onLoad((options: any) => {
  if (options?.id) giftId.value = options.id
})

onShow(() => {
  if (!uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  if (inited.value) return
  inited.value = true
  init()
})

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

async function submitRedeem() {
  if (!gift.value) return
  if (!selectedAddress.value) {
    uni.showToast({ title: '请选择收货地址', icon: 'none' })
    return
  }
  if (submitting.value) return
  submitting.value = true
  try {
    await pointsApi.redeem({
      giftId: gift.value.id,
      addressId: selectedAddress.value.id,
    })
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
          <text class="gift-price">{{ gift.pointsPrice }} 积分</text>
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
          {{ gift.stock <= 0 ? '已售罄' : `确认兑换（${gift.pointsPrice} 积分）` }}
        </button>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f5faff;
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
  border: 2rpx solid rgba(189, 200, 209, 0.2);
}

.gift-cover {
  width: 200rpx;
  height: 200rpx;
  border-radius: 16rpx;
  flex-shrink: 0;
  background: rgba(221, 244, 255, 0.3);
}

.gift-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  overflow: hidden;
}

.gift-name {
  font-size: 30rpx;
  font-weight: 700;
  color: #171c20;
}

.gift-desc {
  font-size: 24rpx;
  color: #6e7881;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.gift-price {
  font-size: 28rpx;
  font-weight: 700;
  color: #00658d;
}

/* 地址卡 */
.section-card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 0 32rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(189, 200, 209, 0.2);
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
  font-size: 30rpx;
  font-weight: 600;
  color: #171c20;
}

.address-phone {
  font-size: 24rpx;
  color: #6e7881;
}

.address-detail {
  font-size: 26rpx;
  color: #171c20;
}

.address-empty {
  flex: 1;
  font-size: 28rpx;
  color: #6e7881;
}

.address-add {
  padding: 0 0 28rpx;

  &:active {
    opacity: 0.7;
  }
}

.address-add-text {
  font-size: 26rpx;
  color: #00658d;
  font-weight: 600;
}

.menu-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 4rpx solid #bdc8d1;
  border-right: 4rpx solid #bdc8d1;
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
  background: #f5faff;
}

.redeem-btn {
  width: 100%;
  height: 92rpx;
  line-height: 92rpx;
  background: #00aeef;
  color: #ffffff;
  font-size: 30rpx;
  font-weight: 700;
  border-radius: 46rpx;
  border: none;

  &::after {
    border: none;
  }

  &[disabled] {
    background: #bdc8d1;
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
  color: #6e7881;
}
</style>
