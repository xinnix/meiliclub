<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { openAssistantSheet } from '@/composables/useAssistantSheet'
import { aiRemoRetracted } from '../composables/useAiRemoRetract'

/**
 * 小芬——商城 AI 助手悬浮球（挂载于 layouts/default.vue，全页面自动覆盖）。
 * 形态：品牌紫渐变圆（浅紫 #8b64c4 → 紫 #6e47b0）+ 紫晕（DESIGN.md fab-assistant）；
 * 空闲半透明、拖动/滚动中半缩进屏幕右缘（useAiRemoRetract 双驱动）、松手/停止后弹出。
 * 商品上下文：tap 时从页面栈顶取当前页 options.slug（商品详情页自动携带）；聊天页与首页不展示
 * （首页的 AI 入口由 AiServiceDeskCard 服务台卡承载）。
 */
const visible = ref(true)

onMounted(() => {
  // 未登录不展示 AI 入口；悬浮球是每页 layout 实例，导航即重新判断
  if (!uni.getStorageSync('token')) {
    visible.value = false
    return
  }
  try {
    const pages = getCurrentPages()
    const top = pages[pages.length - 1] as any
    const route: string = top?.route ?? top?.__route__ ?? ''
    // 助手聊天页与登录页（未完成登录）不展示；首页由 AI 服务台卡承载 AI 入口，不展示悬浮球
    visible.value =
      !route.includes('pages/assistant') &&
      !route.includes('pages/login') &&
      route !== 'pages/index'
  } catch {
    visible.value = true
  }
})

/** tap 拉起底部对话抽屉（不再跳独立页）；商品上下文：从页面栈顶取当前页 options.slug */
function open() {
  let slug: string | undefined
  try {
    const pages = getCurrentPages()
    const top = pages[pages.length - 1] as any
    const route: string = top?.route ?? top?.__route__ ?? ''
    if (route.includes('pages/assistant')) return
    const opts = top?.$page?.options ?? top?.options ?? {}
    if (route.includes('pages/product/detail')) slug = opts.slug
  } catch {
    // 取不到页面栈则无上下文进入
  }
  openAssistantSheet({ slug })
}
</script>

<template>
  <view v-if="visible" class="ai-remo" :class="{ retracted: aiRemoRetracted }" @tap="open">
    <view class="remo-ball">
      <view class="remo-orbit" />
      <view class="remo-dot" />
    </view>
    <text class="remo-name">小芬</text>
  </view>
</template>

<style scoped>
/* 主题玫红渐变圆 + 白描边（融入暖色页面）；空闲半透明 */
.ai-remo {
  position: fixed;
  right: 20rpx;
  bottom: calc(env(safe-area-inset-bottom) + 140rpx);
  z-index: 999;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6rpx;
  opacity: 0.85; /* 空闲半透明：常驻但不抢视觉 */
  transition:
    transform 0.25s ease,
    opacity 0.25s ease;
}
.ai-remo:active {
  opacity: 1;
}
.ai-remo.retracted {
  transform: translateX(46%);
  opacity: 0.55;
}
.remo-ball {
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  background: linear-gradient(135deg, #8b64c4, #6e47b0);
  box-shadow: 0 6rpx 20rpx rgba(142, 69, 83, 0.3);
  position: relative;
}
.remo-orbit {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 40rpx;
  height: 40rpx;
  margin: -20rpx 0 0 -20rpx;
  border: 7rpx solid #fff;
  border-radius: 50%;
}
/* 白点收进环内孔（内孔半径 13rpx，点心偏右上 5rpx 全在圈内） */
.remo-dot {
  position: absolute;
  left: 46rpx;
  top: 36rpx;
  width: 13rpx;
  height: 13rpx;
  background: #fff;
  border-radius: 50%;
}
.remo-name {
  font-size: 22rpx;
  line-height: 1.5;
  color: #6e47b0;
  font-weight: 600;
  padding: 4rpx 16rpx;
  background: rgba(255, 255, 255, 0.95);
  border-radius: 999rpx;
  box-shadow: 0 2rpx 8rpx rgba(42, 42, 46, 0.1);
}
</style>
