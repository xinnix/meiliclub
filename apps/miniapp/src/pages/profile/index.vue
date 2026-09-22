<script setup lang="ts">
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { authApi } from '@/api/auth'
import { pointsApi } from '@/api/points'

definePage({
  style: {
    navigationStyle: 'default',
    navigationBarBackgroundColor: '#F5FAFF',
    navigationBarTextStyle: 'black',
    navigationBarTitleText: '我的',
    backgroundColor: '#F5FAFF',
  },
})

const isLoggedIn = ref(false)
const pointsBalance = ref<number | null>(null)
const userInfo = ref<{
  username?: string
  email?: string
  nickname?: string
  phone?: string
  avatar?: string
}>({})

const displayName = computed(() => {
  if (!isLoggedIn.value) return '未登录'
  return userInfo.value.nickname || userInfo.value.username || '用户'
})

const subTitle = computed(() => {
  if (!isLoggedIn.value) return '点击登录'
  return userInfo.value.email || userInfo.value.phone || ''
})

onShow(async () => {
  const token = uni.getStorageSync('token')
  isLoggedIn.value = !!token

  if (!token) {
    userInfo.value = {}
    pointsBalance.value = null
    return
  }

  const storedUserInfo = uni.getStorageSync('userInfo')
  if (storedUserInfo) {
    userInfo.value = { ...storedUserInfo }
  }

  // 刷新用户信息
  try {
    const res = await authApi.getProfile()
    if (res.data) {
      userInfo.value = { ...res.data }
      uni.setStorageSync('userInfo', res.data)
    }
  } catch (error) {
    console.error('刷新用户信息失败:', error)
  }

  // 刷新积分余额（失败静默，不阻塞页面）
  try {
    const summaryRes = await pointsApi.getSummary()
    pointsBalance.value = summaryRes.data?.pointsBalance ?? 0
  } catch {
    pointsBalance.value = null
  }
})

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

function goToOrders() {
  uni.switchTab({ url: '/pages/order/list' })
}

function goToPoints() {
  uni.navigateTo({ url: '/pages/points/index' })
}

function goToLedger() {
  uni.navigateTo({ url: '/pages/points/ledger' })
}

function goToAddress() {
  uni.navigateTo({ url: '/pages/address/list' })
}

function goToStaff() {
  uni.navigateTo({ url: '/pages/staff/index' })
}

function goToService() {
  uni.navigateTo({ url: '/pages/service/index' })
}

function goToEditProfile() {
  uni.navigateTo({ url: '/pages/profile/edit' })
}

function goToAgreement(type: 'user' | 'privacy') {
  const path = type === 'user' ? 'user-agreement' : 'privacy-policy'
  uni.navigateTo({ url: `/pages/agreement/${path}` })
}

function handleLogout() {
  uni.showModal({
    title: '退出登录',
    content: '确定要退出当前账号吗？',
    success: (res) => {
      if (res.confirm) {
        uni.removeStorageSync('token')
        uni.removeStorageSync('refreshToken')
        uni.removeStorageSync('userInfo')
        isLoggedIn.value = false
        userInfo.value = {}
        uni.showToast({ title: '已退出登录', icon: 'none' })
      }
    },
  })
}
</script>

<template>
  <view class="page-root">
    <!-- 用户信息卡 -->
    <view class="user-card" @tap="!isLoggedIn && goToLogin()">
      <image
        class="user-avatar"
        :src="userInfo.avatar || '/static/default-avatar.png'"
        mode="aspectFill"
      />
      <view class="user-info">
        <text class="user-name">{{ displayName }}</text>
        <text v-if="subTitle" class="user-sub">{{ subTitle }}</text>
      </view>
      <view v-if="!isLoggedIn" class="user-action">
        <text class="user-action-text">登录</text>
      </view>
    </view>

    <!-- 订单入口 -->
    <view class="section-card">
      <view class="menu-item" @tap="goToPoints">
        <text class="menu-label">积分商城</text>
        <view class="menu-right">
          <text v-if="isLoggedIn && pointsBalance !== null" class="menu-value">{{
            pointsBalance
          }}</text>
          <view class="menu-arrow" />
        </view>
      </view>
      <view class="menu-item" @tap="goToLedger">
        <text class="menu-label">我的积分</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToOrders">
        <text class="menu-label">我的订单</text>
        <view class="menu-arrow" />
      </view>
    </view>

    <!-- 通用菜单 -->
    <view class="section-card">
      <view class="menu-item" @tap="goToStaff">
        <text class="menu-label">专属顾问</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToService">
        <text class="menu-label">在线咨询</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAddress">
        <text class="menu-label">收货地址</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToEditProfile">
        <text class="menu-label">编辑资料</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAgreement('user')">
        <text class="menu-label">用户协议</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAgreement('privacy')">
        <text class="menu-label">隐私政策</text>
        <view class="menu-arrow" />
      </view>
    </view>

    <!-- 退出登录 -->
    <view v-if="isLoggedIn" class="logout-btn" @tap="handleLogout">
      <text class="logout-text">退出登录</text>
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

/* 用户信息卡 */
.user-card {
  display: flex;
  align-items: center;
  gap: 28rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 40rpx 32rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(189, 200, 209, 0.2);
}

.user-avatar {
  width: 120rpx;
  height: 120rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: rgba(221, 244, 255, 0.3);
}

.user-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  overflow: hidden;
}

.user-name {
  font-size: 34rpx;
  font-weight: 700;
  color: #171c20;
}

.user-sub {
  font-size: 24rpx;
  color: #6e7881;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-action {
  padding: 10rpx 36rpx;
  background: #00aeef;
  border-radius: 32rpx;
}

.user-action-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #ffffff;
}

/* 卡片与菜单 */
.section-card {
  background: #ffffff;
  border-radius: 24rpx;
  margin-bottom: 24rpx;
  padding: 0 32rpx;
  border: 2rpx solid rgba(189, 200, 209, 0.2);
}

.menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 32rpx 0;
  border-bottom: 2rpx solid rgba(189, 200, 209, 0.1);

  &:last-child {
    border-bottom: none;
  }

  &:active {
    opacity: 0.7;
  }
}

.menu-label {
  font-size: 30rpx;
  color: #171c20;
  font-weight: 500;
}

.menu-right {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.menu-value {
  font-size: 26rpx;
  font-weight: 700;
  color: #00658d;
}

.menu-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 4rpx solid #bdc8d1;
  border-right: 4rpx solid #bdc8d1;
  transform: rotate(45deg);
}

/* 退出登录 */
.logout-btn {
  margin-top: 48rpx;
  height: 96rpx;
  background: #ffffff;
  border-radius: 24rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2rpx solid rgba(189, 200, 209, 0.2);

  &:active {
    opacity: 0.7;
  }
}

.logout-text {
  font-size: 30rpx;
  font-weight: 700;
  color: #e5484d;
}
</style>
