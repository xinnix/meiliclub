<script setup lang="ts">
import GlobalLoading from '@/components/GlobalLoading.vue'
import { useLoading } from '@/stores/loading'
import { captureShareRefFromLaunch, tryBindPending, warmMyCode } from '@/utils/referral'
import { ensureSilentLogin } from '@/utils/silent-login'
import { captureStaffSessionFromLaunch } from '@/utils/staff-session'

const { state: loadingState } = useLoading()

onLaunch(() => {
  void ensureSilentLogin()
})

/**
 * 员工会话承接（D5-B）：staffapp「去兑换」navigateToMiniProgram 跳入时，
 * extraData 带商城员工会话（staffToken/expireAt/name）——冷/热启动都在
 * onShow 落 storage（幂等覆盖），员工页从 storage 读，页面自身不感知 referrer。
 */
onShow(
  (options?: {
    path?: string
    query?: Record<string, unknown>
    scene?: number
    referrerInfo?: { extraData?: Record<string, unknown> }
  }) => {
    captureStaffSessionFromLaunch(options ?? {})
    // 全链路分享卡推荐码全局捕获（商品/商城/测肤冷热启动兜底，防冷启动竞态与已登录漏绑）
    captureShareRefFromLaunch(options)
    void ensureSilentLogin().then((ok) => {
      if (ok) {
        void tryBindPending()
        warmMyCode()
      }
    })
  },
)
</script>

<template>
  <!-- 全局 Loading 组件 -->
  <GlobalLoading :visible="loadingState.isVisible" :text="loadingState.text" />
</template>

<style lang="scss">
/* 引入字体图标 */
@import './static/iconfont/iconfont.css';

/* 引入 SVG 图标 */
@import './static/iconfont/iconfont-weapp/iconfont-weapp-icon.css';

/* 全局页面样式 - 禁止页面横向滚动 */
/* width 用 % 而非 100vw：100vw 在 H5 下含滚动条宽度，会导致页面多出 ~15px 横向拖动 */
page {
  background-color: $mc-bg;
  width: 100%;
  max-width: 100%;
  /* 全站单一系统栈（DESIGN.md 系统栈 Rule）：mp-weixin 以 page 为继承根，H5 端编译为 uni-page-body */
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

/* ---- 品牌 tokens（演示设计语言 SSOT：src/uni.scss；CSS 变量供页面按需引用） ---- */
page {
  --mc-bg: #f6f5f8;
  --mc-paper: #ffffff;
  --mc-surface-soft: #f2f0f6;
  --mc-ink: #2a2a2e;
  --mc-ink-2: #5c5c64;
  --mc-mute: #8a8a92;
  --mc-mute-light: #b6b2bc;
  --mc-purple: #6e47b0;
  --mc-purple-deep: #57368e;
  --mc-purple-light: #8b64c4;
  --mc-purple-mist: #a78ad0;
  --mc-lime: #b7c85a;
  --mc-lime-soft: #e8edc8;
  --mc-lime-deep: #6b7a2a;
  --mc-lime-ink: #4d5817;
  --mc-rule: #e6e6ec;
  --mc-lilac: #efe8f7;
  --mc-lilac-tint: #f7f3fc;
  --mc-lilac-line: #d2c2e8;
  --mc-cta: #1c1c22;
  --mc-success: #22a06b;
  --mc-warning: #fa8c16;
  --mc-danger: #e5484d;
  --mc-danger-soft: #fff5f5;
  --mc-danger-line: #fecaca;
}

/* 衬线标题工具类：品牌 wordmark / 区块标题 / 大数字（演示 Noto Serif SC 的系统回退栈） */
.serif-display {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
}

/* 品牌头撤 title 后的内容首行落位标题：全站统一衬线标题语言（同区块标题档），页面直接引用 */
.mc-page-title {
  display: block;
  padding: 8rpx 32rpx 0;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  line-height: 1.4;
  letter-spacing: 1rpx;
  color: $mc-ink;
}

/* 玻璃卡（演示 glass 规格）：白 92% + 紫描边 + 紫灰投影 + 模糊 */
.glass-card {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 40rpx;
  box-shadow: 0 16rpx 40rpx rgba(79, 61, 120, 0.07);
}

/* H5：横向溢出防护必须放在文档层（html/body）。
   overflow 若落在 page 层，page 会成为 sticky 的最近滚动容器，
   页面实际由 document 滚动 → 顶栏/导航条 sticky 全部失效（滚动即被带走）。 */
/* #ifdef H5 */
html,
body {
  width: 100%;
  max-width: 100%;
  overflow-x: hidden;
  /* 系统栈落到文档层：uni-toast/uni-modal 等浮层挂在 body 直下，须由 body 提供继承根 */
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}
/* #endif */

/* #ifndef H5 */
page {
  overflow-x: hidden;
  overflow-y: auto;
}
/* #endif */

/* 移除全局 view 的溢出限制，让各个组件自己控制 */
/* 这样首页的优惠券横向滚动就能正常工作 */

/* 字体图标基础样式 - 只设置字体大小,颜色由各组件控制 */
.iconfont {
  font-size: 28px;
}

/* SVG 图标样式 - 只能改变大小，不能改变颜色 */
.t-icon {
  width: 28px !important;
  height: 28px !important;
  background-size: contain !important;
}
</style>
