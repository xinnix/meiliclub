<script setup lang="ts">
import type { UserServicePreferences } from '@/api/serviceDesk'
import { onLoad } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { serviceDeskApi } from '@/api/serviceDesk'
import { MULTI_QUESTIONS, SINGLE_QUESTIONS } from './questions'

definePage({
  style: {
    navigationBarTitleText: '让 Remo 更懂你',
    backgroundColor: '#FBF7F4',
  },
})

const isEdit = ref(false)
const loading = ref(false)

// 多选题选中集合；单选题选中值（undefined = 未选，null = 「不想说」显式占位）
const multiSelected = ref<Record<string, string[]>>({ favorites: [], taboo: [] })
const singleSelected = ref<Record<string, number | null>>({
  budgetYuan: undefined as unknown as null,
  cycleDays: undefined as unknown as null,
})
const customText = ref<Record<string, string>>({ favorites: '', taboo: '' })

const canSubmit = computed(
  () =>
    MULTI_QUESTIONS.some((q) => (multiSelected.value[q.key]?.length ?? 0) > 0) ||
    SINGLE_QUESTIONS.some((q) => singleSelected.value[q.key] != null),
)

onLoad((options: { edit?: string } = {} as any) => {
  isEdit.value = options?.edit === '1'
  // 编辑态回填已有偏好
  if (isEdit.value) {
    serviceDeskApi
      .getProfile()
      .then((res) => {
        const p = res.data.preferences
        if (!p) return
        multiSelected.value = {
          favorites: [...(p.favorites ?? [])],
          taboo: [...(p.taboo ?? [])],
        }
        singleSelected.value = {
          budgetYuan: p.budgetYuan ?? null,
          cycleDays: p.cycleDays ?? null,
        }
      })
      .catch(() => undefined)
  }
})

function toggleMulti(key: string, option: string) {
  const list = multiSelected.value[key] ?? []
  const idx = list.indexOf(option)
  if (idx >= 0) {
    list.splice(idx, 1)
  } else if (list.length < 10) {
    list.push(option)
  }
  multiSelected.value = { ...multiSelected.value, [key]: list }
}

function buildPreferences(): UserServicePreferences {
  const prefs: UserServicePreferences = {}
  for (const q of MULTI_QUESTIONS) {
    const preset = multiSelected.value[q.key] ?? []
    const extra = customText.value[q.key]?.trim()
    const merged = [...preset]
    if (extra && !merged.includes(extra)) merged.push(extra)
    if (merged.length) prefs[q.key] = merged
  }
  for (const q of SINGLE_QUESTIONS) {
    const v = singleSelected.value[q.key]
    if (v != null) prefs[q.key] = v
  }
  return prefs
}

async function onSubmit() {
  if (loading.value) return
  loading.value = true
  try {
    await serviceDeskApi.updatePreferences(buildPreferences())
    uni.showToast({ title: isEdit.value ? '已更新' : 'Remo 记住啦', icon: 'success' })
    setTimeout(() => uni.navigateBack(), 800)
  } catch (e: any) {
    uni.showToast({ title: e.message || '保存失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

/** 跳过：零负担离开（服务端 onboardedAt 不落，本地 dismiss 标记由首页/登录页写） */
function onSkip() {
  if (!isEdit.value) {
    uni.setStorageSync('pref_onboard_dismissed', true)
  }
  uni.navigateBack()
}
</script>

<template>
  <view class="onboard-page">
    <view class="skip-bar">
      <text class="skip-btn" @tap="onSkip">跳过</text>
    </view>

    <view class="hero">
      <text class="hero-title">{{ isEdit ? '更新你的偏好' : '让 Remo 更懂你' }}</text>
      <text class="hero-sub">这些偏好只用于为你服务；你可随时在「服务档案」中查看、修改或清空</text>
    </view>

    <view v-for="q in MULTI_QUESTIONS" :key="q.key" class="q-card">
      <text class="q-title">{{ q.title }}</text>
      <text class="q-sub">{{ q.subtitle }}</text>
      <view class="option-wrap">
        <view
          v-for="opt in q.options"
          :key="opt"
          class="option-chip"
          :class="{ active: (multiSelected[q.key] ?? []).includes(opt) }"
          @tap="toggleMulti(q.key, opt)"
        >
          <text>{{ opt }}</text>
        </view>
      </view>
      <input
        v-model="customText[q.key]"
        class="custom-input"
        placeholder="其他（手动输入）"
        placeholder-class="custom-placeholder"
        :maxlength="30"
      />
    </view>

    <view v-for="q in SINGLE_QUESTIONS" :key="q.key" class="q-card">
      <text class="q-title">{{ q.title }}</text>
      <text class="q-sub">{{ q.subtitle }}</text>
      <view class="option-wrap">
        <view
          v-for="opt in q.options"
          :key="opt.label"
          class="option-chip"
          :class="{ active: singleSelected[q.key] === opt.value }"
          @tap="singleSelected[q.key] = opt.value"
        >
          <text>{{ opt.label }}</text>
        </view>
      </view>
    </view>

    <button class="submit-btn" :disabled="loading || !canSubmit" @tap="onSubmit">
      {{ isEdit ? '保存修改' : '完成，让 Remo 记住' }}
    </button>
    <text class="privacy-note">偏好仅用于为你提供个性化服务，不会用于群发或打扰</text>
  </view>
</template>

<style scoped>
.onboard-page {
  min-height: 100vh;
  background: #fbf7f4;
  padding: 88rpx 32rpx 60rpx;
  box-sizing: border-box;
}
.skip-bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  justify-content: flex-end;
  padding: 24rpx 32rpx;
  background: rgba(251, 247, 244, 0.96);
  z-index: 10;
}
.skip-btn {
  font-size: 28rpx;
  color: #a08a80;
  padding: 8rpx 20rpx;
}
.hero {
  margin-bottom: 32rpx;
}
.hero-title {
  display: block;
  font-size: 44rpx;
  font-weight: 600;
  color: #3d2b28;
}
.hero-sub {
  display: block;
  margin-top: 12rpx;
  font-size: 26rpx;
  color: #8a756e;
  line-height: 1.6;
}
.q-card {
  background: #fff;
  border: 1rpx solid #f0e4dc;
  border-radius: 24rpx;
  padding: 32rpx;
  margin-bottom: 24rpx;
}
.q-title {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: #3d2b28;
}
.q-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #a08a80;
  line-height: 1.5;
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
  border: 1rpx solid #e8d9d0;
  background: #faf5f1;
  font-size: 26rpx;
  color: #6b554e;
  transition: all 0.15s;
}
.option-chip.active {
  background: #8e4553;
  border-color: #8e4553;
  color: #fff;
}
.custom-input {
  margin-top: 20rpx;
  background: #faf5f1;
  border: 1rpx solid #f0e4dc;
  border-radius: 16rpx;
  padding: 16rpx 24rpx;
  font-size: 26rpx;
  color: #3d2b28;
}
.custom-placeholder {
  color: #c4b3ab;
}
.submit-btn {
  margin-top: 40rpx;
  background: #8e4553;
  color: #fff;
  font-size: 32rpx;
  border-radius: 999rpx;
  padding: 24rpx 0;
  border: none;
}
.submit-btn[disabled] {
  background: #dcc9c3;
  color: #fff;
}
.privacy-note {
  display: block;
  text-align: center;
  margin-top: 20rpx;
  font-size: 22rpx;
  color: #b7a49c;
}
</style>
