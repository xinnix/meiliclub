<script setup lang="ts">
import type { SkinMetrics, SkinMetricView } from '@meiliclub/shared'
import type { SkinReportView } from '@/api/skin'
// onLoad 拿参数（definePage 场景下用 uni-app 的 onLoad 钩子）
import { onLoad } from '@dcloudio/uni-app'
import { toSkinMetricViews } from '@meiliclub/shared'
/**
 * 测肤 · 第 3 步 报告（A-P2）。
 * 结论标签 + 一句话评估 + 六项指标条（0-100 展示分，由 1-5 档位确定性派生，非仪器测量）
 * + 规则式推荐（到店项目 / 居家搭配）。P3 接到店券后，到店项目卡片挂领券入口。
 */
import { computed, ref } from 'vue'
import { skinApi } from '@/api/skin'

import AppNavBar from '@/components/AppNavBar.vue'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const report = ref<SkinReportView | null>(null)
const loadError = ref('')

const metricViews = computed<SkinMetricView[]>(() =>
  report.value ? toSkinMetricViews(report.value.metrics as SkinMetrics) : [],
)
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
  } catch {
    loadError.value = '报告不存在或已删除'
  }
}
onLoad((query) => {
  if (query?.id) load(String(query.id))
  else loadError.value = '缺少报告参数'
})

/** 到店项目 → 领对应服务券（推荐快照的 productId 即 SkinServiceItem id，作为 itemId 传入） */
function goClaim(item: { productId: string }) {
  uni.navigateTo({ url: `/pages/store/claim?itemId=${encodeURIComponent(item.productId)}` })
}

function goGoods(item: { productId: string }) {
  // P2 推荐快照只有 productId（无 slug），先带用户到商城；P3 推荐快照带 slug 后直达详情
  void item
  uni.switchTab({ url: '/pages/mall/index' })
}

function goArchive() {
  uni.redirectTo({ url: '/pages/skin/archive' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar title="肌肤报告" />
    <view class="content">
      <view v-if="loadError" class="state-card">
        <text class="state-text">{{ loadError }}</text>
      </view>

      <template v-else-if="report">
        <view class="rhead">
          <text class="rtitle">肌肤报告</text>
          <text class="rmeta">{{ formatTime(report.reportedAt) }} · 软测肤</text>
        </view>

        <!-- 结论 -->
        <view class="card verdict-card">
          <view class="verdict">
            <text class="v-tag">{{ report.skinType }}</text>
            <text v-for="c in report.concerns" :key="c" class="v-tag">{{ c }}</text>
          </view>
          <text class="summary">{{ report.summary }}</text>
        </view>

        <!-- 六项指标 -->
        <view class="card">
          <view class="metrics">
            <view v-for="m in metricViews" :key="m.key" class="met">
              <text class="met-name">{{ m.name }}</text>
              <view class="met-bar">
                <view
                  class="met-fill"
                  :class="{ low: m.score < 50 }"
                  :style="{ width: `${m.score}%` }"
                />
              </view>
              <text class="met-score" :class="{ low: m.score < 50 }">{{ m.score }}</text>
            </view>
          </view>
          <view class="level-legend">
            <text v-for="m in metricViews" :key="m.key" class="legend-item">{{
              `${m.name} ${m.levelLabel}`
            }}</text>
          </view>
          <text class="metrics-note">软测肤展示分，非仪器测量；结合照片与问卷评估。</text>
        </view>

        <!-- 护理建议 -->
        <view class="sec"><text class="sec-title">护理建议</text></view>
        <view class="card">
          <view v-for="(a, i) in report.advice" :key="i" class="advice-row">
            <text class="advice-dot">{{ i + 1 }}</text>
            <text class="advice-text">{{ a }}</text>
          </view>
        </view>

        <!-- 到店项目 -->
        <template v-if="serviceItems.length">
          <view class="sec">
            <text class="sec-title">到店项目</text>
            <text class="sec-sub">凭券到店 · 领取体验券</text>
          </view>
          <view v-for="item in serviceItems" :key="item.productId" class="card svc-card">
            <view class="svc-icon"><text class="svc-icon-text">✦</text></view>
            <view class="svc-body">
              <text class="svc-name">{{ item.name }}</text>
              <text class="svc-reason">{{ item.reason }}</text>
              <view class="svc-cta" @tap.stop="goClaim(item)">
                <text class="svc-cta-text">领到店体验券 ›</text>
              </view>
            </view>
            <text class="svc-price">¥{{ item.price }}</text>
          </view>
        </template>

        <!-- 居家搭配 -->
        <template v-if="goodsItems.length">
          <view class="sec">
            <text class="sec-title">居家搭配</text>
            <text class="sec-sub">按报告推荐</text>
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
              <text class="good-price">¥{{ item.price }}</text>
            </view>
          </view>
        </template>

        <view class="btn-area">
          <view class="primary-btn" @tap="goArchive">
            <text class="primary-btn-text">我的皮肤档案</text>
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
  padding-bottom: 80rpx;
}

.content {
  padding: 8rpx 40rpx 0;
}

.state-card {
  margin-top: 200rpx;
  background: #fff;
  border-radius: 24rpx;
  padding: 60rpx;
  text-align: center;
}

.state-text {
  color: #8a8a92;
  font-size: 28rpx;
}

.rhead {
  margin: 12rpx 4rpx 20rpx;
}

.rtitle {
  display: block;
  font-size: 44rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.rmeta {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #8a8a92;
}

.card {
  background: #fff;
  border-radius: 24rpx;
  padding: 36rpx;
  margin-bottom: 24rpx;
}

.verdict {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.v-tag {
  font-size: 26rpx;
  font-weight: 600;
  color: #1c1c22;
  background: #f6e7dd;
  padding: 8rpx 22rpx;
  border-radius: 999rpx;
}

.summary {
  display: block;
  margin-top: 20rpx;
  font-size: 28rpx;
  color: #6b5c50;
  line-height: 1.7;
}

.metrics {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.met {
  display: grid;
  grid-template-columns: 120rpx 1fr 60rpx;
  align-items: center;
  gap: 16rpx;
}

.met-name {
  font-size: 26rpx;
  color: #8a8a92;
}

.met-bar {
  height: 10rpx;
  border-radius: 6rpx;
  background: #efe9df;
  overflow: hidden;
}

.met-fill {
  height: 100%;
  border-radius: 6rpx;
  background: #2a2a2e;
}

.met-fill.low {
  background: #d2764d;
}

.met-score {
  font-size: 26rpx;
  font-weight: 600;
  color: #2a2a2e;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.met-score.low {
  color: #8a8a92;
}

.level-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx 20rpx;
  margin-top: 24rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #e6e6ec;
}

.legend-item {
  font-size: 22rpx;
  color: #8a8a92;
}

.metrics-note {
  display: block;
  margin-top: 14rpx;
  font-size: 22rpx;
  color: #8a8a92;
}

.sec {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
  margin: 8rpx 4rpx 16rpx;
}

.sec-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.sec-sub {
  font-size: 22rpx;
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
  background: #eceaf0;
  color: #1c1c22;
  font-size: 22rpx;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 2rpx;
}

.advice-text {
  font-size: 26rpx;
  color: #6b5c50;
  line-height: 1.6;
}

.svc-card {
  display: flex;
  align-items: center;
  gap: 24rpx;
}

.svc-icon {
  flex: none;
  width: 88rpx;
  height: 88rpx;
  border-radius: 24rpx;
  background: #f6e7dd;
  display: flex;
  align-items: center;
  justify-content: center;
}

.svc-icon-text {
  color: #8a8a92;
  font-size: 40rpx;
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

/* 到店项目领券入口：lilac 胶囊（次级动作，一屏主按钮仍是底部黑 pill） */
.svc-cta {
  display: inline-block;
  margin-top: 14rpx;
  padding: 8rpx 22rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.8);
  border-radius: 999rpx;

  &:active {
    opacity: 0.7;
  }
}

.svc-cta-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #57368e;
}

.svc-price {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  font-variant-numeric: tabular-nums;
}

.goods {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20rpx;
}

.good {
  background: #fff;
  border-radius: 24rpx;
  padding: 28rpx;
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
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  font-variant-numeric: tabular-nums;
}

.btn-area {
  margin-top: 40rpx;
}

.primary-btn {
  height: 92rpx;
  border-radius: 46rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
}

.primary-btn-text {
  color: #fff;
  font-size: 32rpx;
  font-weight: 600;
}
</style>
