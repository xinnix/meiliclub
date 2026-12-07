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
    backgroundColor: '#F6F5F8',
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
      <view class="stepper-ui">
        <view class="st-item on">
          <view class="st-num"><text>1</text></view>
          <text class="st-label">问卷</text>
        </view>
        <view class="st-line" />
        <view class="st-item">
          <view class="st-num"><text>2</text></view>
          <text class="st-label">拍照</text>
        </view>
        <view class="st-line" />
        <view class="st-item">
          <view class="st-num"><text>3</text></view>
          <text class="st-label">报告</text>
        </view>
      </view>

      <text class="headline">先认识你的肌肤</text>
      <text class="sub">4 道题，约 1 分钟。答案会和照片一起交给 AI 评估。</text>

      <view v-for="q in questions" :key="q.key" class="q">
        <text class="q-label">{{ q.question }}</text>
        <view class="chips">
          <view
            v-for="opt in q.options"
            :key="opt"
            class="chip"
            :class="{ on: answers[q.key] === opt }"
            @tap="pick(q.key, opt)"
          >
            <view class="tick"><text class="tick-mark">✓</text></view>
            <text class="chip-text">{{ opt }}</text>
          </view>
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
  background: #f6f5f8;
  padding-bottom: 80rpx;
}

.content {
  padding: 8rpx 40rpx 0;
}

/* 三步 stepper（演示 stepper-ui：圆节点 + 连线，当前步 lime 软底、已完成 lime 实底白勾） */
.stepper-ui {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16rpx 0 8rpx;
}

.st-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10rpx;
  width: 128rpx;
}

.st-num {
  width: 56rpx;
  height: 56rpx;
  border-radius: 28rpx;
  border: 3rpx solid #d2c2e8;
  background: #f6f5f8;
  color: #5c5c64;
  font-size: 26rpx;
  font-weight: 500;
  display: flex;
  align-items: center;
  justify-content: center;
}

.st-item.on .st-num {
  border-color: #b7c85a;
  background: #e8edc8;
  color: #2a2a2e;
}

.st-item.done .st-num {
  border-color: #b7c85a;
  background: #b7c85a;
  color: #ffffff;
}

.st-label {
  font-size: 22rpx;
  color: #8a8a92;
}

.st-item.on .st-label {
  color: #2a2a2e;
  font-weight: 500;
}

.st-line {
  width: 88rpx;
  height: 4rpx;
  border-radius: 4rpx;
  background: #d2c2e8;
  margin-bottom: 36rpx;
}

.st-line.done {
  background: linear-gradient(90deg, #b7c85a, #d2c2e8);
}

.headline {
  display: block;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 44rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 2rpx;
}

.sub {
  display: block;
  margin-top: 12rpx;
  font-size: 26rpx;
  color: #8a8a92;
}

.q {
  margin-top: 36rpx;
}

.q-label {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  margin-bottom: 16rpx;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}

/* 选项 chip（演示 Choice Chip）：白底 lilac 描边；选中 lilac 底 + 紫勾 + 加粗 */
.chip {
  display: inline-flex;
  align-items: center;
  gap: 10rpx;
  height: 64rpx;
  padding: 0 24rpx 0 20rpx;
  border: 1.4rpx solid rgba(210, 194, 232, 0.5);
  background: #ffffff;
  color: #2a2a2e;
  font-size: 26rpx;
  border-radius: 999rpx;
}

.chip.on {
  background: #efe8f7;
  border-color: #d2c2e8;
  font-weight: 500;
}

.tick {
  display: none;
  width: 28rpx;
  height: 28rpx;
  border-radius: 14rpx;
  background: #6e47b0;
  align-items: center;
  justify-content: center;
}

.chip.on .tick {
  display: flex;
}

.tick-mark {
  color: #ffffff;
  font-size: 18rpx;
  line-height: 1;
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
  border: 2rpx solid #c9c5d1;
  border-radius: 10rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.checkbox.on {
  background: #6e47b0;
  border-color: #6e47b0;
}

.check-mark {
  color: #ffffff;
  font-size: 22rpx;
}

.consent-text {
  font-size: 24rpx;
  color: #8a8a92;
  line-height: 1.6;
}

.btn-area {
  margin-top: 56rpx;
}

/* 主按钮：黑 pill（--cta，演示 Primary 按钮规格） */
.primary-btn {
  height: 92rpx;
  border-radius: 999rpx;
  background: #1c1c22;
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
  letter-spacing: 2rpx;
}
</style>
