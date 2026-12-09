<script setup lang="ts">
import { onMounted, ref } from 'vue'

withDefaults(defineProps<{ title?: string }>(), { title: '' })

const statusBarHeight = ref(0)
const canBack = ref(false)

onMounted(() => {
  const systemInfo = uni.getSystemInfoSync()
  statusBarHeight.value = systemInfo.statusBarHeight || 0
  // 页面栈仅 1 层（首页/tab 页/分享直达）时不显示返回按钮，仅展示 logo
  canBack.value = getCurrentPages().length > 1
})

function goBack() {
  uni.navigateBack()
}
</script>

<template>
  <view class="nav-bar sticky top-0 z-50 w-full" :style="{ paddingTop: `${statusBarHeight}px` }">
    <view class="flex items-center px-4 py-3">
      <view v-if="canBack" class="back-btn" @tap="goBack">
        <view class="back-arrow" />
      </view>
      <image class="logo-image" src="/static/logo.png" mode="aspectFit" />
      <template v-if="title">
        <view class="title-divider" />
        <text class="nav-title">{{ title }}</text>
      </template>
      <!-- 右侧插槽：无内容时是宽 0 的空盒，不影响现有页面布局 -->
      <view class="ml-auto"><slot name="right" /></view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.nav-bar {
  /* 与页面底色同族（#F6F5F8 的半透明）：暖米色会在冷灰页面顶部形成色块 */
  background: rgba(246, 245, 248, 0.95);
}

.back-btn {
  width: 64rpx;
  height: 64rpx;
  margin-left: -12rpx;
  margin-right: 8rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    opacity: 0.6;
  }
}

.back-arrow {
  width: 18rpx;
  height: 18rpx;
  border-left: 4rpx solid #2a2a2e;
  border-bottom: 4rpx solid #2a2a2e;
  transform: rotate(45deg);
}

.logo-image {
  width: 200rpx;
  height: 80rpx;
}

.title-divider {
  width: 2rpx;
  height: 36rpx;
  margin: 0 16rpx;
  background: rgba(42, 42, 46, 0.15);
}

.nav-title {
  font-size: 26rpx;
  color: #8a8a92;
  font-weight: 500;
}
</style>
