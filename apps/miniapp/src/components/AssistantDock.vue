<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { openAssistantSheet } from '@/composables/useAssistantSheet'

/**
 * 问小芬——全站固定底部问一问条（独立模块，挂载于 layouts/default.vue，每页常驻）。
 * 形态对齐 mono staffapp ai-dock：lime 四芒星 + 占位文案 + 黑 pill「问一问」，
 * 点整条拉起 AssistantSheet 底部对话抽屉（取代原悬浮球与首页中部服务台卡）。
 * 未登录 tap 先引导登录；商品详情页 tap 携带 slug 上下文；助手聊天页自身隐藏。
 */
const visible = ref(true)
/** 是否 tabBar 页：tabBar 页 webview 止于 tabBar 上沿（清单与 pages.config.ts tabBar.list 对齐） */
const TABBAR_ROUTES = [
  'pages/index',
  'pages/mall/index',
  'pages/skin/index',
  'pages/order/list',
  'pages/profile/index',
]
const onTabBar = ref(true)

onMounted(() => {
  try {
    const pages = getCurrentPages()
    const top = pages[pages.length - 1] as any
    const route: string = top?.route ?? top?.__route__ ?? ''
    // AI 助手聊天页与登录页不展示（聊天页已有完整对话界面）
    visible.value = !route.includes('pages/assistant') && !route.includes('pages/login')
    onTabBar.value = TABBAR_ROUTES.includes(route)
  } catch {
    visible.value = true
  }
})

/** tap 拉起底部对话抽屉；未登录先引导登录；商品上下文：从页面栈顶取当前页 options.slug */
function open() {
  if (!uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  let slug: string | undefined
  try {
    const pages = getCurrentPages()
    const top = pages[pages.length - 1] as any
    const route: string = top?.route ?? top?.__route__ ?? ''
    const opts = top?.$page?.options ?? top?.options ?? {}
    if (route.includes('pages/product/detail')) slug = opts.slug
  } catch {
    // 取不到页面栈则无上下文进入
  }
  openAssistantSheet({ slug })
}
</script>

<template>
  <view v-if="visible" class="ai-dock" :class="{ 'ai-dock--page': !onTabBar }" @tap="open">
    <view class="ai-dock__spark">
      <text class="ai-dock__spark-glyph">✦</text>
    </view>
    <text class="ai-dock__prompt">问小芬：今天该做什么？</text>
    <view class="ai-dock__btn">
      <text class="ai-dock__btn-text">问一问</text>
    </view>
  </view>
</template>

<style scoped>
/* 固定底部：tabBar 页贴 tabBar 上沿悬停，普通页让过底部安全区（mono ai-dock 同口径） */
.ai-dock {
  position: fixed;
  left: 32rpx;
  right: 32rpx;
  bottom: 20rpx;
  z-index: 390;
  display: flex;
  align-items: center;
  padding: 16rpx 16rpx 16rpx 20rpx;
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 999rpx;
  box-shadow: 0 6rpx 20rpx rgba(79, 61, 120, 0.06);
  box-sizing: border-box;
  transition: opacity 0.2s ease;
}

/* #ifdef H5 */
/* H5 的 tabBar 是页内 50px 固定条（fixed 相对整视口），让过 uni 注入的 --window-bottom（tabBar 高 + 安全区） */
.ai-dock {
  bottom: calc(var(--window-bottom, 50px) + 20rpx);
}
/* #endif */
.ai-dock:active {
  opacity: 0.85;
}
/* 普通（非 tabBar）页：页面延伸至屏幕底，需让过安全区 */
.ai-dock--page {
  bottom: calc(env(safe-area-inset-bottom) + 20rpx);
}
/* 四芒星：lime 圆底 + 橄榄色星（小芬视觉锤，与抽屉头部头像同族） */
.ai-dock__spark {
  width: 60rpx;
  height: 60rpx;
  border-radius: 50%;
  background: #eef2d3;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ai-dock__spark-glyph {
  font-size: 30rpx;
  color: #55611c;
  line-height: 1;
}
.ai-dock__prompt {
  flex: 1;
  min-width: 0;
  margin-left: 20rpx;
  font-size: 26rpx;
  color: #9b9ba3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 问一问：黑 pill CTA */
.ai-dock__btn {
  flex-shrink: 0;
  margin-left: 16rpx;
  padding: 16rpx 30rpx;
  background: #1c1c22;
  border-radius: 999rpx;
  transition: transform 0.2s ease;
}
.ai-dock:active .ai-dock__btn {
  transform: scale(0.97);
}
.ai-dock__btn-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 1rpx;
}
</style>
