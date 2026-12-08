<script setup lang="ts">
import { markAiRemoTouch } from '../composables/useAiRemoRetract'

// 页面拖动/滑动中 → meiliclub AI 悬浮球半缩（capture 捕获阶段——冒泡阶段会被 scroll-view/组件边界拦截）；松手弹出
</script>

<template>
  <!-- capture 捕获阶段监听：先于一切子节点（含 scroll-view 的手势拦截）触发，任何 catch 均不影响 -->
  <view
    @touchmove.capture="markAiRemoTouch(true)"
    @touchend.capture="markAiRemoTouch(false)"
    @touchcancel.capture="markAiRemoTouch(false)"
  >
    <slot />
    <!-- meiliclub AI：商城 AI 助手常驻吉祥物（每页自动覆盖；助手聊天页自身隐藏） -->
    <AssistantFab />
    <!-- 问小芬底部抽屉：悬浮球/服务台卡/客服页共用的对话入口（模块级单例开关） -->
    <AssistantSheet />
    <!-- <app-footer /> -->
    <!-- <view class="mx-auto mt-5 text-center text-sm opacity-25">
      © 2024 All rights reserved.
    </view> -->
  </view>
</template>
