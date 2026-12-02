<script setup lang="ts">
import type { MyCoupon } from '@/api/mall'
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { mallApi } from '@/api/mall'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#FBF7F4',
  },
})

const list = ref<MyCoupon[]>([])
const loading = ref(true)
const isLoggedIn = ref(false)

const STATUS_TEXT: Record<string, string> = {
  ISSUED: '待兑换',
  REDEEMED: '已兑换',
  EXPIRED: '已过期',
}

function fmtDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function load() {
  isLoggedIn.value = !!uni.getStorageSync('token')
  if (!isLoggedIn.value) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const res = await mallApi.myCoupons()
    list.value = res.data || []
  } catch (error: any) {
    console.error('兑换卡加载失败:', error)
  } finally {
    loading.value = false
  }
}

onShow(load)

function goLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

function goRedeem(item: MyCoupon) {
  uni.navigateTo({ url: `/pages/coupon/redeem?token=${item.token}` })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar title="我的兑换卡" />

    <template v-if="!isLoggedIn">
      <view class="empty-block">
        <text class="empty-title">登录后查看我的兑换卡</text>
        <view class="primary-btn" @tap="goLogin">
          <text class="primary-btn-text">去登录</text>
        </view>
      </view>
    </template>

    <template v-else>
      <view v-if="loading" class="hint-text">加载中...</view>
      <view v-else-if="list.length === 0" class="empty-block">
        <text class="empty-title">还没有兑换卡</text>
        <text class="empty-sub">参与「推荐有礼」等活动即可获得</text>
      </view>
      <view v-else class="coupon-list">
        <view
          v-for="item in list"
          :key="item.id"
          class="coupon-card"
          :class="{ dimmed: item.status !== 'ISSUED' }"
        >
          <image
            class="coupon-cover"
            :src="item.coverImage || '/static/default-avatar.png'"
            mode="aspectFill"
          />
          <view class="coupon-info">
            <text class="coupon-name">{{ item.couponName }}</text>
            <text v-if="item.productName" class="coupon-product">{{ item.productName }}</text>
            <text class="coupon-meta">
              {{
                item.status === 'REDEEMED' && item.redeemedAt
                  ? `${fmtDate(item.redeemedAt)} 已兑换`
                  : `${fmtDate(item.expireAt)} 前有效`
              }}
            </text>
          </view>
          <view class="coupon-right">
            <text class="coupon-status" :class="item.status.toLowerCase()">{{
              STATUS_TEXT[item.status] || item.status
            }}</text>
            <view v-if="item.status === 'ISSUED'" class="redeem-btn" @tap="goRedeem(item)">
              <text class="redeem-btn-text">去兑换</text>
            </view>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #fbf7f4;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

.empty-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 80rpx 40rpx;
  margin-top: 40rpx;
}
.empty-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #333333;
}
.empty-sub {
  font-size: 24rpx;
  color: #999999;
}
.hint-text {
  padding: 48rpx 0;
  text-align: center;
  font-size: 24rpx;
  color: #999999;
}

.coupon-list {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}
.coupon-card {
  display: flex;
  align-items: center;
  gap: 20rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
}
.coupon-card.dimmed {
  opacity: 0.72;
}
.coupon-cover {
  width: 120rpx;
  height: 120rpx;
  border-radius: 16rpx;
  background: #f1e9df;
  flex-shrink: 0;
}
.coupon-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.coupon-name {
  font-size: 28rpx;
  font-weight: 700;
  color: #333333;
}
.coupon-product {
  font-size: 22rpx;
  color: #7a7268;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.coupon-meta {
  font-size: 20rpx;
  color: #b0a89d;
}
.coupon-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12rpx;
  flex-shrink: 0;
}
.coupon-status {
  font-size: 22rpx;
}
.coupon-status.issued {
  color: #b95b33;
}
.coupon-status.redeemed {
  color: #4e8a5a;
}
.coupon-status.expired {
  color: #b0a89d;
}
.redeem-btn {
  padding: 10rpx 28rpx;
  background: linear-gradient(135deg, #8e4553 0%, #c4737e 100%);
  border-radius: 32rpx;
}
.redeem-btn-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #ffffff;
}

.primary-btn {
  margin-top: 16rpx;
  padding: 20rpx 80rpx;
  background: linear-gradient(135deg, #8e4553 0%, #c4737e 100%);
  border-radius: 44rpx;
}
.primary-btn-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #ffffff;
}
</style>
