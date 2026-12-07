<script setup lang="ts">
import type { SkinMetrics } from '@meiliclub/shared'
import type { SkinReportView } from '@/api/skin'
import { onLoad } from '@dcloudio/uni-app'
import { toSkinMetricViews } from '@meiliclub/shared'
/**
 * 我的皮肤档案（A-P2）：历次报告时间线，支持进入单份报告复查；
 * 每份报告可删除关联照片（报告文字保留）。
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

const reports = ref<SkinReportView[]>([])
const loading = ref(true)

const headline = computed(() =>
  reports.value.length
    ? `${reports.value[0].skinType} · ${reports.value.length} 份报告`
    : '还没有报告',
)

function topConcerns(r: SkinReportView) {
  return (r.concerns ?? []).slice(0, 2).join(' · ')
}

function topScore(r: SkinReportView) {
  const views = toSkinMetricViews(r.metrics as SkinMetrics)
  const worst = [...views].sort((a, b) => a.score - b.score)[0]
  return worst ? `${worst.name} ${worst.score}` : ''
}

function formatTime(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

async function load() {
  loading.value = true
  try {
    const res = await skinApi.listReports()
    reports.value = res.data
  } catch {
    reports.value = []
  } finally {
    loading.value = false
  }
}

async function removePhoto(r: SkinReportView) {
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '删除照片',
      content: '删除后这份报告将不再保留人脸照片（文字报告保留）。',
      success: (res) => resolve(!!res.confirm),
    })
  })
  if (!confirmed) return
  try {
    await skinApi.deletePhoto(r.id)
    r.hasPhoto = false
    uni.showToast({ title: '照片已删除', icon: 'success' })
  } catch {
    uni.showToast({ title: '删除失败', icon: 'none' })
  }
}

function openReport(r: SkinReportView) {
  uni.navigateTo({ url: `/pages/skin/report?id=${r.id}` })
}

function goTest() {
  uni.navigateTo({ url: '/pages/skin/index' })
}

onLoad(load)
</script>

<template>
  <view class="page-root">
    <AppNavBar title="我的皮肤档案" />
    <view class="content">
      <view class="headline">
        <text class="headline-title">{{ headline }}</text>
        <text class="headline-action" @tap="goTest">再测一次</text>
      </view>

      <view v-if="loading" class="state-card">
        <text class="state-text">加载中…</text>
      </view>
      <view v-else-if="!reports.length" class="state-card">
        <text class="state-text">还没有测肤报告，花 3 分钟认识一下你的肌肤。</text>
        <view class="primary-btn" @tap="goTest">
          <text class="primary-btn-text">去测肤</text>
        </view>
      </view>

      <template v-else>
        <view v-for="r in reports" :key="r.id" class="report-card" @tap="openReport(r)">
          <view class="rc-head">
            <text class="rc-date">{{ formatTime(r.reportedAt) }}</text>
            <text class="rc-source">{{ r.source === 'SOFT' ? '软测肤' : '仪器导入' }}</text>
          </view>
          <view class="rc-tags">
            <text class="rc-tag main">{{ r.skinType }}</text>
            <text v-if="topConcerns(r)" class="rc-tag">{{ topConcerns(r) }}</text>
            <text v-if="topScore(r)" class="rc-tag weak">{{ topScore(r) }}</text>
          </view>
          <text class="rc-summary">{{ r.summary }}</text>
          <view class="rc-foot">
            <text class="rc-link">查看报告</text>
            <text v-if="r.hasPhoto" class="rc-photo-action" @tap.stop="removePhoto(r)"
              >删除照片</text
            >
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

.headline {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 12rpx 4rpx 24rpx;
}

.headline-title {
  font-size: 38rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.headline-action {
  font-size: 26rpx;
  color: #1c1c22;
  font-weight: 600;
}

.state-card {
  background: #fff;
  border-radius: 24rpx;
  padding: 60rpx 40rpx;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 32rpx;
  align-items: center;
}

.state-text {
  color: #8a8a92;
  font-size: 28rpx;
  line-height: 1.6;
}

.report-card {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 36rpx;
  padding: 32rpx 36rpx;
  margin-bottom: 24rpx;
}

.rc-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.rc-date {
  font-size: 24rpx;
  color: #8a8a92;
  font-variant-numeric: tabular-nums;
}

.rc-source {
  font-size: 22rpx;
  color: #8a8a92;
  background: #f1eff4;
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
}

.rc-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 18rpx;
}

.rc-tag {
  font-size: 24rpx;
  color: #5c5c64;
  border: 1rpx solid #e6e6ec;
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
}

/* 主 tag：lilac 底紫字（测肤属「AI/服务」语义） */
.rc-tag.main {
  color: #6e47b0;
  border-color: rgba(210, 194, 232, 0.8);
  background: #efe8f7;
  font-weight: 600;
}

.rc-tag.weak {
  color: #8a8a92;
  border-color: #e6e6ec;
}

.rc-summary {
  display: block;
  margin-top: 16rpx;
  font-size: 26rpx;
  color: #5c5c64;
  line-height: 1.6;
}

.rc-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 20rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid #e6e6ec;
}

.rc-link {
  font-size: 26rpx;
  color: #1c1c22;
  font-weight: 600;
}

.rc-photo-action {
  font-size: 24rpx;
  color: #8a8a92;
}

.primary-btn {
  height: 80rpx;
  padding: 0 60rpx;
  border-radius: 40rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
}

.primary-btn-text {
  color: #fff;
  font-size: 28rpx;
  font-weight: 600;
}
</style>
