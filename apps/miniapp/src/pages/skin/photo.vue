<script setup lang="ts">
/**
 * 测肤 · 第 2 步 拍照 + AI 评估（A-P2）。
 * 素颜/自然光/正对镜头三提示；限一张。提交后进入扫描动画，VLM 返回后跳报告页。
 */
import { computed, onUnmounted, ref } from 'vue'
import { skinApi } from '@/api/skin'
import AppNavBar from '@/components/AppNavBar.vue'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#FBF7F4',
  },
})

const photoPath = ref('')
const phase = ref<'pick' | 'analyzing' | 'failed'>('pick')
const failMessage = ref('')
/** 分析阶段轮播文案（VLM 评估约 10-30s，给等待一个可感知的进度） */
const analyzeStep = ref(0)
const ANALYZE_STEPS = ['正在读取照片', '正在评估肤质', '正在生成报告']
let stepTimer: ReturnType<typeof setInterval> | null = null

const canSubmit = computed(() => !!photoPath.value && phase.value === 'pick')

function choose() {
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    sourceType: ['camera', 'album'],
    success: (res) => {
      photoPath.value = res.tempFilePaths[0]
      phase.value = 'pick'
    },
  })
}

function stopStepTimer() {
  if (stepTimer) {
    clearInterval(stepTimer)
    stepTimer = null
  }
}

async function submit() {
  if (!canSubmit.value) return
  const answersRaw = uni.getStorageSync('skinAnswers') as string
  let answers: Record<string, string> = {}
  try {
    answers = JSON.parse(answersRaw || '{}')
  } catch {
    answers = {}
  }
  if (!Object.keys(answers).length) {
    uni.showToast({ title: '问卷答案丢失，请返回重填', icon: 'none' })
    return
  }

  phase.value = 'analyzing'
  analyzeStep.value = 0
  stepTimer = setInterval(() => {
    if (analyzeStep.value < ANALYZE_STEPS.length - 1) analyzeStep.value++
  }, 4000)

  try {
    const report = await skinApi.submitSoftTest(photoPath.value, answers)
    stopStepTimer()
    uni.removeStorageSync('skinAnswers')
    uni.redirectTo({ url: `/pages/skin/report?id=${report.id}` })
  } catch (err) {
    stopStepTimer()
    phase.value = 'failed'
    failMessage.value =
      (err as { message?: string })?.message || '评估失败，请换一张光线更好的照片再试'
  }
}

function retry() {
  phase.value = 'pick'
  failMessage.value = ''
}

onUnmounted(stopStepTimer)
</script>

<template>
  <view class="page-root">
    <AppNavBar title="肌肤测评" />
    <view class="content">
      <view class="steps">
        <text class="step">1 问卷</text>
        <text class="step on">2 拍照</text>
        <text class="step">3 报告</text>
      </view>

      <!-- 取景 / 预览区 -->
      <view class="viewfinder" :class="{ analyzing: phase === 'analyzing' }">
        <view v-if="!photoPath" class="vf-placeholder">
          <text class="vf-icon">📷</text>
          <text class="vf-hint">将面部对准镜头</text>
        </view>
        <image v-else class="vf-face" :src="photoPath" mode="aspectFill" />
        <!-- 扫描线动画 -->
        <view v-if="phase === 'analyzing'" class="scan-box">
          <view class="scan-line" />
          <text class="scan-step">{{ ANALYZE_STEPS[analyzeStep] }}…</text>
        </view>
        <!-- 人脸框角标 -->
        <view v-if="photoPath" class="corner tl" /><view v-if="photoPath" class="corner tr" />
        <view v-if="photoPath" class="corner bl" /><view v-if="photoPath" class="corner br" />
      </view>

      <view class="tips">
        <text class="tip">素颜</text>
        <text class="tip">自然光</text>
        <text class="tip">正对镜头</text>
      </view>

      <text class="privacy">照片只用于这次评估，可随时删除。</text>

      <view v-if="phase === 'failed'" class="fail-card">
        <text class="fail-text">{{ failMessage }}</text>
      </view>

      <view class="btn-area">
        <view v-if="phase === 'pick'" class="primary-btn" @tap="choose">
          <text class="primary-btn-text">{{ photoPath ? '重拍' : '拍一张' }}</text>
        </view>
        <view v-if="phase === 'pick' && photoPath" class="primary-btn submit-btn" @tap="submit">
          <text class="primary-btn-text">拍好了，开始分析</text>
        </view>
        <view v-if="phase === 'analyzing'" class="primary-btn disabled">
          <text class="primary-btn-text">AI 评估中，约需十几秒…</text>
        </view>
        <view v-if="phase === 'failed'" class="primary-btn" @tap="retry">
          <text class="primary-btn-text">重新拍摄</text>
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

.viewfinder {
  position: relative;
  width: 100%;
  aspect-ratio: 300 / 330;
  border-radius: 40rpx;
  overflow: hidden;
  background:
    radial-gradient(62% 50% at 50% 40%, #8e6350 0%, rgba(142, 99, 80, 0) 70%),
    radial-gradient(120% 90% at 50% 50%, #3a2821 0%, #1a1411 70%, #0f0c0b 100%);
}

.vf-placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
}

.vf-icon {
  font-size: 88rpx;
  opacity: 0.7;
}

.vf-hint {
  color: rgba(245, 239, 230, 0.75);
  font-size: 26rpx;
}

.vf-face {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.corner {
  position: absolute;
  width: 44rpx;
  height: 44rpx;
  border-color: rgba(245, 239, 230, 0.85);
  border-style: solid;
  border-width: 0;
}

.corner.tl {
  left: 28rpx;
  top: 28rpx;
  border-left-width: 5rpx;
  border-top-width: 5rpx;
  border-top-left-radius: 16rpx;
}

.corner.tr {
  right: 28rpx;
  top: 28rpx;
  border-right-width: 5rpx;
  border-top-width: 5rpx;
  border-top-right-radius: 16rpx;
}

.corner.bl {
  left: 28rpx;
  bottom: 28rpx;
  border-left-width: 5rpx;
  border-bottom-width: 5rpx;
  border-bottom-left-radius: 16rpx;
}

.corner.br {
  right: 28rpx;
  bottom: 28rpx;
  border-right-width: 5rpx;
  border-bottom-width: 5rpx;
  border-bottom-right-radius: 16rpx;
}

.scan-box {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.scan-line {
  position: absolute;
  left: 8%;
  right: 8%;
  height: 4rpx;
  border-radius: 4rpx;
  background: linear-gradient(
    90deg,
    transparent,
    #e08a63 20%,
    #ffd1ae 50%,
    #e08a63 80%,
    transparent
  );
  box-shadow: 0 0 36rpx 6rpx rgba(224, 138, 99, 0.55);
  animation: scan 2.2s ease-in-out infinite alternate;
}

@keyframes scan {
  from {
    top: 12%;
  }
  to {
    top: 84%;
  }
}

.scan-step {
  position: absolute;
  left: 50%;
  top: 28rpx;
  transform: translateX(-50%);
  white-space: nowrap;
  font-size: 24rpx;
  color: #f5efe6;
  background: rgba(20, 17, 16, 0.7);
  border: 1rpx solid rgba(245, 239, 230, 0.2);
  padding: 8rpx 22rpx;
  border-radius: 999rpx;
}

.tips {
  display: flex;
  justify-content: center;
  gap: 20rpx;
  margin-top: 28rpx;
}

.tip {
  font-size: 24rpx;
  color: #8a7a6e;
  background: #f1ece4;
  padding: 8rpx 24rpx;
  border-radius: 999rpx;
}

.privacy {
  display: block;
  text-align: center;
  margin-top: 20rpx;
  font-size: 24rpx;
  color: #b5a99e;
}

.fail-card {
  margin-top: 28rpx;
  background: #fdeeea;
  border-radius: 20rpx;
  padding: 28rpx 32rpx;
}

.fail-text {
  color: #b95b33;
  font-size: 26rpx;
  line-height: 1.6;
}

.btn-area {
  margin-top: 44rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.primary-btn {
  height: 92rpx;
  border-radius: 46rpx;
  background: #b8865f;
  display: flex;
  align-items: center;
  justify-content: center;
}

.primary-btn.submit-btn {
  background: #3d2e23;
}

.primary-btn.disabled {
  opacity: 0.6;
}

.primary-btn-text {
  color: #fff;
  font-size: 32rpx;
  font-weight: 600;
}
</style>
