<script setup lang="ts">
import { computed } from 'vue'
import { parseLightMarkdown } from '@/utils/ai-chat-helpers'

/** 轻量 Markdown 渲染（加粗 / 行内代码 / 标题 / 无序·有序列表 / 段落），与员工端 ai-markdown 同口径 */
const props = defineProps<{
  content: string
}>()

const blocks = computed(() => parseLightMarkdown(props.content))
</script>

<template>
  <view class="aimd">
    <view v-for="(block, bi) in blocks" :key="bi" class="aimd__block" :class="`is-${block.type}`">
      <text v-if="block.marker" class="aimd__marker">{{ block.marker }}</text>
      <view class="aimd__line">
        <text
          v-for="(sp, si) in block.spans"
          :key="si"
          user-select
          class="aimd__span"
          :class="`is-${sp.type}`"
          >{{ sp.text }}</text
        >
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.aimd {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}
.aimd__block {
  display: flex;
  align-items: flex-start;
  line-height: 1.62;
  font-size: 27rpx;
  color: $mc-ink;
}
.aimd__block.is-heading {
  margin-top: 4rpx;
  font-size: 29rpx;
  font-weight: 600;
  color: $mc-ink;
}
.aimd__block.is-ul,
.aimd__block.is-ol {
  gap: 10rpx;
  padding-left: 4rpx;
}
.aimd__marker {
  flex: none;
  color: $mc-purple;
  font-weight: 600;
  line-height: 1.62;
}
.aimd__line {
  flex: 1;
  min-width: 0;
  word-break: break-word;
  white-space: pre-wrap;
}
.aimd__span.is-bold {
  font-weight: 600;
  color: $mc-ink;
}
.aimd__span.is-code {
  display: inline;
  padding: 2rpx 10rpx;
  margin: 0 4rpx;
  border-radius: 8rpx;
  background: $mc-lilac;
  color: $mc-purple-deep;
  font-size: 24rpx;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
</style>
