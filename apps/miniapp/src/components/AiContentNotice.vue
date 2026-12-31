<script setup lang="ts">
/**
 * AI 生成内容显著标识（合规组件）：轻量脚注式一行，弱化徽章 + 小号灰字，不抢内容视觉。
 * 放置于 AI 内容区顶部或紧邻结果处；宽度自适应，长句自动折行。
 */
import { AI_CONTENT_BADGE } from '@/config/ai-disclaimer'

defineProps<{
  /** 标识文案（取自 @/config/ai-disclaimer，含「AI生成」「仅供参考」） */
  text: string
}>()
</script>

<template>
  <view class="ai-content-notice">
    <text class="ai-content-notice-badge">{{ AI_CONTENT_BADGE }}</text>
    <text class="ai-content-notice-text">{{ text }}</text>
  </view>
</template>

<style lang="scss" scoped>
.ai-content-notice {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 4rpx 0;
  box-sizing: border-box;
}

.ai-content-notice-badge {
  flex-shrink: 0;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: $mc-lilac;
  color: $mc-purple-light;
  font-size: 22rpx;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
}

.ai-content-notice-text {
  flex: 1;
  min-width: 0;
  color: $mc-ink-2;
  font-size: 24rpx;
  font-weight: 400;
  line-height: 1.5;
  word-break: break-word;
}
</style>
