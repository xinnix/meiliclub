<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { takeDockIntro } from '@/composables/useAssistantDock'
import { openAssistantSheet } from '@/composables/useAssistantSheet'

/**
 * 问小芬——全站固定底部问一问条（独立模块，挂载于 layouts/default.vue，每页常驻）。
 * 形态对齐 mono staffapp ai-dock：lime 四芒星 + 占位文案 + 黑 pill「问一问」。
 * 节奏（防挡底部内容）：会话首个展示页初始展开，无操作 4s 后自动收缩为右下小 pill
 * （✦ + 问小芬），之后进入各页直接小 pill；点小 pill 展开（重新计时，几秒无操作再收），
 * 展开态点整条拉起 AssistantSheet 底部对话抽屉并收回 dock（取代原悬浮球与服务台卡）。
 * 展开态「问小芬：」后滚动轮播护肤小问题（见 DOCK_QUESTIONS）。
 * 未登录 tap 先引导登录；商品详情页 tap 携带 slug 上下文；助手聊天页自身隐藏。
 * 有底部固定操作栏的页面按 BOTTOM_BAR_INSETS 表整体上移避让，不遮挡操作按钮。
 */
const visible = ref(true)
/** 展开态：初始 true 占位，onMounted 按会话首见裁定（非首见页保持收缩态） */
const expanded = ref(true)
/** 展开态无操作自动收回延时 */
const COLLAPSE_DELAY_MS = 4000
/** 是否 tabBar 页：tabBar 页 webview 止于 tabBar 上沿（清单与 pages.config.ts tabBar.list 对齐） */
const TABBAR_ROUTES = [
  'pages/index',
  'pages/service/hub',
  'pages/mall/index',
  'pages/article/index',
  'pages/profile/index',
]
const onTabBar = ref(true)

/**
 * 底部固定操作栏页的避让表（route → 底栏内容净高 rpx，不含 safe-area）。
 * 数值 = 对应页面底栏 padding-top + 按钮高 + padding-bottom，页面改底栏高度时同步维护：
 *   product/detail .bottom-bar / cart .checkout-bar(结算按钮~76) / order/confirm .bottom-bar /
 *   order/detail .btn-bar / order/result .btn-group / address/list .bottom-bar / referral .bottom-bar
 *   （均 20+88+20）；points/confirm·staff-points/confirm·coupon/redeem .footer-bar（20+92+20）；
 *   store/claim·store/bound .action-bar（20+92+20）；skin/report .btn-area（16+92+16）；
 *   profile/edit .footer（24+96+24）。
 * 消费公式见 dockStyle：bottom = env(safe-area-inset-bottom) + 净高 + 20rpx 间距，
 * 即 dock 两态（收缩 pill / 展开条）整体抬到操作栏上沿之上；无底栏页不在表内，保持原位。
 */
const BOTTOM_BAR_INSETS: Record<string, number> = {
  'pages/product/detail': 128,
  'pages/cart/index': 116,
  'pages/order/confirm/index': 128,
  'pages/order/detail': 128,
  'pages/order/result': 128,
  'pages/points/confirm': 132,
  'pages/staff-points/confirm': 132,
  'pages/coupon/redeem': 132,
  'pages/skin/report': 124,
  'pages/referral/index': 128,
  'pages/profile/edit': 144,
  'pages/address/list': 128,
  'pages/store/claim': 132,
  'pages/store/bound': 132,
}
/** 上移量（px）：底栏净高 + 20rpx 间距，经 upx2px 换算；0 = 无底栏不干预 */
const barLiftPx = ref(0)

let collapseTimer: ReturnType<typeof setTimeout> | null = null
function scheduleCollapse() {
  clearCollapseTimer()
  collapseTimer = setTimeout(() => {
    collapseTimer = null
    expanded.value = false
  }, COLLAPSE_DELAY_MS)
}
function clearCollapseTimer() {
  if (collapseTimer !== null) {
    clearTimeout(collapseTimer)
    collapseTimer = null
  }
}
onUnmounted(clearCollapseTimer)

/** 展开态滚动轮播的护肤小问题 */
const DOCK_QUESTIONS = [
  '今天该防晒了吗？',
  '换季敏感泛红怎么救？',
  '熬夜后怎么快速急救？',
  '面膜一周敷几次合适？',
  '刷酸后可以叠加A醇吗？',
  '晒后修复该怎么做？',
]
/** 轮播节奏与行高（行高经 upx2px 换算一次，track 位移用 px，规避 rpx 内联样式兼容问题） */
const ROLL_INTERVAL_MS = 3500
const ROLL_LINE_PX = uni.upx2px(36)
/** 尾部克隆首项：滑入克隆项后瞬时归零，实现无缝循环 */
const rollItems = [...DOCK_QUESTIONS, DOCK_QUESTIONS[0]]
const rollIndex = ref(0)
const rollSnap = ref(false)
let rollTimer: ReturnType<typeof setInterval> | null = null

const rollStyle = computed(() => ({
  transform: `translateY(-${rollIndex.value * ROLL_LINE_PX}px)`,
  transition: rollSnap.value ? 'none' : 'transform 0.4s ease',
}))

function startRoll() {
  stopRoll()
  rollTimer = setInterval(() => {
    rollIndex.value += 1
    if (rollIndex.value === rollItems.length - 1) {
      // 滑入克隆首项后（过渡 0.4s 收尾）瞬时归零再恢复过渡
      setTimeout(() => {
        rollSnap.value = true
        rollIndex.value = 0
        setTimeout(() => {
          rollSnap.value = false
        }, 60)
      }, 450)
    }
  }, ROLL_INTERVAL_MS)
}
function stopRoll() {
  if (rollTimer !== null) {
    clearInterval(rollTimer)
    rollTimer = null
  }
}
onUnmounted(stopRoll)

onMounted(() => {
  try {
    const pages = getCurrentPages()
    const top = pages[pages.length - 1] as any
    const route: string = top?.route ?? top?.__route__ ?? ''
    // AI 助手聊天页与登录页不展示（聊天页已有完整对话界面）
    visible.value = !route.includes('pages/assistant') && !route.includes('pages/login')
    onTabBar.value = TABBAR_ROUTES.includes(route)
    // 有底部固定操作栏的普通页：整体抬到操作栏之上，避免压住「立即购买」等按钮
    if (!onTabBar.value) {
      const insetRpx = BOTTOM_BAR_INSETS[route]
      if (insetRpx) barLiftPx.value = uni.upx2px(insetRpx + 20)
    }
  } catch {
    visible.value = true
  }
  // 仅会话首个真实展示 dock 的页面消费「初始展开」并启动自动收回；隐藏页不消费不计时
  if (visible.value) {
    expanded.value = takeDockIntro()
    if (expanded.value) scheduleCollapse()
  }
  // 轮播无条件启动：H5 上 layout 是常驻实例，落在隐藏页时也要保证后续页面有滚动
  startRoll()
})

/** 底栏页内联抬高（覆盖样式表 bottom）：px 数值经 upx2px 换算，规避 rpx 内联样式兼容问题 */
const dockStyle = computed(() =>
  barLiftPx.value
    ? { bottom: `calc(env(safe-area-inset-bottom) + ${barLiftPx.value}px)` }
    : undefined,
)

/** tap：收缩态先展开（并重新计时自动收回）；展开态拉起对话抽屉并收回 dock */
function onTap() {
  if (!expanded.value) {
    expanded.value = true
    scheduleCollapse()
    return
  }
  openSheet()
  clearCollapseTimer()
  expanded.value = false
}

/** 拉起底部对话抽屉；未登录先引导登录；商品上下文：从页面栈顶取当前页 options.slug */
function openSheet() {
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
  <!-- :key 随展开态切换强制重建节点，让挂载动画在每次展开/收缩时都重放 -->
  <view
    v-if="visible"
    :key="expanded ? 'expanded' : 'mini'"
    class="ai-dock"
    :class="{ 'ai-dock--page': !onTabBar, 'ai-dock--mini': !expanded }"
    :style="dockStyle"
    @tap="onTap"
  >
    <view class="ai-dock__spark">
      <text class="ai-dock__spark-glyph">✦</text>
    </view>
    <view v-if="expanded" class="ai-dock__prompt">
      <text class="ai-dock__prompt-prefix">问小芬：</text>
      <view class="ai-dock__roll">
        <view class="ai-dock__roll-track" :style="rollStyle">
          <text v-for="(q, i) in rollItems" :key="i" class="ai-dock__roll-item">{{ q }}</text>
        </view>
      </view>
    </view>
    <text v-else class="ai-dock__mini-label">问小芬</text>
    <view v-if="expanded" class="ai-dock__btn">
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
  /* 首次挂载与每次展开/收缩（:key 重建节点）都重放：展开=原位淡入 */
  animation: ai-dock-in 0.24s ease;
}

@keyframes ai-dock-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* 收缩态：右侧小 pill（✦ + 问小芬），不再横贯底部挡内容；从右缘滑入呼应「收到右侧」 */
.ai-dock--mini {
  left: auto;
  animation-name: ai-dock-mini-in;
}

@keyframes ai-dock-mini-in {
  from {
    opacity: 0;
    transform: translateX(24px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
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
/* 提问行：固定前缀 + 垂直滚动的问题轮播 */
.ai-dock__prompt {
  flex: 1;
  min-width: 0;
  margin-left: 20rpx;
  display: flex;
  align-items: center;
}
.ai-dock__prompt-prefix {
  flex-shrink: 0;
  font-size: 26rpx;
  color: #9b9ba3;
}
.ai-dock__roll {
  flex: 1;
  min-width: 0;
  height: 36rpx;
  overflow: hidden;
}
.ai-dock__roll-item {
  display: block;
  height: 36rpx;
  line-height: 36rpx;
  font-size: 26rpx;
  color: #9b9ba3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 收缩态短标：✦ 右侧的「问小芬」，保持 pill 可辨识 */
.ai-dock__mini-label {
  margin-left: 14rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #1c1c22;
  letter-spacing: 1rpx;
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
