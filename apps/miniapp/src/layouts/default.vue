<script setup lang="ts">
import AiFloatingAssistant from '@/components/ai/AiFloatingAssistant.vue'
import AssistantSheet from '@/components/AssistantSheet.vue'

// 问小芬为独立常驻模块：可拖拽悬浮球（AiFloatingAssistant）+ 半屏/全屏对话面板（AssistantSheet → AiChatPanel）
// 挂载于 layout，全页面自动覆盖；模块级单例开关见 useAssistantSheet / useAssistantChat。
</script>

<template>
  <view>
    <slot />
    <!-- 问小芬悬浮球：拖拽吸边/闲置收边/单击半屏面板/长按语音浮层（独立对话页与登录页自动隐藏） -->
    <AiFloatingAssistant />
    <!-- 问小芬对话面板：悬浮球/客服页共用的半屏面板（模块级单例开关） -->
    <AssistantSheet />
    <!-- <app-footer /> -->
    <!-- <view class="mx-auto mt-5 text-center text-sm opacity-25">
      © 2024 All rights reserved.
    </view> -->
  </view>
</template>
