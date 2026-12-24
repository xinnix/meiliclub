<script setup lang="ts">
import type { AdvisorDelivery, AdvisorView, SkinMetrics, SkinMetricView } from '@meiliclub/shared'
import type { SkinReportView } from '@/api/skin'
// onLoad 拿参数（definePage 场景下用 uni-app 的 onLoad 钩子）
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import { toSkinMetricViews } from '@meiliclub/shared'
/**
 * 测肤 · 第 3 步 报告（A-P2）。
 * 结论标签 + 一句话评估 + 六维雷达（canvas）+ 指标列表
 * + 规则式推荐（到店项目 / 居家搭配）。
 * 主 CTA「领取到店体验券」进领券选店（pages/store/claim，A-P3 渠道绑定）。
 * 尾部「专属美容师 1 对 1 解读报告」CTA 复用 AdvisorCell（触点归一 B2）：
 * 顾问未分配 / 投递为空 / 接口失败时整块隐藏（无则隐藏）。
 * 分享卡（S1）带肤质钩子——只带肤质名，严禁携带指标数值/明细（报告详情仅本人可见）。
 */
import { computed, nextTick, ref } from 'vue'
import { advisorApi } from '@/api/advisor'
import { skinApi } from '@/api/skin'
import AdvisorCell from '@/components/AdvisorCell.vue'
import AiContentNotice from '@/components/AiContentNotice.vue'
import AppNavBar from '@/components/AppNavBar.vue'
import {
  AI_CONTENT_BADGE,
  AI_SKIN_RECOMMEND_DISCLAIMER,
  AI_SKIN_REPORT_DISCLAIMER,
} from '@/config/ai-disclaimer'

import { withCanvas2d } from '@/utils/canvas-draw'
import { buildSharePath } from '@/utils/referral'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
    // 「联系我」插件组件注册（顾问解读 CTA 双模投递；uni-app 中属 style 层级）
    usingComponents: {
      'contact-plugin-cell': 'plugin://contactPlugin/cell',
    },
  },
})

const report = ref<SkinReportView | null>(null)
const loadError = ref('')
/** 当前报告 id（分享卡 path 回跳用；未加载完成时分享落入口页） */
const currentId = ref('')

/* 专属美容师解读 CTA（触点归一 B2）：source=REDEEM 与扫码漏斗同归因 */
const advisorView = ref<AdvisorView | null>(null)
const advisor = computed(() => advisorView.value?.advisor ?? null)
/** 无则隐藏：无分配 / delivery 为空 / 两种投递形态皆缺 → null，整块不渲染 */
const advisorDelivery = computed<AdvisorDelivery | null>(() => {
  const d = advisorView.value?.delivery ?? null
  return d && (d.configId || d.qrUrl) ? d : null
})

async function loadAdvisor() {
  try {
    const res = await advisorApi.get('REDEEM')
    advisorView.value = res.data ?? null
  } catch {
    // 接口失败静默：CTA 整块不渲染，不打扰报告阅读
    advisorView.value = null
  }
}

const metricViews = ref<SkinMetricView[]>([])
const serviceItems = computed(
  () => report.value?.recommend?.items.filter((i) => i.kind === 'service') ?? [],
)
const goodsItems = computed(
  () => report.value?.recommend?.items.filter((i) => i.kind === 'goods') ?? [],
)

function formatTime(iso: string) {
  const d = new Date(iso)
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`
}

async function load(id: string) {
  try {
    const res = await skinApi.getReport(id)
    report.value = res.data
    metricViews.value = toSkinMetricViews(res.data.metrics as SkinMetrics)
    await nextTick()
    setTimeout(drawRadar, 100) // 等 canvas 节点挂载
  } catch {
    loadError.value = '报告不存在或已删除'
  }
}
onLoad((query) => {
  if (query?.id) {
    currentId.value = String(query.id)
    load(currentId.value)
  } else {
    loadError.value = '缺少报告参数'
  }
  // 顾问 CTA 与报告并行加载（不阻塞报告渲染；失败/未分配时整块隐藏）
  loadAdvisor()
  // #ifdef MP-WEIXIN
  uni.showShareMenu({
    withShareTicket: false,
    menus: ['shareAppMessage', 'shareTimeline'],
  })
  // #endif
})

// 分享给好友：肤质钩子卡（?ref 经 App.onShow 全局捕获；落地报告页非 tab，onLoad 冷启动可进）
onShareAppMessage(async () => {
  const skinType = report.value?.skinType
  const title = skinType ? `我测出了${skinType}，你也来测测` : '测测你的肌肤状态'
  const base = currentId.value ? `/pages/skin/report?id=${currentId.value}` : '/pages/skin/index'
  const path = await buildSharePath(base)
  return { title, path }
})

/* 六维雷达（演示 radar-card；canvas 2d 节点绘制，坐标系为 CSS 像素，两端通用） */
function drawRadar() {
  const views = metricViews.value
  if (!views.length) return
  withCanvas2d('#radarCanvas', (ctx, w, h) => {
    const cx = w / 2
    const cy = h / 2
    const R = w * 0.31
    const n = views.length
    const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n
    const pt = (i: number, ratio: number) => ({
      x: cx + Math.cos(angle(i)) * R * ratio,
      y: cy + Math.sin(angle(i)) * R * ratio,
    })

    // 白色圆底 + 同心圆网格（演示 radar-card：圆形雷达，非多边形环）
    ctx.beginPath()
    ctx.arc(cx, cy, R * 1.09, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.strokeStyle = 'rgba(210,194,232,.9)'
    ctx.lineWidth = 0.8
    ctx.stroke()
    ctx.strokeStyle = 'rgba(210,194,232,.55)'
    ctx.lineWidth = 0.7
    for (const level of [1 / 3, 2 / 3, 1]) {
      ctx.beginPath()
      ctx.arc(cx, cy, R * level, 0, Math.PI * 2)
      ctx.stroke()
    }
    // 轴线
    ctx.strokeStyle = 'rgba(210,194,232,.55)'
    ctx.lineWidth = 0.6
    for (let i = 0; i < n; i++) {
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(pt(i, 1).x, pt(i, 1).y)
      ctx.stroke()
    }
    // 数据多边形（演示渐变芯：紫 → 柠纵向渐变）
    ctx.beginPath()
    for (let i = 0; i <= n; i++) {
      const v = views[i % n]
      const p = pt(i % n, Math.max(0.08, v.score / 100))
      if (i === 0) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    }
    const grad = ctx.createLinearGradient(cx, cy - R, cx, cy + R)
    grad.addColorStop(0, 'rgba(110,71,176,.35)')
    grad.addColorStop(1, 'rgba(183,200,90,.28)')
    ctx.fillStyle = grad
    ctx.fill()
    ctx.strokeStyle = '#6e47b0'
    ctx.lineWidth = 1.2
    ctx.stroke()
    // 顶点（演示：偏低紫、达标柠）
    for (let i = 0; i < n; i++) {
      const v = views[i]
      const p = pt(i, Math.max(0.08, v.score / 100))
      ctx.beginPath()
      ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2)
      ctx.fillStyle = v.score < 50 ? '#6e47b0' : '#b7c85a'
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    // 顶点标注：名称 + 分数（+ 偏低）
    ctx.textAlign = 'center'
    for (let i = 0; i < n; i++) {
      const v = views[i]
      const dirX = Math.cos(angle(i))
      const dirY = Math.sin(angle(i))
      const lx = cx + dirX * (R + 17)
      const ly = cy + dirY * (R + 17)
      ctx.font = '11px sans-serif'
      ctx.fillStyle = '#8a8a92'
      ctx.fillText(v.name, lx, ly - 8)
      ctx.font = '600 15px sans-serif'
      ctx.fillStyle = '#2a2a2e'
      ctx.fillText(String(v.score), lx, ly + 8)
      if (v.score < 50) {
        ctx.font = '10px sans-serif'
        ctx.fillStyle = '#6e47b0'
        ctx.fillText('偏低', lx, ly + 22)
      }
    }
  })
}

/** 到店项目 → 领对应服务券（推荐快照的 productId 即 SkinServiceItem id，作为 itemId 传入；底部 CTA 无 item 直接进选店） */
function goClaim(item?: { productId: string }) {
  const query = item ? `?itemId=${encodeURIComponent(item.productId)}` : ''
  uni.navigateTo({ url: `/pages/store/claim${query}` })
}

/** 到店项目卡片 → 服务详情页（详情页主按钮再进领券选店，链路保持可达） */
function goServiceDetail(item: { productId: string }) {
  uni.navigateTo({ url: `/pages/service/detail?id=${encodeURIComponent(item.productId)}` })
}

function goGoods(item: { productId: string }) {
  // P2 推荐快照只有 productId（无 slug），先带用户到商城；P3 推荐快照带 slug 后直达详情
  void item
  uni.switchTab({ url: '/pages/mall/index' })
}

function goArchive() {
  // 测肤记录并入测肤页：沿用 storage 标记落记录段（测肤已去 tabBar，走 navigateTo）
  uni.setStorageSync('skinTab', 'record')
  uni.navigateTo({ url: '/pages/skin/index' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <view class="content">
      <view v-if="loadError" class="state-card">
        <text class="state-text">{{ loadError }}</text>
      </view>

      <template v-else-if="report">
        <!-- AI 生成内容标识（合规：报告顶部显著位置） -->
        <AiContentNotice class="report-ai-notice" :text="AI_SKIN_REPORT_DISCLAIMER" />

        <!-- 报告 hero（演示 report-hero：衬线标题 + ctag + 一句话评估） -->
        <view class="rhead">
          <text class="rtitle serif-display">你的肌肤报告</text>
          <text class="rmeta">{{ formatTime(report.reportedAt) }} · 软测肤</text>
          <view class="ctags">
            <view v-for="t in [report.skinType, ...report.concerns]" :key="t" class="ctag">
              <view class="ctag-dot" />
              <text class="ctag-text">{{ t }}</text>
            </view>
          </view>
          <text class="summary">{{ report.summary }}</text>
        </view>

        <!-- 六维雷达 + 指标列表（演示 radar-card） -->
        <view class="radar-card">
          <canvas
            id="radarCanvas"
            class="radar-canvas"
            type="2d"
            :style="{ width: '600rpx', height: '700rpx' }"
          />
          <view class="mets">
            <view v-for="m in metricViews" :key="m.key" class="met">
              <view class="met-dot" :class="{ low: m.score < 50 }" />
              <text class="met-name">{{ m.name }}</text>
              <text class="met-score">{{ m.score }}</text>
              <text v-if="m.score < 50" class="met-low">偏低</text>
            </view>
          </view>
          <text class="metrics-note">软测肤展示分，非仪器测量；结合照片与问卷评估。</text>
        </view>

        <!-- 护理建议 -->
        <view class="sec">
          <text class="sec-title">护理建议</text>
          <text class="sec-ai-tag">{{ AI_CONTENT_BADGE }}</text>
        </view>
        <view class="card">
          <view v-for="(a, i) in report.advice" :key="i" class="advice-row">
            <view class="advice-dot">
              <text class="advice-dot-text">{{ i + 1 }}</text>
            </view>
            <text class="advice-text">{{ a }}</text>
          </view>
        </view>

        <!-- 推荐区 AI 标识（合规：推荐由 AI 生成） -->
        <AiContentNotice
          v-if="serviceItems.length || goodsItems.length"
          class="rec-ai-notice"
          :text="AI_SKIN_RECOMMEND_DISCLAIMER"
        />

        <!-- 到店项目（演示 svc-card：凭券到店，点击看服务详情） -->
        <template v-if="serviceItems.length">
          <view class="sec">
            <text class="sec-kicker">凭券到店</text>
            <text class="sec-ai-tag">{{ AI_CONTENT_BADGE }}</text>
          </view>
          <view
            v-for="item in serviceItems"
            :key="item.productId"
            class="svc-card"
            @tap="goServiceDetail(item)"
          >
            <view class="svc-body">
              <text class="svc-name">{{ item.name }}</text>
              <text class="svc-reason">{{ item.reason }}</text>
              <text class="svc-cta">查看服务详情 ›</text>
            </view>
            <text class="svc-price serif-display">¥{{ item.price }}</text>
          </view>
        </template>

        <!-- 居家搭配 -->
        <template v-if="goodsItems.length">
          <view class="sec">
            <text class="sec-kicker">按报告推荐</text>
            <text class="sec-ai-tag">{{ AI_CONTENT_BADGE }}</text>
          </view>
          <view class="goods">
            <view
              v-for="item in goodsItems"
              :key="item.productId"
              class="good"
              @tap="goGoods(item)"
            >
              <text class="good-name">{{ item.name }}</text>
              <text class="good-reason">{{ item.reason }}</text>
              <text class="good-price serif-display">¥{{ item.price }}</text>
            </view>
          </view>
        </template>

        <!-- 专属美容师解读 CTA（触点归一 B2）：未分配/投递为空/失败整块隐藏 -->
        <view v-if="advisorDelivery" class="card adv-card">
          <text class="adv-title">专属美容师 1 对 1 解读报告</text>
          <text class="adv-sub">添加您的专属美容师，一对一解读肌肤报告与护理方案</text>
          <view v-if="advisor" class="adv-row">
            <image
              class="adv-avatar"
              :src="advisor.avatar || '/static/default-avatar.png'"
              mode="aspectFill"
            />
            <view class="adv-info">
              <text class="adv-name">{{ advisor.name }}</text>
              <text v-if="advisor.title" class="adv-tag">{{ advisor.title }}</text>
            </view>
          </view>
          <AdvisorCell
            :delivery="advisorDelivery"
            :employee-id="advisor?.id"
            @fallback="() => {}"
          />
        </view>

        <view class="lnk" @tap="goArchive">
          <text class="lnk-text">我的肌肤档案 ›</text>
        </view>

        <!-- 底部固定 CTA（演示报告屏：一屏一个黑 pill 主按钮） -->
        <view class="btn-area">
          <view class="pay-btn" @tap="goClaim()">
            <text class="pay-btn-text">领取到店体验券</text>
          </view>
        </view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background: #f6f5f8;
  /* 底部固定 CTA 让出空间 */
  padding-bottom: 240rpx;
}

.content {
  padding: 8rpx 40rpx 0;
}

.state-card {
  margin-top: 200rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 40rpx;
  padding: 60rpx;
  text-align: center;
}

.state-text {
  color: #8a8a92;
  font-size: 28rpx;
}

.report-ai-notice {
  margin: 8rpx 0 20rpx;
}

.rec-ai-notice {
  margin: 0 0 20rpx;
}

/* hero（演示 report-hero） */
.rhead {
  margin: 12rpx 4rpx 20rpx;
}

.rtitle {
  display: block;
  font-size: 48rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.rmeta {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #8a8a92;
}

.ctags {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 20rpx;
}

/* ctag：lilac 底 + 紫点 + 紫字（演示双色语义：测肤属「AI/服务」） */
.ctag {
  display: inline-flex;
  align-items: center;
  gap: 10rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
  background: #efe8f7;
  padding: 8rpx 22rpx;
  border-radius: 999rpx;
}

.ctag-dot {
  width: 10rpx;
  height: 10rpx;
  border-radius: 50%;
  background: #6e47b0;
}

.summary {
  display: block;
  margin-top: 20rpx;
  font-size: 28rpx;
  color: #5c5c64;
  line-height: 1.7;
}

/* 雷达卡（演示 radar-card：淡紫渐变芯） */
.radar-card {
  background: linear-gradient(180deg, #f4eef9, #ffffff);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 48rpx;
  padding: 24rpx 24rpx 20rpx;
  margin-bottom: 24rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.radar-canvas {
  width: 600rpx;
  height: 700rpx;
}

.mets {
  width: 100%;
  display: flex;
  flex-direction: column;
  margin-top: 8rpx;
}

.met {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 12rpx 8rpx;
}

.met-dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #b7c85a;

  &.low {
    background: #6e47b0;
  }
}

.met-name {
  flex: 1;
  font-size: 26rpx;
  color: #2a2a2e;
}

.met-score {
  font-size: 26rpx;
  font-weight: 600;
  color: #2a2a2e;
  font-variant-numeric: tabular-nums;
}

.met-low {
  font-size: 22rpx;
  color: #6e47b0;
  min-width: 56rpx;
  text-align: right;
}

.metrics-note {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #8a8a92;
}

/* 卡片与分区 */
.card {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 40rpx;
  padding: 36rpx;
  margin-bottom: 24rpx;
}

.sec {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin: 8rpx 4rpx 16rpx;
}

.sec-ai-tag {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  color: #57368e;
  font-size: 24rpx;
  font-weight: 600;
  line-height: 1.5;
}

.sec-kicker {
  font-size: 22rpx;
  font-weight: 600;
  letter-spacing: 3rpx;
  color: #8a8a92;
}

.advice-row {
  display: flex;
  gap: 16rpx;
  align-items: flex-start;
  margin-bottom: 16rpx;
}

.advice-row:last-child {
  margin-bottom: 0;
}

.advice-dot {
  flex: none;
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  background: #efe8f7;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 2rpx;
}

.advice-dot-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
}

.advice-text {
  font-size: 26rpx;
  color: #5c5c64;
  line-height: 1.6;
}

/* 到店项目卡（演示 svc-card：lime 边 + 衬线紫价） */
.svc-card {
  display: flex;
  align-items: center;
  gap: 24rpx;
  background: #ffffff;
  border: 1rpx solid #b7c85a;
  border-radius: 36rpx;
  box-shadow: 0 16rpx 40rpx rgba(183, 200, 90, 0.12);
  padding: 32rpx 34rpx;
  margin-bottom: 24rpx;

  &:active {
    opacity: 0.85;
  }
}

.svc-body {
  flex: 1;
  min-width: 0;
}

.svc-name {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.svc-reason {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #8a8a92;
}

.svc-cta {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}

.svc-price {
  flex: none;
  font-size: 34rpx;
  color: #6e47b0;
  font-variant-numeric: tabular-nums;
}

/* 居家搭配 */
.goods {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20rpx;
}

.good {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 36rpx;
  padding: 28rpx;
  box-shadow: 0 16rpx 40rpx rgba(79, 61, 120, 0.07);

  &:active {
    opacity: 0.85;
  }
}

.good-name {
  display: block;
  font-size: 26rpx;
  font-weight: 600;
  color: #2a2a2e;
  line-height: 1.4;
}

.good-reason {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #8a8a92;
}

.good-price {
  display: block;
  margin-top: 14rpx;
  font-size: 32rpx;
  color: #6e47b0;
  font-variant-numeric: tabular-nums;
}

/* 专属美容师解读 CTA（复用 AdvisorCell 双模投递；低调不抢报告主体） */
.adv-card {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.adv-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.adv-sub {
  font-size: 24rpx;
  color: #8a8a92;
  line-height: 1.6;
}

.adv-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 16rpx 20rpx;
  border-radius: 24rpx;
  background: rgba(239, 232, 247, 0.55);
}

.adv-avatar {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: rgba(210, 194, 232, 0.4);
}

.adv-info {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
  min-width: 0;
}

.adv-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.adv-tag {
  font-size: 22rpx;
  color: #8a8a92;
}

.adv-card :deep(.qr-btn) {
  margin-top: 4rpx;
}

/* 底部固定 CTA（黑 pill 一屏一个；演示报告屏固定底部） */
.btn-area {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 16rpx 40rpx calc(env(safe-area-inset-bottom) + 16rpx);
  background: linear-gradient(180deg, rgba(246, 245, 248, 0), #f6f5f8 40%);
  box-sizing: border-box;
  z-index: 10;
}

.pay-btn {
  height: 92rpx;
  border-radius: 46rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    transform: scale(0.98);
  }
}

.pay-btn-text {
  color: #fff;
  font-size: 32rpx;
  font-weight: 600;
  letter-spacing: 2rpx;
}

.lnk {
  display: flex;
  justify-content: center;
  padding: 24rpx;
}

.lnk-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #57368e;
  padding: 16rpx 36rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.7);
}

.lnk:active .lnk-text {
  opacity: 0.75;
}
</style>
