<script setup lang="ts">
import type { SkinMeta } from '@/api/skin'
/**
 * 测肤 · 第 1 步 问卷（A-P2，定制方案 §7.3）。
 * 四道单选 + 照片用途单独勾选授权；全部答完且勾了授权才能进拍照。
 */
import { computed, ref } from 'vue'
import { skinApi } from '@/api/skin'
import AppNavBar from '@/components/AppNavBar.vue'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#FBF7F4',
  },
})

const meta = ref<SkinMeta | null>(null)
const answers = ref<Record<string, string>>({})
const consented = ref(false)

const questions = computed(() => meta.value?.questions ?? [])
/** 每题都有答案且已勾授权才放行 */
const canNext = computed(
  () =>
    questions.value.length > 0 &&
    questions.value.every((q) => answers.value[q.key]) &&
    consented.value,
)

async function load() {
  try {
    const res = await skinApi.getMeta()
    if (!res.data.enabled) {
      uni.showToast({ title: '测肤功能暂未开放', icon: 'none' })
      setTimeout(() => uni.navigateBack(), 800)
      return
    }
    meta.value = res.data
  } catch {
    uni.showToast({ title: '加载失败，请稍后再试', icon: 'none' })
  }
}

function pick(key: string, option: string) {
  answers.value[key] = option
}

function goPhoto() {
  if (!canNext.value) return
  uni.setStorageSync('skinAnswers', JSON.stringify(answers.value))
  uni.navigateTo({ url: '/pages/skin/photo' })
}

load()
</script>

<template>
  <view class="page-root">
    <AppNavBar title="肌肤测评" />
    <view class="content">
      <view class="steps">
        <text class="step on">1 问卷</text>
        <text class="step">2 拍照</text>
        <text class="step">3 报告</text>
      </view>

      <text class="headline">先认识你的肌肤</text>
      <text class="sub">4 道题，约 1 分钟。答案会和照片一起交给 AI 评估。</text>

      <view v-for="q in questions" :key="q.key" class="q">
        <text class="q-label">{{ q.question }}</text>
        <view class="chips">
          <text
            v-for="opt in q.options"
            :key="opt"
            class="chip"
            :class="{ on: answers[q.key] === opt }"
            @tap="pick(q.key, opt)"
            >{{ opt }}</text
          >
        </view>
      </view>

      <view class="consent" @tap="consented = !consented">
        <view class="checkbox" :class="{ on: consented }">
          <text v-if="consented" class="check-mark">✓</text>
        </view>
        <text class="consent-text">我已阅读并同意：照片仅用于本次肌肤评估，不做其他用途。</text>
      </view>

      <view class="btn-area">
        <view class="primary-btn" :class="{ disabled: !canNext }" @tap="goPhoto">
          <text class="primary-btn-text">下一步：拍照</text>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background: #fbf7f4;
  padding-bottom: 80rpx;
}

.content {
  padding: 8rpx 40rpx 0;
}

.steps {
  display: flex;
  justify-content: center;
  gap: 12rpx;
  margin: 12rpx 0 24rpx;
}

.step {
  font-size: 24rpx;
  color: #8a8278;
  padding: 6rpx 22rpx;
  border-radius: 999rpx;
  background: #f1ece4;
}

.step.on {
  background: #3d2e23;
  color: #f5efe6;
  font-weight: 600;
}

.headline {
  display: block;
  font-size: 44rpx;
  font-weight: 700;
  color: #3d2e23;
}

.sub {
  display: block;
  margin-top: 12rpx;
  font-size: 26rpx;
  color: #8a7a6e;
}

.q {
  margin-top: 36rpx;
}

.q-label {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #3d2e23;
  margin-bottom: 16rpx;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}

.chip {
  border: 1rpx solid #e0d8cc;
  background: #fff;
  color: #3d2e23;
  font-size: 28rpx;
  padding: 14rpx 28rpx;
  border-radius: 999rpx;
}

.chip.on {
  background: #3d2e23;
  color: #f5efe6;
  border-color: #3d2e23;
  font-weight: 600;
}

.consent {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
  margin-top: 44rpx;
}

.checkbox {
  flex: none;
  width: 34rpx;
  height: 34rpx;
  margin-top: 2rpx;
  border: 2rpx solid #cfc6b8;
  border-radius: 10rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.checkbox.on {
  background: #3d2e23;
  border-color: #3d2e23;
}

.check-mark {
  color: #f5efe6;
  font-size: 22rpx;
}

.consent-text {
  font-size: 24rpx;
  color: #8a7a6e;
  line-height: 1.6;
}

.btn-area {
  margin-top: 56rpx;
}

.primary-btn {
  height: 92rpx;
  border-radius: 46rpx;
  background: #b8865f;
  display: flex;
  align-items: center;
  justify-content: center;
}

.primary-btn.disabled {
  opacity: 0.4;
}

.primary-btn-text {
  color: #fff;
  font-size: 32rpx;
  font-weight: 600;
}
</style>
