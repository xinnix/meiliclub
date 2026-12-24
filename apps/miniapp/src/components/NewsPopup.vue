<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'
import { computed } from 'vue'

/**
 * 资讯弹窗（展示类型 POPUP）：父级控制挂载与频控（关闭记当天），本组件纯展示。
 * 遮罩/✕ 关闭；主按钮「查看详情」跳详情并同步关闭。
 */
interface Props {
  article: ArticleListItem
}

const props = defineProps<Props>()
const emit = defineEmits<{
  close: []
  goToDetail: [id: string]
}>()

function handleClose() {
  emit('close')
}

function handleViewDetail() {
  emit('goToDetail', props.article.id)
}

// 正文摘要（列表接口不返回 content，优先展示 summary）
const contentSummary = computed(() => {
  const summary = props.article.summary?.trim()
  if (!summary) return ''
  return summary.length > 100 ? `${summary.substring(0, 100)}...` : summary
})
</script>

<template>
  <!-- 自定义弹窗遮罩层 -->
  <view class="popup-mask" @click="handleClose">
    <view class="popup-wrapper" @click.stop>
      <view class="popup-container">
        <!-- Banner 图片 -->
        <view v-if="article.coverImage" class="popup-banner">
          <image :src="article.coverImage" mode="aspectFill" class="banner-image" />
        </view>

        <!-- 标题 -->
        <view class="popup-title">
          <text class="title-text">
            {{ article.title }}
          </text>
        </view>

        <!-- 内容摘要 -->
        <view v-if="contentSummary" class="popup-content">
          <text class="content-text">
            {{ contentSummary }}
          </text>
        </view>

        <!-- 操作按钮 -->
        <view class="popup-actions">
          <button class="action-button primary" @click="handleViewDetail">查看详情</button>
        </view>

        <!-- 关闭按钮 -->
        <view class="close-button" @click="handleClose">
          <text class="close-icon"> ✕ </text>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
/* 遮罩层 - 全屏覆盖，深色半透明 */
.popup-mask {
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
}

/* 弹窗容器 - 水平垂直居中 */
.popup-wrapper {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 0 32rpx;
}

/* 弹窗主体 */
.popup-container {
  width: 600rpx;
  max-width: 85vw;
  background: rgba(255, 255, 255, 0.98);
  border-radius: 24rpx;
  overflow: hidden;
  position: relative;
  box-shadow: 0 8rpx 32rpx rgba(0, 0, 0, 0.15);
}

.popup-banner {
  width: 100%;
  height: 300rpx;
}

.banner-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.popup-title {
  padding: 24rpx 32rpx 16rpx;
}

.title-text {
  font-size: 32rpx;
  font-weight: bold;
  color: #2a2a2e;
  line-height: 1.4;
}

.popup-content {
  padding: 0 32rpx 24rpx;
}

.content-text {
  font-size: 24rpx;
  color: rgba(138, 138, 146, 0.8);
  line-height: 1.6;
}

.popup-actions {
  display: flex;
  gap: 16rpx;
  padding: 0 32rpx 32rpx;
}

.action-button {
  width: 100%;
  height: 80rpx;
  border-radius: 16rpx;
  font-size: 28rpx;
  font-weight: bold;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: #1c1c22;
  color: #ffffff;
}

.close-button {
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
  z-index: 10;
}

.close-icon {
  color: #ffffff;
  font-size: 28rpx;
  font-weight: bold;
}
</style>
