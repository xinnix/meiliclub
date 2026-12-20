<script setup lang="ts">
/**
 * 服务聚合页（tabBar「服务」）：测肤 / 我的门店 / 专属顾问 / 服务档案 / 服务动态 / 我的订单 / 在线咨询。
 * 未登录态个人入口统一先跳登录页（同 points/index.vue requireLogin 习惯）；在线咨询公开直达。
 */
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { channelApi } from '@/api/channel'
import AppNavBar from '@/components/AppNavBar.vue'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

/** 绑定门店名（有绑定 → 我的门店进 bound，未绑定 → claim） */
const bindingStoreName = ref('')

onShow(() => {
  if (!uni.getStorageSync('token')) {
    bindingStoreName.value = ''
    return
  }
  channelApi
    .getBinding()
    .then((res) => {
      bindingStoreName.value = res.data?.binding?.store?.name || ''
    })
    .catch(() => {
      bindingStoreName.value = ''
    })
})

function requireLogin(): boolean {
  if (uni.getStorageSync('token')) return true
  uni.navigateTo({ url: '/pages/login' })
  return false
}

function goSkin() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/skin/index' })
}

function goMyStore() {
  if (!requireLogin()) return
  uni.navigateTo({ url: bindingStoreName.value ? '/pages/store/bound' : '/pages/store/claim' })
}

function goStaff() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/staff/index' })
}

function goOrders() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/order/list' })
}

function goServiceProfile() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/service-profile/index' })
}

function goServiceFeed() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/service-feed/index' })
}

/** 在线咨询：公开入口（登录门槛由客服入口自身处理） */
function goConsult() {
  uni.navigateTo({ url: '/pages/service/index' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">服务中心</text>
    <text class="hub-sub">测肤、门店、顾问与订单，一站直达</text>

    <view class="hub-grid">
      <view class="hub-card" @tap="goSkin">
        <view class="hub-dot purple" />
        <text class="hub-title">AI 测肤</text>
        <text class="hub-desc">问卷 + 照片，生成肌肤报告</text>
        <text class="hub-link">去测肤 ›</text>
      </view>
      <view class="hub-card" @tap="goMyStore">
        <view class="hub-dot lime" />
        <text class="hub-title">我的门店</text>
        <text class="hub-desc">{{ bindingStoreName || '领取到店券绑定门店' }}</text>
        <text class="hub-link">{{ bindingStoreName ? '查看门店 ›' : '领取并绑定 ›' }}</text>
      </view>
      <view class="hub-card" @tap="goOrders">
        <view class="hub-dot purple" />
        <text class="hub-title">我的订单</text>
        <text class="hub-desc">查看订单与物流进度</text>
        <text class="hub-link">全部订单 ›</text>
      </view>
      <view class="hub-card" @tap="goStaff">
        <view class="hub-dot lime" />
        <text class="hub-title">专属顾问</text>
        <text class="hub-desc">一对一美丽顾问服务</text>
        <text class="hub-link">联系顾问 ›</text>
      </view>
      <view class="hub-card" @tap="goServiceProfile">
        <view class="hub-dot purple" />
        <text class="hub-title">服务档案</text>
        <text class="hub-desc">偏好与护理记录</text>
        <text class="hub-link">查看档案 ›</text>
      </view>
      <view class="hub-card" @tap="goServiceFeed">
        <view class="hub-dot lime" />
        <text class="hub-title">服务动态</text>
        <text class="hub-desc">提醒与售后进展</text>
        <text class="hub-link">查看动态 ›</text>
      </view>
    </view>

    <!-- 在线咨询：品牌紫渐变主入口（公开） -->
    <view class="consult-card" @tap="goConsult">
      <view class="consult-meta">
        <text class="consult-title">在线咨询</text>
        <text class="consult-desc">AI 客服 24 小时在线，复杂问题转接专属顾问</text>
      </view>
      <text class="consult-link">去咨询 ›</text>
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

.hub-sub {
  display: block;
  padding: 8rpx 32rpx 0;
  font-size: 24rpx;
  color: #8a8a92;
}

.hub-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20rpx;
  padding: 28rpx 32rpx 0;
}

.hub-card {
  background: linear-gradient(180deg, #f7f2fb 0%, #ffffff 100%);
  border: 1rpx solid #d2c2e8;
  border-radius: 40rpx;
  padding: 30rpx 28rpx;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  box-shadow: 0 12rpx 32rpx rgba(79, 61, 120, 0.06);
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.hub-dot {
  width: 16rpx;
  height: 16rpx;
  border-radius: 50%;
  margin-bottom: 12rpx;

  &.purple {
    background: #6e47b0;
  }

  &.lime {
    background: #b7c85a;
  }
}

.hub-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.hub-desc {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #8a8a92;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
}

.hub-link {
  margin-top: 14rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
}

.consult-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  margin: 24rpx 32rpx 0;
  padding: 32rpx;
  border-radius: 40rpx;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  box-shadow: 0 16rpx 40rpx rgba(79, 61, 120, 0.16);
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.88;
  }
}

.consult-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.consult-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #ffffff;
}

.consult-desc {
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.82);
  line-height: 1.5;
}

.consult-link {
  flex-shrink: 0;
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
}
</style>
