<script setup lang="ts">
/**
 * AI 生成内容显著标识（合规组件）：品牌紫徽章「AI生成」+ 清晰正文（≥24rpx、高对比）。
 * 放置于 AI 内容区顶部或紧邻结果处；宽度自适应，长句自动折行。
 */
import { AI_CONTENT_BADGE } from '@/config/ai-disclaimer'

defineProps<{
  /** 标识文案（取自 @/config/ai-disclaimer，含「人工智能（AI）生成」「仅供参考」） */
  text: string
}>()
</script>

<template>
  <view class="ai-content-notice">
    <text class="ai-content-notice-badge">{{ AI_CONTENT_BADGE }}</text>
    <text class="ai-content-notice-text">{{ text }}</text>
  </view>
</template>

<style scoped>
.ai-content-notice {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  padding: 14rpx 18rpx;
  background: #f3ecfa;
  border: 1rpx solid rgba(110, 71, 176, 0.32);
  border-radius: 16rpx;
  box-sizing: border-box;
}

.ai-content-notice-badge {
  flex-shrink: 0;
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  background: #6e47b0;
  color: #ffffff;
  font-size: 24rpx;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}

.ai-content-notice-text {
  flex: 1;
  min-width: 0;
  color: #57368e;
  font-size: 24rpx;
  font-weight: 500;
  line-height: 1.5;
  word-break: break-word;
}
</style>
