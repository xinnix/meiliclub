<script setup lang="ts">
import { watch } from 'vue'
import AiChatPanel from '@/components/ai/AiChatPanel.vue'
import { useAssistantChat } from '@/composables/useAssistantChat'

/**
 * 问小芬底部抽屉兼容外壳（挂载于 layouts/default.vue，全页面自动覆盖）：
 * 对外 API 仍是 useAssistantSheet 的 openAssistantSheet({ q, slug }) / closeAssistantSheet()；
 * 实际对话 UI 已统一为 AiChatPanel（半屏 ⇄ 全屏 / 历史会话抽屉 / 问小芬悬浮球共用同一面板）。
 * 面板打开时隐藏 tabBar，避免半屏遮罩下露出底部导航。
 */
const { visible } = useAssistantChat()

watch(visible, (open) => {
  if (open) uni.hideTabBar({ fail: () => {} })
  else uni.showTabBar({ fail: () => {} })
})
</script>

<template>
  <AiChatPanel />
</template>
