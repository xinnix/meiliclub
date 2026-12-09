<script setup lang="ts">
// 问小芬为独立常驻模块：底部问一问条（AssistantDock）+ 对话抽屉（AssistantSheet）
// 挂载于 layout，全页面自动覆盖；模块级单例开关见 useAssistantSheet。
</script>

<template>
  <view>
    <slot />
    <!-- 问小芬：全站固定问一问条（每页常驻；助手聊天页自身隐藏） -->
    <AssistantDock />
    <!-- 问小芬底部抽屉：dock/客服页共用的对话入口（模块级单例开关） -->
    <AssistantSheet />
    <!-- <app-footer /> -->
    <!-- <view class="mx-auto mt-5 text-center text-sm opacity-25">
      © 2024 All rights reserved.
    </view> -->
  </view>
</template>
