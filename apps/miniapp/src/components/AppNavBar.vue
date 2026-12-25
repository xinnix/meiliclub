<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

// title 保留签名兼容历史调用点，品牌头不再渲染标题（标题由各页内容承接）
withDefaults(defineProps<{ title?: string }>(), { title: '' })

/** 自定义导航右侧避让胶囊的安全间距（px）：跳过/右侧插槽停在胶囊左边界左侧 */
const CAPSULE_GAP_PX = 12
/** 非微信端（H5 等）无胶囊：按微信常见胶囊尺寸预留同样安全区（iOS 87×32、右距 7），保证各端布局一致 */
const CAPSULE_FALLBACK = { width: 87, height: 32, rightInset: 7, topGap: 4 }

interface CapsuleRect {
  left: number
  right: number
  width: number
  height: number
  top: number
  bottom: number
}

const statusBarHeight = ref(0)
/** 胶囊左边界（含安全间距）到视口右缘的 px 值：nav-row 右侧内边距与右插槽 right 共用 */
const capsuleReservePx = ref(0)
/** 导航行最小高度：与胶囊垂直居中对齐（上下各留 topGap，胶囊自身高） */
const navRowMinHeightPx = ref(0)
const canBack = ref(false)

function resolveCapsuleRect(windowWidth: number, statusBar: number): CapsuleRect {
  // 微信小程序：动态取胶囊真实位置（各机型状态栏/刘海高度不同）
  try {
    const rect = (uni as any).getMenuButtonBoundingClientRect?.() as CapsuleRect | undefined
    if (rect && rect.width > 0 && rect.left > 0 && rect.height > 0) return rect
  } catch {
    // 非微信端无此 API，走下方兜底
  }
  const left = Math.max(windowWidth - CAPSULE_FALLBACK.rightInset - CAPSULE_FALLBACK.width, 0)
  const top = statusBar + CAPSULE_FALLBACK.topGap
  return {
    left,
    right: windowWidth - CAPSULE_FALLBACK.rightInset,
    width: CAPSULE_FALLBACK.width,
    height: CAPSULE_FALLBACK.height,
    top,
    bottom: top + CAPSULE_FALLBACK.height,
  }
}

onMounted(() => {
  const systemInfo = uni.getSystemInfoSync()
  const statusBar = systemInfo.statusBarHeight || 0
  const windowWidth = systemInfo.windowWidth || 375
  statusBarHeight.value = statusBar
  const rect = resolveCapsuleRect(windowWidth, statusBar)
  // 右插槽右缘 = 胶囊左边界 - 安全间距；换算成距视口右缘的偏移
  capsuleReservePx.value = Math.max(windowWidth - rect.left + CAPSULE_GAP_PX, 0)
  // 胶囊相对状态栏的上下留白对称，导航行与之同高使右插槽与胶囊垂直居中
  const topGap = Math.max(rect.top - statusBar, 0)
  navRowMinHeightPx.value = topGap * 2 + rect.height
  // 页面栈仅 1 层（首页/tab 页/分享直达）时不显示返回按钮
  canBack.value = getCurrentPages().length > 1
})

const navRowStyle = computed(() => {
  const style: Record<string, string> = {}
  if (capsuleReservePx.value > 0) {
    style.paddingRight = `${capsuleReservePx.value}px`
    style.minHeight = `${navRowMinHeightPx.value}px`
  }
  return style
})

const navRightStyle = computed(() =>
  capsuleReservePx.value > 0 ? { right: `${capsuleReservePx.value}px` } : {},
)

function goBack() {
  uni.navigateBack()
}
</script>

<template>
  <view class="nav-bar sticky top-0 z-50 w-full" :style="{ paddingTop: `${statusBarHeight}px` }">
    <view class="nav-row" :style="navRowStyle">
      <view v-if="canBack" class="back-btn" @tap="goBack">
        <view class="back-arrow" />
      </view>
      <view class="brand-block">
        <text class="brand-wordmark">LUOLIH-FEN</text>
        <text class="brand-sub">美丽俱乐部 · 你的会员服务中心</text>
      </view>
      <!-- 右侧插槽：无内容时是宽 0 的空盒，不影响现有页面布局；右缘动态让开胶囊 -->
      <view class="nav-right" :style="navRightStyle"><slot name="right" /></view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.nav-bar {
  /* 与页面底色同族（#F6F5F8 的半透明）：暖米色会在冷灰页面顶部形成色块 */
  background: rgba(246, 245, 248, 0.95);
}

.nav-row {
  position: relative;
  display: flex;
  align-items: center;
  padding: 12rpx 32rpx;
  box-sizing: border-box;
}

.brand-block {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* 品牌字标/副标：与首页同源（uni.scss mixin），紧凑参数 */
.brand-wordmark {
  @include mc-brand-wordmark($size: 31rpx, $spacing: 6rpx);
}

.brand-sub {
  @include mc-brand-sub($size: 20rpx, $margin-top: 2rpx);
}

.nav-right {
  position: absolute;
  right: 32rpx;
  top: 50%;
  transform: translateY(-50%);
}

.back-btn {
  width: 64rpx;
  height: 64rpx;
  margin-left: -12rpx;
  margin-right: 8rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;

  &:active {
    opacity: 0.6;
  }
}

.back-arrow {
  width: 18rpx;
  height: 18rpx;
  border-left: 4rpx solid #2a2a2e;
  border-bottom: 4rpx solid #2a2a2e;
  transform: rotate(45deg);
}
</style>
