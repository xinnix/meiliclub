<script setup lang="ts">
import { onLoad, onUnload } from '@dcloudio/uni-app'
import AiChatPanel from '@/components/ai/AiChatPanel.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

// 独立全屏深聊页：薄封装复用 AiChatPanel（standalone 模式），保留转人工 / 重置对话能力
const chat = useAssistantChat()

onLoad(async (options: any) => {
  await chat.init({
    slug: options?.slug ? String(options.slug) : undefined,
    q: options?.q ? String(options.q) : undefined,
  })
})

onUnload(() => {
  if (chat.sending.value) chat.stopGeneration()
})
</script>

<template>
  <view class="page-root">
    <AiChatPanel standalone />
  </view>
</template>

<style scoped>
.page-root {
  width: 100%;
  height: 100vh;
  background: #f6f5f8;
}
</style>
