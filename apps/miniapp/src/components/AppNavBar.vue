<script setup lang="ts">
import { onMounted, ref } from 'vue'

// title 保留签名兼容历史调用点，品牌头不再渲染标题（标题由各页内容承接）
withDefaults(defineProps<{ title?: string }>(), { title: '' })

const statusBarHeight = ref(0)
const canBack = ref(false)

onMounted(() => {
  const systemInfo = uni.getSystemInfoSync()
  statusBarHeight.value = systemInfo.statusBarHeight || 0
  // 页面栈仅 1 层（首页/tab 页/分享直达）时不显示返回按钮
  canBack.value = getCurrentPages().length > 1
})

function goBack() {
  uni.navigateBack()
}
</script>

<template>
  <view class="nav-bar sticky top-0 z-50 w-full" :style="{ paddingTop: `${statusBarHeight}px` }">
    <view class="nav-row">
      <view v-if="canBack" class="back-btn" @tap="goBack">
        <view class="back-arrow" />
      </view>
      <view class="brand-block">
        <text class="brand-wordmark">LUOLIH-FEN</text>
        <text class="brand-sub">美丽俱乐部 · 你的会员服务中心</text>
      </view>
      <!-- 右侧插槽：无内容时是宽 0 的空盒，不影响现有页面布局 -->
      <view class="nav-right"><slot name="right" /></view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.nav-bar {
  /* 与页面底色同族（#F6F5F8 的半透明）：暖米色会在冷灰页面顶部形成色块 */
  background: rgba(246, 245, 248, 0.95);
}

.nav-row {
  position: relative;
  display: flex;
  align-items: center;
  padding: 12rpx 32rpx;
}

.brand-block {
  display: flex;
  flex-direction: column;
  min-width: 0;
  /* 字标行右侧给微信胶囊让位（约 190rpx 不排内容，同首页让位规则） */
  padding-right: 190rpx;
}

/* 品牌字标/副标：与首页同源（uni.scss mixin），紧凑参数 */
.brand-wordmark {
  @include mc-brand-wordmark($size: 31rpx, $spacing: 6rpx);
}

.brand-sub {
  @include mc-brand-sub($size: 20rpx, $margin-top: 2rpx);
}

.nav-right {
  position: absolute;
  right: 32rpx;
  top: 50%;
  transform: translateY(-50%);
}

.back-btn {
  width: 64rpx;
  height: 64rpx;
  margin-left: -12rpx;
  margin-right: 8rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;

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
</style>
