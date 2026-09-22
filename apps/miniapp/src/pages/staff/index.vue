<script setup lang="ts">
import type { StaffMember } from '@/api/staff'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { staffApi } from '@/api/staff'

definePage({
  style: {
    navigationBarBackgroundColor: '#F5FAFF',
    navigationBarTextStyle: 'black',
    navigationBarTitleText: '销售顾问',
    backgroundColor: '#F5FAFF',
  },
})

const staff = ref<StaffMember[]>([])
const loading = ref(true)

// 直接打开本页（分享/扫码/开发者工具直达）时页面栈为空，原生导航无返回键，需页内返回
const showBack = ref(false)

onLoad(() => {
  showBack.value = getCurrentPages().length > 1
})

onShow(async () => {
  loading.value = true
  try {
    const res = await staffApi.list()
    staff.value = res.data || []
  } catch (error) {
    console.error('加载销售顾问失败:', error)
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
})

function goBack() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
  } else {
    uni.switchTab({ url: '/pages/index' })
  }
}

function showQrCode(member: StaffMember) {
  if (!member.qrUrl) {
    uni.showToast({ title: '该顾问暂未开放', icon: 'none' })
    return
  }
  uni.previewImage({ urls: [member.qrUrl] })
}
</script>

<template>
  <view class="page-root">
    <view v-if="showBack" class="back-row" @tap="goBack">
      <view class="back-arrow" />
      <text class="back-text">返回</text>
    </view>

    <view v-if="loading && staff.length === 0" class="empty-tip">
      <text class="empty-text">加载中...</text>
    </view>

    <view v-else-if="staff.length === 0" class="empty-tip">
      <text class="empty-text">暂无顾问</text>
    </view>

    <template v-else>
      <view v-for="member in staff" :key="member.id" class="staff-card" @tap="showQrCode(member)">
        <image
          class="staff-avatar"
          :src="member.avatar || '/static/default-avatar.png'"
          mode="aspectFill"
        />
        <view class="staff-info">
          <view class="staff-name-row">
            <text class="staff-name">{{ member.name }}</text>
            <text v-if="member.title" class="staff-title">{{ member.title }}</text>
          </view>
          <text v-if="member.bio" class="staff-bio">{{ member.bio }}</text>
        </view>
        <view class="staff-action">
          <text class="staff-action-text">二维码添加</text>
        </view>
      </view>

      <view class="page-hint">
        <text class="hint-text">点击顾问卡片，长按识别二维码添加企业微信</text>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f5faff;
  padding: 32rpx 32rpx 60rpx;
  box-sizing: border-box;
}

.back-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 8rpx 0 24rpx;

  &:active {
    opacity: 0.6;
  }
}

.back-arrow {
  width: 18rpx;
  height: 18rpx;
  border-left: 4rpx solid #171c20;
  border-bottom: 4rpx solid #171c20;
  transform: rotate(45deg);
}

.back-text {
  font-size: 28rpx;
  font-weight: 500;
  color: #171c20;
}

.empty-tip {
  padding: 160rpx 0;
  text-align: center;
}

.empty-text {
  font-size: 28rpx;
  color: #6e7881;
}

.staff-card {
  display: flex;
  align-items: center;
  gap: 24rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 36rpx 32rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(189, 200, 209, 0.2);

  &:active {
    opacity: 0.7;
  }
}

.staff-avatar {
  width: 112rpx;
  height: 112rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: rgba(221, 244, 255, 0.3);
}

.staff-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  overflow: hidden;
}

.staff-name-row {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
}

.staff-name {
  font-size: 32rpx;
  font-weight: 700;
  color: #171c20;
}

.staff-title {
  font-size: 24rpx;
  color: #6e7881;
}

.staff-bio {
  font-size: 26rpx;
  color: #6e7881;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.staff-action {
  padding: 14rpx 28rpx;
  background: #00aeef;
  border-radius: 32rpx;
  flex-shrink: 0;
}

.staff-action-text {
  font-size: 24rpx;
  font-weight: 700;
  color: #ffffff;
}

.page-hint {
  padding: 16rpx 0;
  text-align: center;
}

.hint-text {
  font-size: 24rpx;
  color: #9aa5ad;
}
</style>
