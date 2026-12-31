<script setup lang="ts">
import type { ContactWindow, ServiceProfile } from '@/api/serviceDesk'
import { onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { CONTACT_WINDOW_TEXT, serviceDeskApi } from '@/api/serviceDesk'

definePage({
  style: {
    navigationBarTitleText: '偏好与授权',
    backgroundColor: '#F6F5F8',
  },
})

const profile = ref<ServiceProfile | null>(null)
const saving = ref(false)

const WINDOWS: ContactWindow[] = ['ANYTIME', 'MORNING', 'AFTERNOON', 'EVENING']

onShow(() => {
  refresh()
  loadPrefDesc()
})

/** 「查看 / 修改偏好」行描述：题集 summaryLabel 拼接；异步更新不阻塞渲染，失败保持兜底文案 */
const prefDesc = ref('你的个性化偏好')
function loadPrefDesc() {
  serviceDeskApi
    .getPreferenceQuestions()
    .then((res) => {
      const desc = res.data.questions.map((q) => q.summaryLabel).join('、')
      if (desc) prefDesc.value = desc
    })
    .catch(() => undefined)
}

async function refresh() {
  try {
    const res = await serviceDeskApi.getProfile()
    profile.value = res.data
  } catch {
    uni.showToast({ title: '加载失败', icon: 'none' })
  }
}

async function togglePersonalization(e: any) {
  if (!profile.value || saving.value) return
  const next = e.detail.value as boolean
  saving.value = true
  // 乐观更新，失败回滚
  const prev = profile.value.aiPersonalization
  profile.value = { ...profile.value, aiPersonalization: next }
  try {
    await serviceDeskApi.updateSettings({ aiPersonalization: next })
    uni.showToast({ title: next ? '已开启个性化' : '已关闭个性化', icon: 'none' })
  } catch {
    profile.value = { ...profile.value, aiPersonalization: prev }
    uni.showToast({ title: '保存失败', icon: 'none' })
  } finally {
    saving.value = false
  }
}

async function pickWindow(w: ContactWindow) {
  if (!profile.value || profile.value.contactWindow === w || saving.value) return
  saving.value = true
  try {
    await serviceDeskApi.updateSettings({ contactWindow: w })
    profile.value = { ...profile.value, contactWindow: w }
  } catch {
    uni.showToast({ title: '保存失败', icon: 'none' })
  } finally {
    saving.value = false
  }
}

/** 清空偏好（个保法删除权落点；二次确认内建于页面） */
const confirmingClear = ref(false)
async function onClearPreferences() {
  if (!confirmingClear.value) {
    confirmingClear.value = true
    setTimeout(() => (confirmingClear.value = false), 4000)
    return
  }
  try {
    await serviceDeskApi.updatePreferences({})
    uni.showToast({ title: '偏好已清空', icon: 'none' })
    refresh()
  } catch {
    uni.showToast({ title: '操作失败', icon: 'none' })
  } finally {
    confirmingClear.value = false
  }
}

function goEditPreferences() {
  uni.navigateTo({ url: '/pages/preference-onboarding/index?edit=1' })
}
</script>

<template>
  <view class="settings-page">
    <AppNavBar />
    <text class="mc-page-title">偏好与授权</text>
    <view class="card">
      <text class="card-title">AI 个性化</text>
      <view class="row">
        <view class="row-main">
          <text class="row-label">让 meiliclub 记住并使用我的偏好</text>
          <text class="row-desc">关闭后，AI 助手与顾问辅助将不再使用你的偏好记忆</text>
        </view>
        <switch
          :checked="profile?.aiPersonalization ?? true"
          color="#6e47b0"
          :disabled="saving"
          @change="togglePersonalization"
        />
      </view>
    </view>

    <view class="card">
      <text class="card-title">希望什么时候被联系</text>
      <text class="card-desc">顾问会在你方便的时段联系你；选择「不限时间」表示都可以</text>
      <view class="option-wrap">
        <view
          v-for="w in WINDOWS"
          :key="w"
          class="option-chip"
          :class="{ active: profile?.contactWindow === w }"
          @tap="pickWindow(w)"
        >
          <text>{{ CONTACT_WINDOW_TEXT[w] }}</text>
        </view>
      </view>
    </view>

    <view class="card">
      <text class="card-title">我的偏好</text>
      <view class="row" @tap="goEditPreferences">
        <view class="row-main">
          <text class="row-label">查看 / 修改偏好</text>
          <text class="row-desc">{{ prefDesc }}</text>
        </view>
        <view class="menu-arrow" />
      </view>
      <view class="row" @tap="onClearPreferences">
        <view class="row-main">
          <text class="row-label" :class="{ danger: confirmingClear }">
            {{ confirmingClear ? '再点一次确认清空' : '清空我的偏好' }}
          </text>
          <text class="row-desc">清空后小芬不再基于偏好为你服务</text>
        </view>
      </view>
    </view>

    <text class="foot-note">我们承诺：未经你授权不主动打扰；你的数据只用于为你服务</text>
  </view>
</template>

<style lang="scss" scoped>
.settings-page {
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
.card-title {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: $mc-ink;
}
.card-desc {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: $mc-mute;
  line-height: 1.5;
}
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 24rpx;
}
.row-main {
  flex: 1;
  margin-right: 24rpx;
}
.row-label {
  display: block;
  font-size: 28rpx;
  color: $mc-ink;
}
.row-label.danger {
  color: $mc-danger;
  font-weight: 600;
}
.row-desc {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: $mc-ink-2;
  line-height: 1.5;
}
.menu-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 3rpx solid $mc-mute-light;
  border-right: 3rpx solid $mc-mute-light;
  transform: rotate(45deg);
}
.option-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 24rpx;
}
.option-chip {
  padding: 14rpx 28rpx;
  border-radius: 999rpx;
  border: 1rpx solid $mc-rule;
  background: $mc-surface-soft;
  font-size: 26rpx;
  color: $mc-ink-2;
}
.option-chip.active {
  background: $mc-purple;
  border-color: $mc-purple;
  color: $mc-paper;
}
.foot-note {
  display: block;
  text-align: center;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: $mc-ink-2;
}
</style>
