<script setup lang="ts">
import type { SkinMeta } from '@/api/skin'
/**
 * 肌肤档案页（A-P2，定制方案 §7.3，已从 tabBar 改为普通页；我的页合并卡统一入口）：
 * 分段「AI 测肤 / 测肤记录」。测肤 = 四道单选问卷 + 照片用途授权（拍照/报告仍独立页）；
 * 测肤记录 = SkinRecordList。meta/记录按需加载（首次可见才请求），跨段切换保持状态；
 * 其他页跳转经 storage 标记 skinTab=record 落在记录段（navigateTo 不带 query，沿用 storage 标记）。
 */
import { onLoad, onShareAppMessage, onShareTimeline, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { skinApi } from '@/api/skin'
import AiContentNotice from '@/components/AiContentNotice.vue'
import AppNavBar from '@/components/AppNavBar.vue'
import SkinRecordList from '@/components/SkinRecordList.vue'
import { AI_SKIN_DISCLAIMER } from '@/config/ai-disclaimer'
import { buildSharePath } from '@/utils/referral'
import { ensureSilentLogin, isSilentLoginInflight } from '@/utils/silent-login'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const SKIN_TAB_FLAG = 'skinTab'

const isLoggedIn = ref(false)
const segment = ref<'test' | 'record'>('test')
/** 朋友圈单页模式（scene 1154）：无登录态、页面跳转受限——只显示回小程序轻引导，不跑问卷（v1 不做单页内轻测） */
const isSinglePage = ref(false)
/** 静默登录进行中：等待完成再定 gate，避免分享直达时「去登录」卡闪烁误导 */
const awaitingLogin = ref(false)

const meta = ref<SkinMeta | null>(null)
const metaLoading = ref(false)
/** 拉取失败/功能未开放：内联状态卡（失败不 toast 打扰） */
const metaState = ref<'ok' | 'error' | 'disabled'>('ok')
const answers = ref<Record<string, string>>({})
const consented = ref(false)

const recordsRef = ref<InstanceType<typeof SkinRecordList> | null>(null)

const questions = computed(() => meta.value?.questions ?? [])
/** 每题都有答案且已勾授权才放行 */
const canNext = computed(
  () =>
    questions.value.length > 0 &&
    questions.value.every((q) => answers.value[q.key]) &&
    consented.value,
)

async function loadMeta() {
  if (metaLoading.value || meta.value) return
  metaLoading.value = true
  try {
    const res = await skinApi.getMeta()
    if (!res.data.enabled) {
      metaState.value = 'disabled'
      return
    }
    meta.value = res.data
    metaState.value = 'ok'
  } catch {
    metaState.value = 'error'
  } finally {
    metaLoading.value = false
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

function goLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

function switchSegment(to: 'test' | 'record') {
  if (segment.value === to) return
  segment.value = to
  if (to === 'test') loadMeta()
}

onLoad(() => {
  try {
    isSinglePage.value = uni.getLaunchOptionsSync().scene === 1154
  } catch {
    isSinglePage.value = false
  }
  // #ifdef MP-WEIXIN
  // 显式开启右上角「转发给朋友 / 分享到朋友圈」（部分基础库需 showShareMenu 显式开启）
  uni.showShareMenu({
    withShareTicket: false,
    menus: ['shareAppMessage', 'shareTimeline'],
  })
  // #endif
})

// 分享给好友：入口页通用钩子卡（落地 pages/skin/index，?ref 经 App.onShow 全局捕获）
onShareAppMessage(async () => {
  const path = await buildSharePath('/pages/skin/index')
  return { title: '测测你的肌肤状态', path }
})

// 朋友圈分享（S2）：单页模式打开本页；query 不带推荐码（单页无登录态，v1 不做激励）
onShareTimeline(() => ({ title: '测测你的肌肤状态' }))

onShow(async () => {
  // 分享卡直达时 onLaunch 的静默登录可能尚未完成：等待同一次请求再定 gate，
  // 避免先闪「去登录」又自动变已登录的竞态误导
  if (!uni.getStorageSync('token') && isSilentLoginInflight()) {
    awaitingLogin.value = true
    await ensureSilentLogin()
    awaitingLogin.value = false
  }
  isLoggedIn.value = !!uni.getStorageSync('token')

  // 其他页（报告页/我的页）带标记跳入：落在记录段；已在记录段时刷新列表
  const wasOnRecord = segment.value === 'record'
  if (uni.getStorageSync(SKIN_TAB_FLAG) === 'record') {
    uni.removeStorageSync(SKIN_TAB_FLAG)
    segment.value = 'record'
    if (isLoggedIn.value && wasOnRecord) recordsRef.value?.load()
  }

  // 按需加载：首次进入才请求（不在 setup 里打接口）
  if (isLoggedIn.value) {
    if (segment.value === 'test') loadMeta()
  } else {
    meta.value = null
  }
})
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <view class="page-head">
      <text class="mc-page-title">肌肤档案</text>
      <text class="page-sub">AI 测肤 · 测肤记录</text>
    </view>
    <view class="content">
      <!-- AI 生成内容标识（合规：测肤全流程常驻提示） -->
      <AiContentNotice class="skin-ai-notice" :text="AI_SKIN_DISCLAIMER" />

      <!-- 分段：AI 测肤 | 测肤记录（服务 tab 选中态：品牌紫实底白字） -->
      <view class="seg">
        <view class="seg-item" :class="{ on: segment === 'test' }" @tap="switchSegment('test')">
          <text class="seg-text">AI 测肤</text>
        </view>
        <view class="seg-item" :class="{ on: segment === 'record' }" @tap="switchSegment('record')">
          <text class="seg-text">测肤记录</text>
        </view>
      </view>

      <!-- 朋友圈单页模式（scene 1154）：轻引导回小程序完整体验，不阻塞主流程 -->
      <view v-if="isSinglePage" class="gate-card glass-card">
        <text class="gate-title">你正在朋友圈预览页</text>
        <text class="gate-sub">完整 AI 肌肤测评请在小程序内体验：点击顶部「前往小程序」进入</text>
      </view>

      <!-- 静默登录进行中：等待完成，不闪「去登录」 -->
      <view v-else-if="awaitingLogin" class="gate-card glass-card">
        <text class="gate-title">正在进入…</text>
        <text class="gate-sub">正在为你登录，请稍候</text>
      </view>

      <!-- 未登录：登录引导（问卷与记录均为 JWT 门控端点） -->
      <view v-else-if="!isLoggedIn" class="gate-card glass-card">
        <view class="gate-dot" />
        <text class="gate-title">登录后体验 AI 肌肤测评</text>
        <text class="gate-sub">问卷 + 拍一张素颜照，AI 帮你读懂肌肤状态</text>
        <view class="primary-btn" @tap="goLogin">
          <text class="primary-btn-text">去登录</text>
        </view>
      </view>

      <!-- AI 测肤：问卷 -->
      <template v-else-if="segment === 'test'">
        <view v-if="metaState === 'disabled'" class="state-card glass-card">
          <text class="state-text">测肤功能暂未开放，敬请期待</text>
        </view>
        <view v-else-if="metaState === 'error'" class="state-card glass-card" @tap="loadMeta">
          <text class="state-text">加载失败，请稍后再试</text>
          <view class="primary-btn state-btn">
            <text class="primary-btn-text">点击重试</text>
          </view>
        </view>

        <template v-else-if="meta">
          <view class="hero-card glass-card">
            <view class="stepper-ui">
              <view class="st-item on">
                <view class="st-num"><text>1</text></view>
                <text class="st-label">问卷</text>
              </view>
              <view class="st-line on" />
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
          </view>

          <view class="form-card glass-card">
            <view
              v-for="(q, qi) in questions"
              :key="q.key"
              class="q"
              :class="{ 'q-first': qi === 0 }"
            >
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
              <text class="consent-text"
                >我已阅读并同意：照片仅用于本次肌肤评估，不做其他用途。</text
              >
            </view>
          </view>

          <view class="btn-area">
            <view class="primary-btn" :class="{ disabled: !canNext }" @tap="goPhoto">
              <text class="primary-btn-text">下一步：拍照</text>
            </view>
          </view>
        </template>
      </template>

      <!-- 测肤记录 -->
      <SkinRecordList v-else ref="recordsRef" @start="switchSegment('test')" />
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background: #f6f5f8;
  /* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
  padding-bottom: calc(env(safe-area-inset-bottom) + 240rpx);
}

.page-head {
  display: flex;
  flex-direction: column;
  padding-top: 8rpx;
}

.page-sub {
  padding: 4rpx 32rpx 0;
  font-size: 22rpx;
  color: #8a8a92;
  letter-spacing: 1rpx;
}

.content {
  padding: 16rpx 32rpx 0;
}

.skin-ai-notice {
  margin: 0 0 16rpx;
}

/* 分段控件：白底胶囊组（与服务 tab chips 同语言：选中品牌紫实底白字） */
.seg {
  display: flex;
  gap: 8rpx;
  margin: 0 0 20rpx;
  padding: 8rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 999rpx;
}

.seg-item {
  flex: 1;
  height: 68rpx;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s ease;
}

.seg-item.on {
  background: #6e47b0;
}

.seg-text {
  font-size: 26rpx;
  color: #8a8a92;
  font-weight: 500;
}

.seg-item.on .seg-text {
  color: #ffffff;
  font-weight: 600;
}

/* 登录引导/状态卡：玻璃卡居中 */
.gate-card,
.state-card {
  margin-top: 8rpx;
  padding: 60rpx 40rpx;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 24rpx;
  align-items: center;
}

.gate-dot {
  width: 16rpx;
  height: 16rpx;
  border-radius: 50%;
  background: #b7c85a;
  box-shadow: 0 0 20rpx rgba(183, 200, 90, 0.75);
}

.gate-title,
.state-text {
  color: #2a2a2e;
  font-size: 32rpx;
  font-weight: 700;
  line-height: 1.5;
}

.gate-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
}

.gate-sub {
  color: #8a8a92;
  font-size: 24rpx;
  line-height: 1.6;
}

/* 测肤 hero 卡：三步 stepper + 标题（lilac 渐变芯，呼应我的页肌肤合并卡） */
.hero-card {
  background: linear-gradient(160deg, $mc-lilac-tint 0%, $mc-paper 65%);
  border-color: rgba(210, 194, 232, 0.65);
  padding: 32rpx 32rpx 36rpx;
  margin-bottom: 24rpx;
}

/* 三步 stepper（演示 stepper-ui：圆节点 + 连线，当前步 lime 软底、已完成 lime 实底白勾） */
.stepper-ui {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8rpx 0 24rpx;
  border-bottom: 1rpx solid rgba(42, 42, 46, 0.06);
  margin-bottom: 28rpx;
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
  font-weight: 600;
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
  font-weight: 600;
}

.st-line {
  width: 88rpx;
  height: 4rpx;
  border-radius: 4rpx;
  background: #d2c2e8;
  margin-bottom: 36rpx;

  &.on {
    background: linear-gradient(90deg, #b7c85a, #d2c2e8);
  }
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
  font-size: 24rpx;
  color: #8a8a92;
  line-height: 1.6;
}

/* 问卷卡：玻璃卡内部发丝线分隔各题 */
.form-card {
  padding: 8rpx 32rpx 36rpx;
  margin-bottom: 24rpx;
}

.q {
  margin-top: 36rpx;
  padding-top: 36rpx;
  border-top: 1rpx solid rgba(42, 42, 46, 0.06);
}

.q-first {
  margin-top: 28rpx;
  padding-top: 0;
  border-top: none;
}

.q-label {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  margin-bottom: 16rpx;
  line-height: 1.45;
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
  border: 1.4rpx solid rgba(210, 194, 232, 0.55);
  background: #ffffff;
  color: #2a2a2e;
  font-size: 26rpx;
  border-radius: 999rpx;
  transition: background 0.2s ease;
}

.chip.on {
  background: #efe8f7;
  border-color: #d2c2e8;
  font-weight: 600;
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
  margin-top: 36rpx;
  padding-top: 32rpx;
  border-top: 1rpx solid rgba(42, 42, 46, 0.06);
}

.checkbox {
  flex: none;
  width: 34rpx;
  height: 34rpx;
  margin-top: 2rpx;
  border: 2rpx solid $mc-mute-light;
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
  margin-top: 8rpx;
}

/* 主按钮：黑 pill（--cta，演示 Primary 按钮规格） */
.primary-btn {
  height: 92rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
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

/* 状态卡里的按钮窄一点 */
.gate-card .primary-btn,
.state-card .primary-btn {
  height: 80rpx;
  padding: 0 60rpx;
}

.gate-card .primary-btn-text,
.state-card .primary-btn-text {
  font-size: 28rpx;
}

.state-btn {
  margin-top: 8rpx;
}
</style>
