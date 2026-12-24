<script setup lang="ts">
import { computed } from 'vue'

/**
 * 首页资讯弹窗：后台把某篇资讯设为「首页弹窗」后，顾客每次进首页弹出一次。
 * - 优先级：领券弹窗（CouponClaimModal）在前，父级在待领队列非空时不挂载本组件
 * - 频控：不记忆关闭，每次进首页（onShow 重新拉资讯）都会再弹
 * - 遮罩/右上 ✕/底部关闭均关闭；「查看详情」发 goToDetail 由父级关闭并跳转
 */
interface Props {
  article: {
    id: string
    title: string
    summary?: string
    coverImage?: string
    category?: string
    publishedAt?: string
  }
}

const props = defineProps<Props>()
const emit = defineEmits<{
  close: []
  goToDetail: [id: string]
}>()

const hasCover = computed(() => !!props.article.coverImage)

function handleClose() {
  emit('close')
}

function handleViewDetail() {
  emit('goToDetail', props.article.id)
}
</script>

<template>
  <view class="news-mask" @tap="handleClose">
    <view class="news-wrapper" @tap.stop>
      <view class="news-container">
        <!-- 封面图（有则 aspectFill 展示）；无封面用品牌渐变兜底 -->
        <view class="news-visual">
          <image v-if="hasCover" class="news-cover" :src="article.coverImage" mode="aspectFill" />
          <view v-else class="news-visual-fallback">
            <text class="news-visual-wordmark">美丽俱乐部 · 资讯</text>
          </view>
          <view class="news-close" @tap="handleClose">
            <text class="news-close-icon">✕</text>
          </view>
        </view>

        <view class="news-body">
          <view v-if="article.category" class="news-category">
            <text class="news-category-text">{{ article.category }}</text>
          </view>
          <text class="news-title">{{ article.title }}</text>
          <text v-if="article.summary" class="news-summary">{{ article.summary }}</text>

          <view class="news-actions">
            <view class="news-btn-primary" @tap="handleViewDetail">
              <text class="news-btn-primary-text">查看详情</text>
            </view>
            <view class="news-btn-secondary" @tap="handleClose">
              <text class="news-btn-secondary-text">关闭</text>
            </view>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
/* 遮罩：沿用 CouponClaimModal 范式，并让出刘海/底部安全区 */
.news-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
  box-sizing: border-box;
}

.news-wrapper {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 0 32rpx;
  box-sizing: border-box;
}

.news-container {
  width: 600rpx;
  max-width: 88vw;
  max-height: 100%;
  background: rgba(255, 255, 255, 0.98);
  border-radius: 24rpx;
  overflow: hidden;
  position: relative;
  box-shadow: 0 8rpx 32rpx rgba(0, 0, 0, 0.15);
  animation: news-fade-in 0.25s ease;
}

@keyframes news-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* 封面主视觉：340rpx 横图或品牌 lilac 渐变兜底 */
.news-visual {
  position: relative;
  width: 100%;
  height: 340rpx;
  background: #efe8f7;
}

.news-cover {
  width: 100%;
  height: 100%;
  display: block;
  background: rgba(110, 71, 176, 0.08);
}

.news-visual-fallback {
  width: 100%;
  height: 100%;
  background: linear-gradient(180deg, #f7f4f8, #efebf3);
  display: flex;
  align-items: center;
  justify-content: center;
}

.news-visual-wordmark {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 40rpx;
  font-weight: 700;
  letter-spacing: 6rpx;
  color: #6e47b0;
}

.news-close {
  position: absolute;
  top: 16rpx;
  right: 16rpx;
  width: 48rpx;
  height: 48rpx;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 2;
}

.news-close-icon {
  color: #ffffff;
  font-size: 26rpx;
}

/* 信息体 */
.news-body {
  padding: 28rpx 32rpx 32rpx;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.news-category {
  background: #efe8f7;
  border-radius: 8rpx;
  padding: 4rpx 14rpx;
  margin-bottom: 14rpx;
}

.news-category-text {
  font-size: 20rpx;
  font-weight: 600;
  color: #6e47b0;
}

.news-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.news-summary {
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.6;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}

/* 按钮区：主按钮紫渐变（同 CouponClaimModal），关闭弱化 */
.news-actions {
  margin-top: 28rpx;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.news-btn-primary {
  width: 100%;
  height: 80rpx;
  border-radius: 16rpx;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.news-btn-primary-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #ffffff;
}

.news-btn-secondary {
  padding: 8rpx 0;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.news-btn-secondary-text {
  font-size: 24rpx;
  color: #8a8a92;
}
</style>
