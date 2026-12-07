<script setup lang="ts">
import type { ChannelBinding } from '@/api/channel'
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { authApi } from '@/api/auth'
import { channelApi } from '@/api/channel'
import { pointsApi } from '@/api/points'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const isLoggedIn = ref(false)
const pointsBalance = ref<number | null>(null)
const levelName = ref('')
const nextLevelName = ref('')
const levelMinGrowth = ref(0)
const nextLevelMinGrowth = ref(0)
const cycleGrowthValue = ref(0)
const userInfo = ref<{
  username?: string
  email?: string
  nickname?: string
  phone?: string
  avatar?: string
}>({})

/** 等级成长进度（演示 mem-card 的 lv-bar：距下一等级百分比） */
const levelProgress = computed(() => {
  if (!isLoggedIn.value || !nextLevelName.value) return null
  const span = nextLevelMinGrowth.value - levelMinGrowth.value
  const done = cycleGrowthValue.value - levelMinGrowth.value
  const percent = span > 0 ? Math.min(100, Math.max(2, Math.round((done / span) * 100))) : 100
  const gap = Math.max(0, nextLevelMinGrowth.value - cycleGrowthValue.value)
  return { percent, text: `距「${nextLevelName.value}」还差 ${gap} 成长值` }
})

/** 我的门店（A-P3 渠道绑定实数据）：有绑定展示店名 + 美容师，点击进「我的门店」 */
const channelBinding = ref<ChannelBinding | null>(null)
const bindingStore = computed(() => channelBinding.value?.store ?? null)
const bindingStaffName = computed(() => channelBinding.value?.storeStaff?.name || '')

/** 昵称优先；微信静默注册的 wx_ 前缀 username 不直接展示；超 8 字截断（与首页一致） */
const displayName = computed(() => {
  if (!isLoggedIn.value) return '未登录'
  const n = userInfo.value.nickname?.trim()
  if (n) return n.length > 8 ? `${n.slice(0, 8)}…` : n
  const u = userInfo.value.username
  if (u && !u.startsWith('wx_')) return u.length > 8 ? `${u.slice(0, 8)}…` : u
  return '美丽俱乐部会员'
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
    channelBinding.value = null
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

  // 刷新积分余额与等级（失败静默，不阻塞页面）
  try {
    const summaryRes = await pointsApi.getSummary()
    pointsBalance.value = summaryRes.data?.pointsBalance ?? 0
    levelName.value = summaryRes.data?.level?.name || ''
    cycleGrowthValue.value = summaryRes.data?.cycleGrowthValue ?? 0
    levelMinGrowth.value = summaryRes.data?.level?.minGrowthValue ?? 0
    nextLevelName.value = summaryRes.data?.nextLevel?.name || ''
    nextLevelMinGrowth.value = summaryRes.data?.nextLevel?.minGrowthValue ?? 0
  } catch {
    pointsBalance.value = null
  }

  // 刷新渠道绑定（失败静默，保持上次展示）
  try {
    const bindingRes = await channelApi.getBinding()
    channelBinding.value = bindingRes.data?.binding ?? null
  } catch (error) {
    console.error('刷新门店绑定失败:', error)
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

function goToReferral() {
  uni.navigateTo({ url: '/pages/referral/index' })
}

function goToCoupons() {
  uni.navigateTo({ url: '/pages/coupons/index' })
}

/** 我的门店：已绑定进详情；未绑定去领券选店（登录门槛由目标页处理） */
function goMyStore() {
  if (bindingStore.value) {
    uni.navigateTo({ url: '/pages/store/bound' })
    return
  }
  uni.navigateTo({ url: '/pages/store/claim' })
}

function goToAddress() {
  uni.navigateTo({ url: '/pages/address/list' })
}

function goToSettings() {
  uni.navigateTo({ url: '/pages/service-settings/index' })
}

function goToServiceProfile() {
  uni.navigateTo({ url: '/pages/service-profile/index' })
}

function goToSkinArchive() {
  uni.navigateTo({ url: '/pages/skin/archive' })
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
    <AppNavBar />
    <!-- 会员卡（演示 mem-card：渐变卡 + 等级 pill + 积分 stat + 成长进度条），点击进入编辑资料 -->
    <view class="mem-card" @tap="isLoggedIn ? goToEditProfile() : goToLogin()">
      <view class="mem-top">
        <image
          class="user-avatar"
          :src="userInfo.avatar || '/static/default-avatar.png'"
          mode="aspectFill"
        />
        <view class="user-info">
          <view class="mem-name-row">
            <text class="user-name">{{ displayName }}</text>
            <view v-if="isLoggedIn && levelName" class="level-badge">
              <text class="level-badge-text">{{ levelName }}</text>
            </view>
          </view>
          <text v-if="subTitle" class="user-sub">{{ subTitle }}</text>
        </view>
        <view v-if="!isLoggedIn" class="user-action">
          <text class="user-action-text">登录</text>
        </view>
        <view v-else class="mem-points" @tap.stop="goToPoints">
          <text class="mem-points-num">{{ pointsBalance !== null ? pointsBalance : '···' }}</text>
          <text class="mem-points-label">积分 ›</text>
        </view>
      </view>
      <view v-if="levelProgress" class="mem-progress">
        <view class="mem-progress-track">
          <view class="mem-progress-fill" :style="{ width: `${levelProgress.percent}%` }" />
        </view>
        <text class="mem-progress-text">{{ levelProgress.text }}</text>
      </view>
    </view>

    <!-- 我的门店（渠道绑定实数据）：已绑定展示店名 + 美容师；未绑定引导领券选店 -->
    <view class="store-card" @tap="goMyStore">
      <view class="store-icon">
        <view class="store-pin" />
      </view>
      <view class="store-info">
        <text class="store-title">我的门店</text>
        <block v-if="bindingStore">
          <text class="store-value">{{ bindingStore.name }}</text>
          <text class="store-time">{{
            bindingStaffName ? `专属美容师 ${bindingStaffName}` : '扫码添加门店美容师'
          }}</text>
        </block>
        <text v-else-if="!isLoggedIn" class="store-hint">登录后领取到店券，绑定专属门店</text>
        <text v-else class="store-hint">领取到店券，绑定你的专属门店</text>
      </view>
      <view class="store-arrow" />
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
      <view class="menu-item" @tap="goToCoupons">
        <text class="menu-label">我的兑换卡</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToSkinArchive">
        <text class="menu-label">我的皮肤档案</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToReferral">
        <text class="menu-label">推荐有礼</text>
        <view class="menu-arrow" />
      </view>
    </view>

    <!-- 通用菜单 -->
    <view class="section-card">
      <view class="menu-item" @tap="goToServiceProfile">
        <text class="menu-label">服务档案</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToSettings">
        <text class="menu-label">偏好与授权</text>
        <view class="menu-arrow" />
      </view>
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
  background-color: #f6f5f8;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

/* 会员卡（演示 mem-card）：银卡渐变 + lilac 描边 */
.mem-card {
  background: linear-gradient(160deg, #f8f6fa, #e6e2ea 55%, #d2cdd6);
  border-radius: 44rpx;
  padding: 40rpx 32rpx 32rpx;
  margin-bottom: 24rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.55);
  box-shadow: 0 16rpx 40rpx rgba(79, 61, 120, 0.08);
}

.mem-top {
  display: flex;
  align-items: center;
  gap: 28rpx;
}

.user-avatar {
  width: 120rpx;
  height: 120rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: rgba(110, 71, 176, 0.1);
  border: 2rpx solid rgba(210, 194, 232, 0.8);
}

.user-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  overflow: hidden;
}

.mem-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  overflow: hidden;
}

.user-name {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 36rpx;
  font-weight: 700;
  color: #2a2a2e;
}

/* 等级 pill：白底紫字（银卡上的徽章） */
.level-badge {
  background: rgba(255, 255, 255, 0.9);
  border: 1rpx solid rgba(210, 194, 232, 0.9);
  border-radius: 999rpx;
  padding: 4rpx 16rpx;
  flex-shrink: 0;
}

.level-badge-text {
  font-size: 20rpx;
  color: #6e47b0;
  font-weight: 600;
  letter-spacing: 1rpx;
}

.user-sub {
  font-size: 24rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 积分 stat（点击进积分商城） */
.mem-points {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2rpx;
  flex-shrink: 0;
  padding: 8rpx 0 8rpx 20rpx;
}

.mem-points-num {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 40rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.1;
}

.mem-points-label {
  font-size: 20rpx;
  color: #6e47b0;
}

/* 成长进度（演示 lv-bar） */
.mem-progress {
  margin-top: 28rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.mem-progress-track {
  height: 10rpx;
  background: rgba(110, 71, 176, 0.14);
  border-radius: 999rpx;
  overflow: hidden;
}

.mem-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #b7a3e0, #6e47b0);
  border-radius: 999rpx;
}

.mem-progress-text {
  font-size: 22rpx;
  color: #5c5c64;
}

/* 登录入口 pill：黑底 */
.user-action {
  padding: 10rpx 36rpx;
  background: #1c1c22;
  border-radius: 999rpx;
  flex-shrink: 0;
}

.user-action-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #ffffff;
}

/* 我的门店卡：渠道绑定门店 + 美容师；未绑定时引导领券选店 */
.store-card {
  display: flex;
  align-items: center;
  gap: 22rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 40rpx;
  padding: 28rpx;
  margin-bottom: 24rpx;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.store-icon {
  width: 72rpx;
  height: 72rpx;
  border-radius: 16rpx;
  background: rgba(110, 71, 176, 0.08);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

/* 手绘门店定位 pin：泪滴形旋转 + 中心点 */
.store-pin {
  width: 30rpx;
  height: 30rpx;
  border: 4rpx solid #6e47b0;
  border-radius: 50% 50% 50% 0;
  transform: rotate(-45deg);
  position: relative;

  &::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    width: 10rpx;
    height: 10rpx;
    margin: -5rpx 0 0 -5rpx;
    border-radius: 50%;
    background: #8b64c4;
  }
}

.store-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.store-title {
  font-size: 24rpx;
  color: #8a8a92;
}

.store-value {
  font-size: 30rpx;
  font-weight: 700;
  color: #6e47b0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.store-hint {
  font-size: 22rpx;
  color: #8a8a92;
}

.store-time {
  font-size: 22rpx;
  color: #8a8a92;
}

.store-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 4rpx solid #d8d5de;
  border-right: 4rpx solid #d8d5de;
  transform: rotate(45deg);
  flex-shrink: 0;
}

/* 卡片与菜单 */
.section-card {
  background: rgba(255, 255, 255, 0.92);
  border-radius: 40rpx;
  margin-bottom: 24rpx;
  padding: 0 32rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
}

.menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 32rpx 0;
  border-bottom: 2rpx solid rgba(42, 42, 46, 0.05);

  &:last-child {
    border-bottom: none;
  }

  &:active {
    opacity: 0.7;
  }
}

.menu-label {
  font-size: 32rpx;
  color: #2a2a2e;
  font-weight: 600;
}

.menu-right {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.menu-value {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 28rpx;
  font-weight: 700;
  color: #6e47b0;
}

.menu-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 4rpx solid #d8d5de;
  border-right: 4rpx solid #d8d5de;
  transform: rotate(45deg);
}

/* 退出登录 */
.logout-btn {
  margin-top: 48rpx;
  height: 96rpx;
  background: rgba(255, 255, 255, 0.92);
  border-radius: 40rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid rgba(210, 194, 232, 0.4);

  &:active {
    opacity: 0.7;
  }
}

.logout-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #e5484d;
}
</style>
