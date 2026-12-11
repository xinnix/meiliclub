<script setup lang="ts">
import type { ClaimOutcome, ClaimOutcomeBinding, VerifyResult } from '@/api/itemcode'
/**
 * 验真 + 领取页（A-P1，定制方案 §7.4 第 3/4 条）。
 * 验真匿名可看（正品信息、批次、检测报告、可领积分、不可领原因）；
 * 领取走 D14 门槛（登录 + 已授权手机号）。核销响应 PENDING 时轮询
 * claimOutcome（「稍后到账」），FAILED 时展示中台冲突原因。
 * B2 挂点②：领取成功态消费 outcome.binding（W2 并行落地，无字段=不渲染）——
 * 新绑店未绑美容师 → 下方引导卡（本次会话可跳过）；绑店 → inline 小字提示。
 */
import { onLoad, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { authApi } from '@/api/auth'
import { CLAIM_FAIL_TEXT, itemcodeApi } from '@/api/itemcode'
import AppNavBar from '@/components/AppNavBar.vue'
import { BEAUTICIAN_GUIDE_HEADLINE } from '@/components/beautician-guide'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const PENDING_POLL_INTERVAL_MS = 3000
const PENDING_POLL_MAX = 20

const code = ref('')
const loading = ref(true)
const loadError = ref('')
const result = ref<VerifyResult | null>(null)

/** 可领积分：商城计算（售价 × 类别/默认倍率）优先；无法计算时回退中台数额（与入账兜底口径一致） */
const displayPoints = computed(() => result.value?.mallBuyPoints ?? result.value?.buyPoint ?? 0)

type ClaimPhase = 'idle' | 'claiming' | 'posted' | 'pending' | 'failed'
const claimPhase = ref<ClaimPhase>('idle')
/** 门槛检查进行中（refreshProfile 异步期间防双击重复进入登录/领取流程） */
const gateBusy = ref(false)
const claimedPoints = ref(0)
const claimFailReason = ref('')
const claimRequestId = ref('')

/** 扫码绑店结果（ClaimOutcome.binding；后端未落地时 undefined → 不渲染） */
const claimBinding = ref<ClaimOutcomeBinding | null>(null)
/** 引导卡关闭只影响本次会话（不落频控） */
const verifyGuideDismissed = ref(false)

/** 本次领取新绑了门店（changed && storeId）→ 成功态下 inline 提示 + 未绑美容师时引导卡 */
const claimBoundStore = computed(() => {
  const b = claimBinding.value
  return !!(b?.changed && b.storeId)
})
const boundStoreName = computed(() => claimBinding.value?.storeName || '')
const showVerifyGuide = computed(
  () => claimBoundStore.value && !claimBinding.value?.storeStaffId && !verifyGuideDismissed.value,
)
let pollTimer: ReturnType<typeof setTimeout> | null = null
let pollCount = 0

const isLoggedIn = () => !!uni.getStorageSync('token')
function hasPhone() {
  const stored = uni.getStorageSync('userInfo') as { phone?: string } | string
  return !!(stored && typeof stored === 'object' && stored.phone)
}

/** 本页带码路径：登录页 redirect 参数用（栈空时 reLaunch 兜底重定向目标） */
function verifyUrl() {
  return `/pages/scan/verify?code=${encodeURIComponent(code.value)}`
}

/** 已登录时静默刷新用户资料：phone 以后端为准（storage 可能陈旧，如他端已绑手机号） */
async function refreshProfile() {
  if (!isLoggedIn()) return
  try {
    const res = await authApi.getProfile(true)
    uni.setStorageSync('userInfo', res.data)
  } catch {
    // 静默失败，保留 storage 现值
  }
}

async function loadVerify(codeSegment: string) {
  loading.value = true
  loadError.value = ''
  try {
    const res = await itemcodeApi.verify(codeSegment)
    result.value = res.data
    // 记录最近一次验真的所在渠道：绑定能力（A-P3）落地前，「我的」页门店展示位
    // 以此为数据源（设备本地 storage，换设备不跟随）
    if (res.data.currentDealerName) {
      uni.setStorageSync('scan_last_store', {
        dealerName: res.data.currentDealerName,
        productName: res.data.productName || '',
        verifyTime: res.data.verifyTime || '',
      })
    }
  } catch (error: any) {
    loadError.value = error?.message || '验真失败，请稍后重试'
  } finally {
    loading.value = false
    // 验真结果到达晚于 onShow（reLaunch 冷启动路径）：此时补一次 resume 检查
    void tryResumeClaim()
  }
}

/**
 * 恢复领取（登录/绑手机回来后）：phone 以后端为准刷新，绑定成功才自动领取，
 * 未绑则保留标志，绑定完成回到本页时再次触发。
 * onShow 与 loadVerify 完成后都会调用——reLaunch 冷启动路径 onLoad 先于
 * 验真结果到达，仅靠 onShow 会漏掉 resume 检查。
 */
async function tryResumeClaim() {
  if (claimPhase.value !== 'idle') return
  const resume = uni.getStorageSync('scan_pending_resume')
  if (!resume || !code.value || !isLoggedIn() || !result.value?.canClaim) return
  await refreshProfile()
  if (!hasPhone()) return
  uni.removeStorageSync('scan_pending_resume')
  void doClaim()
}

onShow(() => {
  // 冷启动恢复：从启动直接进入本页且 onLoad 未拿到参数时，用 storage 的码段
  const pending = uni.getStorageSync('scan_pending_code') as string | ''
  if (!code.value && pending) {
    code.value = pending
    void loadVerify(pending)
    return
  }
  // 登录/绑手机回来后恢复领取（onClaimTap 跳登录前置了 resume 标志）
  void tryResumeClaim()
})

onLoad((options) => {
  const fromQuery = (options as Record<string, string> | undefined)?.code
  const pending = uni.getStorageSync('scan_pending_code') as string | ''
  code.value = fromQuery ? decodeURIComponent(fromQuery) : pending || ''
  if (!code.value) {
    loadError.value = '缺少产品码参数'
    loading.value = false
    return
  }
  uni.setStorageSync('scan_pending_code', code.value)
  void loadVerify(code.value)
})

/**
 * 领取门槛（D14）：未登录 → 登录页（带 redirect，登录后回本页恢复领取）；
 * 已登录无手机号 → 登录页直达绑定步骤（bindPhone=1），不再重复微信登录。
 */
async function onClaimTap() {
  if (gateBusy.value || claimPhase.value === 'claiming' || claimPhase.value === 'pending') return
  gateBusy.value = true
  try {
    await refreshProfile()
    const target = `/pages/login?redirect=${encodeURIComponent(verifyUrl())}`
    if (!isLoggedIn()) {
      uni.setStorageSync('scan_pending_resume', '1')
      uni.navigateTo({ url: target })
      return
    }
    if (!hasPhone()) {
      uni.setStorageSync('scan_pending_resume', '1')
      uni.navigateTo({ url: `${target}&bindPhone=1` })
      return
    }
    void doClaim()
  } finally {
    gateBusy.value = false
  }
}

async function doClaim() {
  if (claimPhase.value === 'claiming' || claimPhase.value === 'pending') return
  claimPhase.value = 'claiming'
  claimFailReason.value = ''
  try {
    const res = await itemcodeApi.claim(code.value)
    applyOutcome(res.data)
  } catch (error: any) {
    claimPhase.value = 'failed'
    claimFailReason.value = error?.message || '领取失败，请稍后重试'
  }
}

function applyOutcome(outcome: ClaimOutcome) {
  claimRequestId.value = outcome.claimRequestId || ''
  claimBinding.value = outcome.binding ?? null
  if (outcome.status === 'POSTED') {
    claimedPoints.value = outcome.points ?? 0
    claimPhase.value = 'posted'
    uni.setStorageSync('scan_pending_code', '') // 终态，清 pending 防重复恢复
  } else if (outcome.status === 'PENDING') {
    claimPhase.value = 'pending'
    pollCount = 0
    schedulePoll()
  } else {
    claimPhase.value = 'failed'
    claimFailReason.value = CLAIM_FAIL_TEXT[outcome.reason || ''] || outcome.reason || '领取失败'
    uni.setStorageSync('scan_pending_code', '')
  }
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = setTimeout(async () => {
    pollCount++
    if (pollCount > PENDING_POLL_MAX) {
      // 轮询超时：停留在「处理中」文案，由补发任务兜底，用户稍后可在积分明细里看到
      return
    }
    if (!claimRequestId.value) return
    try {
      const res = await itemcodeApi.claimOutcome(claimRequestId.value)
      if (res.data.status !== 'PENDING') {
        applyOutcome(res.data)
        return
      }
    } catch {
      // 轮询失败不中断，继续下一轮
    }
    schedulePoll()
  }, PENDING_POLL_INTERVAL_MS)
}

function previewReports() {
  const urls = result.value?.inspectionReports ?? []
  if (urls.length > 0) {
    uni.previewImage({ urls })
  }
}

function goPoints() {
  uni.navigateTo({ url: '/pages/points/index' })
}

/** 领完积分顺势邀请测肤（定制方案 §7.3：测肤是扫码领积分后的下一步）；开关关闭由测肤页自行兜底 */
function goSkin() {
  // 测肤页已是 tabBar 页，navigateTo 会报错，走 switchTab
  uni.switchTab({ url: '/pages/skin/index' })
}

/** 引导去「我的门店」选美容师（活码长按识别在 bound 页，本页无活码数据源） */
function goBound() {
  uni.navigateTo({ url: '/pages/store/bound' })
}

function failText(raw: string) {
  return CLAIM_FAIL_TEXT[raw] || raw
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">扫码验真</text>

    <!-- 加载中 -->
    <view v-if="loading" class="center-wrap">
      <text class="muted-text">正在验真…</text>
    </view>

    <!-- 验真失败 -->
    <view v-else-if="loadError" class="hint-card">
      <text class="hint-title">验真失败</text>
      <text class="hint-text">{{ loadError }}</text>
    </view>

    <!-- 验真结果 -->
    <view v-else-if="result" class="result-wrap">
      <view class="verify-card">
        <!-- 正品印章（演示 seal：玻璃球 + lime 刻度环 + 紫勾，居中 hero） -->
        <view class="seal-hero">
          <view class="seal">
            <view class="seal-ring" />
            <view class="seal-lilac" />
            <view class="seal-shine" />
            <view class="seal-core">
              <view class="seal-check" />
            </view>
          </view>
          <text class="verify-ok">验真通过</text>
          <text class="verify-time">罗丽芬官方正品 · 验于 {{ result.verifyTime }}</text>
        </view>
        <text class="product-name">{{ result.productName || '罗丽芬产品' }}</text>
        <view class="meta-list">
          <view v-if="result.batchNo" class="meta-row">
            <text class="meta-label">批次</text>
            <text class="meta-value">{{ result.batchNo }}</text>
          </view>
          <view v-if="result.currentDealerName" class="meta-row">
            <text class="meta-label">所在渠道</text>
            <text class="meta-value">{{ result.currentDealerName }}</text>
          </view>
          <view class="meta-row">
            <text class="meta-label">可领积分</text>
            <text class="meta-value highlight">{{ displayPoints }}</text>
          </view>
        </view>
        <view v-if="result.inspectionReports.length > 0" class="report-row" @tap="previewReports">
          <text class="report-text"
            >📎 查看批次检测报告（{{ result.inspectionReports.length }} 份）</text
          >
        </view>
      </view>

      <!-- 不可领取 -->
      <view v-if="!result.canClaim" class="hint-card">
        <text class="hint-title">暂不可领取</text>
        <text class="hint-text">{{ result.claimBlockReason || '该码当前状态不支持领取' }}</text>
      </view>

      <!-- 领取交互 -->
      <template v-else>
        <!-- 成功（演示 claimed-hero：渐变积分环 + 大数字）+ B2 挂点②绑店提示与引导 -->
        <template v-if="claimPhase === 'posted'">
          <view class="hint-card posted-card">
            <view class="posted-ring">
              <view class="posted-ring-hole">
                <text class="posted-points">+{{ claimedPoints }}</text>
              </view>
            </view>
            <text class="posted-label">积分已到账</text>
            <view class="primary-btn" @tap="goPoints">
              <text class="primary-btn-text">查看我的积分</text>
            </view>
            <text class="skin-cta" @tap="goSkin">花 3 分钟测个肤，看看你的肌肤报告 →</text>
          </view>

          <!-- 绑店 inline 小字提示（不 toast 打扰） -->
          <text v-if="claimBoundStore && boundStoreName" class="binding-line"
            >已为你绑定门店 {{ boundStoreName }}</text
          >

          <!-- 扫码绑店引导卡（未绑美容师才渲染；关闭只影响本次会话） -->
          <view v-if="showVerifyGuide" class="verify-guide">
            <view class="vg-close" @tap="verifyGuideDismissed = true">
              <text class="vg-close-text">✕</text>
            </view>
            <text class="vg-title">{{ BEAUTICIAN_GUIDE_HEADLINE }}</text>
            <view class="primary-btn" @tap="goBound">
              <text class="primary-btn-text">去我的门店选美容师</text>
            </view>
          </view>
        </template>

        <!-- 处理中（PENDING / 轮询中） -->
        <view v-else-if="claimPhase === 'pending' || claimPhase === 'claiming'" class="hint-card">
          <text class="hint-title">{{
            claimPhase === 'claiming' ? '正在领取…' : '积分到账处理中'
          }}</text>
          <text class="hint-text">{{
            claimPhase === 'claiming' ? '请稍候' : '核销已确认，积分正在入账，稍后自动到账'
          }}</text>
        </view>

        <!-- 失败 -->
        <view v-else-if="claimPhase === 'failed'" class="hint-card">
          <text class="hint-title">领取失败</text>
          <text class="hint-text">{{ failText(claimFailReason) }}</text>
          <view class="primary-btn" @tap="onClaimTap">
            <text class="primary-btn-text">重新领取</text>
          </view>
        </view>

        <!-- 待领取 -->
        <view v-else class="claim-cta">
          <text class="cta-hint">{{
            isLoggedIn() ? (hasPhone() ? '' : '绑定手机号后即可领取') : '登录并绑定手机号后即可领取'
          }}</text>
          <view class="primary-btn" @tap="onClaimTap">
            <text class="primary-btn-text">立即领取 {{ displayPoints }} 积分</text>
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
  padding-bottom: 60rpx;
}

.center-wrap {
  display: flex;
  justify-content: center;
  padding: 200rpx 0;
}

.muted-text {
  color: #8a8a92;
  font-size: 28rpx;
}

.result-wrap {
  padding: 24rpx 32rpx;
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

/* 验真卡：玻璃卡（白 92% + lilac 细边 + 紫灰投影） */
.verify-card {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 40rpx;
  box-shadow: 0 16rpx 40rpx rgba(79, 61, 120, 0.07);
  padding: 40rpx;
}

/* 正品印章：lilac 底 + 紫双环 + 白对勾（演示 verify seal 的 CSS 简化版） */
.seal-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  padding: 16rpx 0 24rpx;
}

/* 玻璃球印章（演示 seal-glass：径向渐变珠 + 白描边 + 绿光晕） */
.seal {
  position: relative;
  width: 240rpx;
  height: 240rpx;
  border-radius: 50%;
  background: radial-gradient(circle at 44% 36%, #f6f4f0 0%, #e6e3df 55%, #d0cec0 100%);
  box-shadow:
    0 0 0 2rpx rgba(255, 255, 255, 0.7),
    0 0 90rpx 10rpx rgba(232, 237, 200, 0.5),
    0 0 50rpx rgba(239, 232, 247, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 12rpx;
}

/* lime 刻度环（虚线圆环） */
.seal-ring {
  position: absolute;
  inset: 16rpx;
  border-radius: 50%;
  border: 3rpx dashed #b7c85a;
}

/* lilac 细环 */
.seal-lilac {
  position: absolute;
  inset: 34rpx;
  border-radius: 50%;
  border: 1rpx solid rgba(210, 194, 232, 0.9);
}

/* 高光 */
.seal-shine {
  position: absolute;
  left: 30%;
  top: 22%;
  width: 56rpx;
  height: 40rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.38);
}

/* 中心 lime 核 */
.seal-core {
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  background: radial-gradient(circle at 40% 32%, #fbfbef 0%, #f0f3db 48%, #e8edc8 100%);
  display: flex;
  align-items: center;
  justify-content: center;
}

/* CSS 对勾：旋转 45° 的 L 形边框 */
.seal-check {
  width: 30rpx;
  height: 16rpx;
  border-left: 5rpx solid #6e47b0;
  border-bottom: 5rpx solid #6e47b0;
  transform: rotate(-45deg) translateY(-3rpx);
}

.verify-ok {
  color: #2a2a2e;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 46rpx;
  font-weight: 700;
  letter-spacing: 4rpx;
}

.verify-time {
  color: #8a8a92;
  font-size: 24rpx;
}

.product-name {
  display: block;
  font-size: 38rpx;
  font-weight: 600;
  color: #2a2a2e;
  margin-bottom: 28rpx;
}

.meta-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.meta-row {
  display: flex;
  justify-content: space-between;
}

.meta-label {
  color: #8a8a92;
  font-size: 28rpx;
}

.meta-value {
  color: #2a2a2e;
  font-size: 28rpx;
}

/* 可领积分：青柠「收益」语义强调 */
.meta-value.highlight {
  color: #6b7a2a;
  font-weight: 700;
}

.report-row {
  margin-top: 28rpx;
  padding-top: 24rpx;
  border-top: 1rpx solid #e6e6ec;
}

.report-text {
  color: #6e47b0;
  font-size: 26rpx;
}

.hint-card {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 40rpx;
  padding: 40rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.hint-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.hint-text {
  font-size: 28rpx;
  color: #8a8a92;
  line-height: 1.6;
}

/* 积分到账卡：浅柠底（收益语义）+ serif 大数字 */
.posted-card {
  align-items: center;
  padding: 56rpx 40rpx;
  background: linear-gradient(180deg, #f2f4e0, #e8edc8);
  border-color: rgba(163, 178, 82, 0.5);
}

/* 积分环（演示 claimed ring：lime→紫 渐变弧，留浅紫余量） */
.posted-ring {
  width: 260rpx;
  height: 260rpx;
  border-radius: 50%;
  background: conic-gradient(#b7c85a 0deg, #6e47b0 250deg, #efe8f7 250deg 360deg);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 20rpx;
}

.posted-ring-hole {
  width: 208rpx;
  height: 208rpx;
  border-radius: 50%;
  background: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
}

.posted-points {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 76rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.1;
}

.posted-label {
  font-size: 28rpx;
  color: #7a8328;
}

.skin-cta {
  margin-top: 8rpx;
  font-size: 26rpx;
  color: #6e47b0;
  font-weight: 600;
}

/* 绑店 inline 小字提示（B2 挂点②） */
.binding-line {
  font-size: 24rpx;
  color: #8a8a92;
  text-align: center;
}

/* 扫码绑店引导卡（B2 挂点②）：lilac 渐变，与 bound 页高亮卡同材质 */
.verify-guide {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24rpx;
  padding: 36rpx 40rpx;
  background: linear-gradient(160deg, #f3ecfa 0%, #efe8f7 45%, #e9ddf6 100%);
  border: 1rpx solid rgba(110, 71, 176, 0.35);
  border-radius: 40rpx;
  box-shadow: 0 16rpx 40rpx rgba(110, 71, 176, 0.12);
}

.vg-close {
  position: absolute;
  top: 16rpx;
  right: 20rpx;
  width: 48rpx;
  height: 48rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.5;
  }
}

.vg-close-text {
  font-size: 28rpx;
  line-height: 1;
  color: #8a8a92;
}

.vg-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: #57368e;
  padding: 0 48rpx;
  text-align: center;
  line-height: 1.5;
}

.claim-cta {
  padding: 16rpx 0;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.cta-hint {
  font-size: 26rpx;
  color: #8a8a92;
  text-align: center;
}

/* 主按钮：黑 pill（--cta） */
.primary-btn {
  height: 92rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
}

.primary-btn-text {
  color: #fff;
  font-size: 32rpx;
  font-weight: 600;
  letter-spacing: 2rpx;
}
</style>
