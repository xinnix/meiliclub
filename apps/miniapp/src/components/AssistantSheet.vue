<script setup lang="ts">
import AiChatPanel from '@/components/ai/AiChatPanel.vue'

/**
 * 问小芬底部抽屉兼容外壳（挂载于 layouts/default.vue，全页面自动覆盖）：
 * 对外 API 仍是 useAssistantSheet 的 openAssistantSheet({ q, slug }) / closeAssistantSheet()；
 * 实际对话 UI 已统一为 AiChatPanel（半屏 ⇄ 全屏 / 历史会话抽屉 / 问小芬悬浮球共用同一面板）。
 * 面板开合时同步显隐 tabBar 由 useAssistantSheet 统一处理（flush: 'sync'）。
 */
</script>

<template>
  <AiChatPanel />
</template>
