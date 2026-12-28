<script setup lang="ts">
/**
 * 测肤 · 第 2 步 拍照 + AI 评估（A-P2）。
 * 素颜/自然光/正对镜头三提示；限一张。提交后进入扫描动画，VLM 返回后跳报告页。
 */
import { computed, onUnmounted, ref } from 'vue'
import { skinApi } from '@/api/skin'
import AiContentNotice from '@/components/AiContentNotice.vue'
import AppNavBar from '@/components/AppNavBar.vue'
import { AI_SKIN_DISCLAIMER } from '@/config/ai-disclaimer'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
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
    <AppNavBar />
    <text class="mc-page-title">肌肤测评</text>
    <view class="content">
      <!-- AI 生成内容标识（合规：拍照/评估全程常驻，空态也不隐藏） -->
      <AiContentNotice class="skin-ai-notice" :text="AI_SKIN_DISCLAIMER" />

      <view class="stepper-ui">
        <view class="st-item done">
          <view class="st-num"><text class="st-check">✓</text></view>
          <text class="st-label">问卷</text>
        </view>
        <view class="st-line done" />
        <view class="st-item on">
          <view class="st-num"><text>2</text></view>
          <text class="st-label">拍照</text>
        </view>
        <view class="st-line" />
        <view class="st-item">
          <view class="st-num"><text>3</text></view>
          <text class="st-label">报告</text>
        </view>
      </view>

      <!-- 取景 / 预览区 -->
      <view class="viewfinder" :class="{ analyzing: phase === 'analyzing' }">
        <!-- 未拍照：人脸对齐轮廓（演示 vf guide，虚线头肩轮廓） -->
        <view v-if="!photoPath" class="vf-guide">
          <view class="guide-head" />
          <view class="guide-shoulder" />
        </view>
        <image v-else class="vf-face" :src="photoPath" mode="aspectFill" />
        <!-- 扫描线动画 -->
        <view v-if="phase === 'analyzing'" class="scan-box">
          <view class="scan-line" />
          <text class="scan-step">{{ ANALYZE_STEPS[analyzeStep] }}…</text>
        </view>
        <!-- 人脸框角标 -->
        <view class="corners">
          <view class="corner tl" /><view class="corner tr" /> <view class="corner bl" /><view
            class="corner br"
          />
        </view>
        <view v-if="!photoPath" class="vf-hint-pill">
          <text>将面部对准轮廓</text>
        </view>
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
  background: #f6f5f8;
  padding-bottom: 80rpx;
}

.content {
  padding: 8rpx 40rpx 0;
}

.skin-ai-notice {
  margin: 8rpx 0 16rpx;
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

.st-check {
  color: #ffffff;
  font-size: 24rpx;
  line-height: 1;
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

.viewfinder {
  position: relative;
  width: 100%;
  aspect-ratio: 300 / 330;
  border-radius: 40rpx;
  overflow: hidden;
  background:
    radial-gradient(58% 46% at 50% 34%, #efe8f7 0%, rgba(239, 232, 247, 0) 72%),
    linear-gradient(180deg, $mc-surface-soft, $mc-bg);
}

/* 人脸对齐轮廓：头椭圆 + 肩椭圆（下沿出框被裁，呈头肩轮廓；纯 CSS，两端通用） */
.vf-guide {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.guide-head {
  position: absolute;
  left: 30%;
  top: 14%;
  width: 40%;
  height: 38%;
  border: 3rpx dashed rgba(110, 71, 176, 0.45);
  border-radius: 50%;
}

.guide-shoulder {
  position: absolute;
  left: 15%;
  top: 52%;
  width: 70%;
  height: 44%;
  border: 3rpx dashed rgba(110, 71, 176, 0.3);
  border-radius: 50%;
}

/* 提示 pill（演示 vf .hint：黑底半透明白字） */
.vf-hint-pill {
  position: absolute;
  left: 50%;
  bottom: 36rpx;
  transform: translateX(-50%);
  background: rgba(28, 28, 34, 0.72);
  color: #ffffff;
  font-size: 22rpx;
  letter-spacing: 1rpx;
  padding: 12rpx 20rpx;
  border-radius: 999rpx;
  white-space: nowrap;
}

.vf-face {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.corners {
  position: absolute;
  inset: 20rpx;
  pointer-events: none;
}

.corner {
  position: absolute;
  width: 44rpx;
  height: 44rpx;
  border-color: rgba(110, 71, 176, 0.55);
  border-style: solid;
  border-width: 0;
}

.corner.tl {
  left: 0;
  top: 0;
  border-left-width: 5rpx;
  border-top-width: 5rpx;
  border-top-left-radius: 16rpx;
}

.corner.tr {
  right: 0;
  top: 0;
  border-right-width: 5rpx;
  border-top-width: 5rpx;
  border-top-right-radius: 16rpx;
}

.corner.bl {
  left: 0;
  bottom: 0;
  border-left-width: 5rpx;
  border-bottom-width: 5rpx;
  border-bottom-left-radius: 16rpx;
}

.corner.br {
  right: 0;
  bottom: 0;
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
    #8b64c4 20%,
    #ffffff 50%,
    #b7c85a 80%,
    transparent
  );
  box-shadow: 0 0 36rpx 6rpx rgba(110, 71, 176, 0.35);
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
  color: #ffffff;
  background: rgba(28, 28, 34, 0.7);
  border: 1rpx solid rgba(255, 255, 255, 0.2);
  padding: 8rpx 22rpx;
  border-radius: 999rpx;
}

/* 拍摄提示（演示 photo-chips：lime 软底小 pill） */
.tips {
  display: flex;
  justify-content: center;
  gap: 16rpx;
  margin-top: 28rpx;
}

.tip {
  font-size: 22rpx;
  font-weight: 500;
  color: #2a2a2e;
  background: #e8edc8;
  padding: 6rpx 20rpx;
  border-radius: 999rpx;
}

.privacy {
  display: block;
  text-align: center;
  margin-top: 20rpx;
  font-size: 22rpx;
  color: #8a8a92;
}

.fail-card {
  margin-top: 28rpx;
  background: #efe8f7;
  border-radius: 20rpx;
  padding: 28rpx 32rpx;
}

.fail-text {
  color: #6e47b0;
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
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
}

.primary-btn.submit-btn {
  background: #1c1c22;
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
