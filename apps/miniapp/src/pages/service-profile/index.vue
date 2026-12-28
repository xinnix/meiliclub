<script setup lang="ts">
import type { PreferenceQuestionView, ServiceProfile } from '@/api/serviceDesk'
import { onReachBottom, onShow } from '@dcloudio/uni-app'
import { ref, watch } from 'vue'
import { serviceDeskApi } from '@/api/serviceDesk'
import {
  DEFAULT_QUESTIONS,
  summarizePreferenceValue,
} from '@/pages/preference-onboarding/questions'

definePage({
  style: {
    navigationBarTitleText: '我的服务档案',
    backgroundColor: '#F6F5F8',
  },
})

const profile = ref<ServiceProfile | null>(null)
const timeline = ref<
  Array<{
    id: string
    kind: string
    title: string
    body: string
    linkPath?: string
    occurredAt: string
  }>
>([])
const page = ref(1)
const hasMore = ref(false)
const loading = ref(false)

// 审核合规：未登录不再踢回，展示可浏览空态，由用户主动选择登录
const notLoggedIn = ref(false)

onShow(() => {
  // 审核合规：未登录不强制跳转；数据接口未登录会 401，保留「未登录不发请求」短路
  if (!uni.getStorageSync('token')) {
    notLoggedIn.value = true
    return
  }
  notLoggedIn.value = false
  refresh()
  // 题集并行拉（仅启用题、保序）；失败回落出厂默认，摘要行随两者到齐重建
  loadPreferenceQuestions()
})

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

onReachBottom(() => {
  if (hasMore.value && !loading.value) loadTimeline(page.value + 1)
})

const prefQuestions = ref<PreferenceQuestionView[]>([])
function loadPreferenceQuestions() {
  serviceDeskApi
    .getPreferenceQuestions()
    .then((res) => {
      prefQuestions.value = res.data.questions
    })
    .catch(() => {
      prefQuestions.value = DEFAULT_QUESTIONS.map((q) => ({ ...q }))
    })
}

async function refresh() {
  loading.value = true
  try {
    const [profileRes, timelineRes] = await Promise.all([
      serviceDeskApi.getProfile(),
      serviceDeskApi.listTimeline(1),
    ])
    profile.value = profileRes.data
    timeline.value = timelineRes.data.rows
    page.value = 1
    hasMore.value = timelineRes.data.hasMore
  } catch {
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

async function loadTimeline(next: number) {
  loading.value = true
  try {
    const res = await serviceDeskApi.listTimeline(next)
    timeline.value = [...timeline.value, ...res.data.rows]
    page.value = next
    hasMore.value = res.data.hasMore
  } catch {
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

const preferenceRows = ref<[string, string][]>([])
function buildPreferenceRows() {
  const p = profile.value?.preferences
  if (!p) {
    preferenceRows.value = []
    return
  }
  const raw = p as Record<string, unknown>
  const rows: [string, string][] = []
  for (const q of prefQuestions.value) {
    const text = summarizePreferenceValue(q.key, raw[q.key])
    // 单选 null / 空数组 → summarizePreferenceValue 返回 null，跳过该行
    if (!text) continue
    rows.push([q.summaryLabel, text])
  }
  preferenceRows.value = rows
}

function onItemTap(item: { linkPath?: string }) {
  if (item.linkPath) uni.navigateTo({ url: item.linkPath, fail: () => undefined })
}

function goEdit() {
  uni.navigateTo({ url: '/pages/preference-onboarding/index?edit=1' })
}
function goSettings() {
  uni.navigateTo({ url: '/pages/service-settings/index' })
}
function goStaff() {
  uni.navigateTo({ url: '/pages/staff/index' })
}

const KIND_LABEL: Record<string, string> = {
  REMINDER: '动态',
  ORDER: '订单',
  POINTS: '积分',
}

function formatTime(dateStr?: string) {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

// profile 与题集任一变化后重建偏好摘要行
watch([profile, prefQuestions], buildPreferenceRows, { immediate: true })
</script>

<template>
  <view class="profile-page">
    <AppNavBar />
    <text class="mc-page-title">我的服务档案</text>
    <!-- 未登录空态与登录引导 -->
    <view v-if="notLoggedIn" class="nologin-wrap">
      <text class="nologin-title">登录后查看服务档案</text>
      <view class="login-cta" @tap="goToLogin">
        <text class="login-cta-text"> 去登录 </text>
      </view>
    </view>
    <!-- 偏好卡：可见可编辑 -->
    <view v-if="!notLoggedIn" class="card">
      <view class="card-head">
        <text class="card-title">meiliclub 记住的你</text>
        <text class="card-action" @tap="goEdit">{{
          profile?.preferences ? '编辑' : '去填写'
        }}</text>
      </view>
      <template v-if="preferenceRows.length > 0">
        <view v-for="[label, value] in preferenceRows" :key="label" class="pref-row">
          <text class="pref-label">{{ label }}</text>
          <text class="pref-value">{{ value }}</text>
        </view>
        <text class="pref-note">这些偏好已同步给你的专属顾问与 AI 助手</text>
      </template>
      <template v-else>
        <text class="pref-empty">还没有填写偏好。填写后小芬会按你的喜好服务，顾问也更懂你</text>
        <view class="pref-cta" @tap="goEdit"><text>去填写偏好</text></view>
      </template>
    </view>

    <!-- 授权设置 -->
    <view v-if="!notLoggedIn" class="card" @tap="goSettings">
      <view class="card-head">
        <text class="card-title">偏好与授权</text>
        <view class="menu-arrow" />
      </view>
      <text class="card-desc">个性化开关 · 希望被联系的时间 · 清空偏好</text>
    </view>

    <!-- 服务时间线 -->
    <view v-if="!notLoggedIn" class="card">
      <text class="card-title">服务时间线</text>
      <template v-if="timeline.length > 0">
        <view v-for="item in timeline" :key="item.id" class="tl-row" @tap="onItemTap(item)">
          <view class="tl-badge">
            <text>{{ KIND_LABEL[item.kind] ?? '记录' }}</text>
          </view>
          <view class="tl-main">
            <text class="tl-title">{{ item.title }}</text>
            <text class="tl-body">{{ item.body }}</text>
          </view>
          <text class="tl-time">{{ formatTime(item.occurredAt) }}</text>
        </view>
        <text v-if="!hasMore" class="list-end">— 到底了 —</text>
      </template>
      <text v-else-if="!loading" class="pref-empty">还没有服务记录</text>
    </view>

    <!-- 我的顾问 -->
    <view v-if="!notLoggedIn" class="card" @tap="goStaff">
      <view class="card-head">
        <text class="card-title">我的专属顾问</text>
        <view class="menu-arrow" />
      </view>
      <text class="card-desc">一对一 · 懂你所需</text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.profile-page {
  min-height: 100vh;
  background: $mc-bg;
  padding: 24rpx 32rpx 60rpx;
  box-sizing: border-box;
}
.card {
  background: $mc-paper;
  border: 1rpx solid $mc-lilac;
  border-radius: 24rpx;
  padding: 32rpx;
  margin-bottom: 24rpx;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.card-title {
  font-size: 32rpx;
  font-weight: 600;
  color: $mc-ink;
}
.card-action {
  font-size: 26rpx;
  color: $mc-purple;
  font-weight: 600;
}
.card-desc {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: $mc-mute;
  line-height: 1.5;
}
.pref-row {
  display: flex;
  margin-top: 20rpx;
}
.pref-label {
  width: 140rpx;
  flex-shrink: 0;
  font-size: 26rpx;
  color: $mc-mute;
}
.pref-value {
  flex: 1;
  font-size: 26rpx;
  color: $mc-ink;
  line-height: 1.5;
}
.pref-note {
  display: block;
  margin-top: 20rpx;
  font-size: 22rpx;
  color: $mc-mute;
}
.pref-empty {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: $mc-mute;
  line-height: 1.6;
}
.pref-cta {
  margin-top: 20rpx;
  display: inline-flex;
  padding: 12rpx 32rpx;
  border-radius: 999rpx;
  background: $mc-cta;
}
.pref-cta text {
  font-size: 24rpx;
  color: $mc-paper;
}
/* 未登录空态与登录引导 */
.nologin-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 200rpx;
}
.nologin-title {
  font-size: 32rpx;
  color: $mc-ink;
  font-weight: 600;
}
.login-cta {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 32rpx;
  padding: 20rpx 80rpx;
  background: $mc-cta;
  border-radius: 44rpx;
}
.login-cta:active {
  opacity: 0.85;
}
.login-cta-text {
  font-size: 28rpx;
  font-weight: 700;
  color: $mc-paper;
}
.menu-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 3rpx solid $mc-mute-light;
  border-right: 3rpx solid $mc-mute-light;
  transform: rotate(45deg);
}
.tl-row {
  display: flex;
  align-items: flex-start;
  margin-top: 24rpx;
}
.tl-badge {
  flex-shrink: 0;
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  background: $mc-lilac;
  margin-right: 16rpx;
}
.tl-badge text {
  font-size: 20rpx;
  color: $mc-purple;
}
.tl-main {
  flex: 1;
  min-width: 0;
}
.tl-title {
  display: block;
  font-size: 26rpx;
  color: $mc-ink;
  font-weight: 600;
}
.tl-body {
  display: block;
  margin-top: 4rpx;
  font-size: 24rpx;
  color: $mc-ink-2;
  line-height: 1.5;
}
.tl-time {
  flex-shrink: 0;
  margin-left: 16rpx;
  font-size: 22rpx;
  color: $mc-mute;
}
.list-end {
  display: block;
  text-align: center;
  margin-top: 20rpx;
  font-size: 22rpx;
  color: $mc-mute-light;
}
</style>
