<script setup lang="ts">
import type { SkinMetrics } from '@meiliclub/shared'
import type { SkinReportView } from '@/api/skin'
import { toSkinMetricViews } from '@meiliclub/shared'
/**
 * 测肤记录列表（原 pages/skin/archive 的记录区，抽为组件嵌入测肤 tab 页）。
 * 组件仅在「测肤记录」分段挂载（v-if 分支），挂载即加载；父级可在 onShow 调 load() 刷新。
 * 每份报告可进入报告复查、删除关联照片（报告文字保留）。
 */
import { onMounted, ref } from 'vue'
import { skinApi } from '@/api/skin'
import AiContentNotice from '@/components/AiContentNotice.vue'
import { AI_CONTENT_BADGE, AI_SKIN_RECORD_DISCLAIMER } from '@/config/ai-disclaimer'

const emit = defineEmits<{
  /** 空态「去测肤」：父级切回测肤分段 */
  (e: 'start'): void
}>()

const reports = ref<SkinReportView[]>([])
const loading = ref(true)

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

onMounted(load)

defineExpose({ load })
</script>

<template>
  <view class="records">
    <view class="headline">
      <view class="headline-main">
        <view class="headline-dot" />
        <text class="headline-title">{{
          reports.length ? `${reports[0].skinType} · ${reports.length} 份报告` : '还没有报告'
        }}</text>
      </view>
      <text class="headline-action" @tap="emit('start')">再测一次 ›</text>
    </view>

    <view v-if="loading" class="state-card glass-card">
      <text class="state-text">加载中…</text>
    </view>
    <view v-else-if="!reports.length" class="state-card glass-card">
      <text class="state-text">还没有测肤报告，花 3 分钟认识一下你的肌肤。</text>
      <view class="primary-btn" @tap="emit('start')">
        <text class="primary-btn-text">去测肤</text>
      </view>
    </view>

    <template v-else>
      <!-- AI 生成内容标识（合规：记录摘要来自 AI 生成报告） -->
      <AiContentNotice class="records-ai-notice" :text="AI_SKIN_RECORD_DISCLAIMER" />
      <view v-for="r in reports" :key="r.id" class="report-card" @tap="openReport(r)">
        <view class="rc-head">
          <text class="rc-date">{{ formatTime(r.reportedAt) }}</text>
          <view class="rc-head-right">
            <text class="rc-ai-tag">{{ AI_CONTENT_BADGE }}</text>
            <text class="rc-source">{{ r.source === 'SOFT' ? '软测肤' : '仪器导入' }}</text>
          </view>
        </view>
        <view class="rc-tags">
          <text class="rc-tag main">{{ r.skinType }}</text>
          <text v-if="topConcerns(r)" class="rc-tag">{{ topConcerns(r) }}</text>
          <text v-if="topScore(r)" class="rc-tag weak">{{ topScore(r) }}</text>
        </view>
        <text class="rc-summary">{{ r.summary }}</text>
        <view class="rc-foot">
          <text class="rc-link">查看报告</text>
          <text v-if="r.hasPhoto" class="rc-photo-action" @tap.stop="removePhoto(r)">删除照片</text>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.records {
  padding-top: 8rpx;
}

.records-ai-notice {
  margin-bottom: 20rpx;
}

.rc-head-right {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.rc-ai-tag {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  color: #57368e;
  font-size: 24rpx;
  font-weight: 600;
  line-height: 1.5;
}

.headline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 8rpx 4rpx 24rpx;
}

.headline-main {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}

.headline-dot {
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;
  background: #6e47b0;
  flex-shrink: 0;
}

.headline-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}

.headline-action {
  flex-shrink: 0;
  font-size: 24rpx;
  color: #6e47b0;
  font-weight: 600;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.7);
}

.state-card {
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
  border-radius: 40rpx;
  padding: 32rpx 36rpx;
  margin-bottom: 24rpx;
  box-shadow: 0 12rpx 32rpx rgba(79, 61, 120, 0.06);
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.88;
  }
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
  color: #6e47b0;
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
