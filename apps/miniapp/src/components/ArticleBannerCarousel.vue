<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'

/**
 * 资讯头图轮播（展示类型 BANNER）：首页与资讯页共用，父级负责挑取/空态。
 */
interface Props {
  articles: ArticleListItem[]
}

defineProps<Props>()
const emit = defineEmits<{
  select: [article: ArticleListItem]
}>()
</script>

<template>
  <view class="news-section px-4 pt-3">
    <swiper
      class="news-swiper"
      indicator-dots
      indicator-color="rgba(255, 255, 255, 0.5)"
      indicator-active-color="#ffffff"
      autoplay
      :interval="4000"
      :duration="400"
      circular
    >
      <swiper-item v-for="article in articles" :key="article.id">
        <view class="news-slide" @tap="emit('select', article)">
          <image
            class="news-cover"
            :src="article.coverImage || '/static/logo-mark.png'"
            mode="aspectFill"
          />
          <view class="news-overlay">
            <view v-if="article.category" class="news-tag">
              <text class="news-tag-text">{{ article.category }}</text>
            </view>
            <text class="news-title">{{ article.title }}</text>
          </view>
        </view>
      </swiper-item>
    </swiper>
  </view>
</template>

<style lang="scss" scoped>
/* 资讯轮播（原今日为你卡位）：大图 + 底部渐变压字 */
.news-swiper {
  height: 320rpx;
  border-radius: 32rpx;
  overflow: hidden;
  background: #efe8f7;
}

.news-slide {
  position: relative;
  width: 100%;
  height: 100%;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.9;
  }
}

.news-cover {
  width: 100%;
  height: 100%;
  display: block;
  background: rgba(110, 71, 176, 0.08);
}

.news-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 56rpx 24rpx 22rpx;
  background: linear-gradient(180deg, rgba(42, 42, 46, 0) 0%, rgba(42, 42, 46, 0.62) 100%);
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.news-tag {
  align-self: flex-start;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 8rpx;
  padding: 2rpx 12rpx;
}

.news-tag-text {
  font-size: 20rpx;
  font-weight: 600;
  color: #6e47b0;
}

.news-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
</style>
