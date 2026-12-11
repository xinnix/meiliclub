<script setup lang="ts">
import type { ChannelBinding } from '@/api/channel'
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { authApi } from '@/api/auth'
import { channelApi } from '@/api/channel'
import { mallApi } from '@/api/mall'
import { pointsApi } from '@/api/points'
import { referralApi } from '@/api/referral'
import { skinApi } from '@/api/skin'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const isLoggedIn = ref(false)
const pointsBalance = ref<number | null>(null)
const levelName = ref('')
const nextLevelName = ref('')
const levelMinGrowth = ref(0)
const nextLevelMinGrowth = ref(0)
const cycleGrowthValue = ref(0)
/** B2 会员卡三态：loading=首次加载中 / loaded=已拿到数据 / error=首次加载失败可点击重试 */
const summaryState = ref<'loading' | 'loaded' | 'error'>('loading')
/** 是否已成功加载过一次（决定再次 onShow 静默刷新、失败时保留旧展示） */
const hasSummary = ref(false)

/** 我的门店（A-P3 渠道绑定实数据）：有绑定展示店名，点击进「我的门店」 */
const channelBinding = ref<ChannelBinding | null>(null)
const bindingStore = computed(() => channelBinding.value?.store ?? null)
/** stats 行（演示 s-me stats）：券与推荐数为真实数据，加载失败显示 — */
const couponCount = ref<number | null>(null)
const referralCount = ref<number | null>(null)
/** 皮肤档案 mini：最新报告的肤质摘要（无报告时给引导文案） */
const skinSummary = ref('')
const userInfo = ref<{
  username?: string
  email?: string
  nickname?: string
  phone?: string
  avatar?: string
}>({})

/** 等级成长进度（演示 mem-card 的 lv-bar：距下一等级百分比） */
const levelProgress = computed(() => {
  if (!isLoggedIn.value || !nextLevelName.value) return null
  const span = nextLevelMinGrowth.value - levelMinGrowth.value
  const done = cycleGrowthValue.value - levelMinGrowth.value
  const percent = span > 0 ? Math.min(100, Math.max(2, Math.round((done / span) * 100))) : 100
  const gap = Math.max(0, nextLevelMinGrowth.value - cycleGrowthValue.value)
  return { percent, text: `距「${nextLevelName.value}」还差 ${gap} 成长值` }
})

/** 昵称优先；微信静默注册的 wx_ 前缀 username 不直接展示；超 8 字截断（与首页一致） */
const displayName = computed(() => {
  if (!isLoggedIn.value) return '欢迎来到美丽俱乐部'
  const n = userInfo.value.nickname?.trim()
  if (n) return n.length > 8 ? `${n.slice(0, 8)}…` : n
  const u = userInfo.value.username
  if (u && !u.startsWith('wx_')) return u.length > 8 ? `${u.slice(0, 8)}…` : u
  return '美丽俱乐部会员'
})

/** 未登录（B3 登录引导卡）：权益预览行替代「点击登录」；已登录展示邮箱/手机号 */
const subTitle = computed(() => {
  if (!isLoggedIn.value) return '赚积分 · 领券 · 等级礼遇'
  return userInfo.value.email || userInfo.value.phone || ''
})

/**
 * 加载积分余额与等级（B2 三态）。
 * silent=已有数据时的静默刷新：不进 loading、失败保留旧展示；
 * 首次加载失败进 error 态（会员卡状态行可点击重试）。
 */
async function loadSummary(silent = false) {
  if (!silent) summaryState.value = 'loading'
  try {
    const summaryRes = await pointsApi.getSummary()
    pointsBalance.value = summaryRes.data?.pointsBalance ?? 0
    levelName.value = summaryRes.data?.level?.name || ''
    cycleGrowthValue.value = summaryRes.data?.cycleGrowthValue ?? 0
    levelMinGrowth.value = summaryRes.data?.level?.minGrowthValue ?? 0
    nextLevelName.value = summaryRes.data?.nextLevel?.name || ''
    nextLevelMinGrowth.value = summaryRes.data?.nextLevel?.minGrowthValue ?? 0
    hasSummary.value = true
    summaryState.value = 'loaded'
  } catch {
    // 已有数据时静默失败保留旧展示；首次失败才进 error 态
    if (!hasSummary.value) {
      pointsBalance.value = null
      summaryState.value = 'error'
    }
  }
}

onShow(async () => {
  const token = uni.getStorageSync('token')
  isLoggedIn.value = !!token

  if (!token) {
    userInfo.value = {}
    pointsBalance.value = null
    couponCount.value = null
    referralCount.value = null
    channelBinding.value = null
    return
  }

  const storedUserInfo = uni.getStorageSync('userInfo')
  if (storedUserInfo) {
    userInfo.value = { ...storedUserInfo }
  }

  // 刷新用户信息
  try {
    const res = await authApi.getProfile()
    if (res.data) {
      userInfo.value = { ...res.data }
      uni.setStorageSync('userInfo', res.data)
    }
  } catch (error) {
    console.error('刷新用户信息失败:', error)
  }

  // 刷新积分余额与等级（已有数据则静默刷新，不闪「加载中」）
  await loadSummary(hasSummary.value)

  // stats 行：券数与推荐数（失败静默，显示 —）
  mallApi
    .myCoupons()
    .then((r) => {
      couponCount.value = (r.data || []).length
    })
    .catch(() => {})
  referralApi
    .getOverview()
    .then((r) => {
      referralCount.value = r.data?.stats?.total ?? null
    })
    .catch(() => {})

  // 皮肤档案 mini：最新报告肤质（失败静默）
  skinApi
    .listReports()
    .then((r) => {
      const first = r.data?.[0]
      if (first) {
        skinSummary.value = `${first.skinType}${first.concerns?.length ? ` · ${first.concerns[0]}` : ''}`
      }
    })
    .catch(() => {})

  // 刷新渠道绑定（失败静默，保持上次展示）
  try {
    const bindingRes = await channelApi.getBinding()
    channelBinding.value = bindingRes.data?.binding ?? null
  } catch (error) {
    console.error('刷新门店绑定失败:', error)
  }
})

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

function goToOrders() {
  uni.switchTab({ url: '/pages/order/list' })
}

/** 我的门店：已绑定进详情；未绑定去领券选店（登录门槛由目标页处理） */
function goMyStore() {
  if (bindingStore.value) {
    uni.navigateTo({ url: '/pages/store/bound' })
    return
  }
  uni.navigateTo({ url: '/pages/store/claim' })
}

function goToPoints() {
  uni.navigateTo({ url: '/pages/points/index' })
}

function goToLedger() {
  uni.navigateTo({ url: '/pages/points/ledger' })
}

function goToReferral() {
  uni.navigateTo({ url: '/pages/referral/index' })
}

function goToCoupons() {
  uni.navigateTo({ url: '/pages/coupons/index' })
}

function goToAddress() {
  uni.navigateTo({ url: '/pages/address/list' })
}

function goToSettings() {
  uni.navigateTo({ url: '/pages/service-settings/index' })
}

function goToServiceProfile() {
  uni.navigateTo({ url: '/pages/service-profile/index' })
}

function goToSkinArchive() {
  // 皮肤档案并入测肤 tab 页的「测肤记录」段：switchTab 不能带 query，用 storage 标记
  uni.setStorageSync('skinTab', 'record')
  uni.switchTab({ url: '/pages/skin/index' })
}

function goToServiceFeed() {
  uni.navigateTo({ url: '/pages/service-feed/index' })
}

function goToStaff() {
  uni.navigateTo({ url: '/pages/staff/index' })
}

function goToService() {
  uni.navigateTo({ url: '/pages/service/index' })
}

function goToEditProfile() {
  uni.navigateTo({ url: '/pages/profile/edit' })
}

function goToAgreement(type: 'user' | 'privacy') {
  const path = type === 'user' ? 'user-agreement' : 'privacy-policy'
  uni.navigateTo({ url: `/pages/agreement/${path}` })
}

function handleLogout() {
  uni.showModal({
    title: '退出登录',
    content: '确定要退出当前账号吗？',
    success: (res) => {
      if (res.confirm) {
        uni.removeStorageSync('token')
        uni.removeStorageSync('refreshToken')
        uni.removeStorageSync('userInfo')
        isLoggedIn.value = false
        userInfo.value = {}
        // 重置 summary 状态：退出即呈现登录引导卡，并避免下次登录闪现上一账号数据
        summaryState.value = 'loading'
        hasSummary.value = false
        levelName.value = ''
        uni.showToast({ title: '已退出登录', icon: 'none' })
      }
    },
  })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <!-- 会员卡（演示 mem-card：渐变卡 + 等级 pill + 积分 stat + 成长进度条），点击进入编辑资料 -->
    <view class="mem-card" @tap="isLoggedIn ? goToEditProfile() : goToLogin()">
      <!-- 字标行（演示 mem-card：LUOLIH-FEN wordmark 领起会员卡） -->
      <view class="mem-brand-row">
        <text class="mem-wordmark">LUOLIH-FEN</text>
      </view>
      <view v-if="isLoggedIn" class="mem-top">
        <image
          class="user-avatar"
          :src="userInfo.avatar || '/static/default-avatar.png'"
          mode="aspectFill"
        />
        <view class="user-info">
          <view class="mem-name-row">
            <text class="user-name">{{ displayName }}</text>
            <view v-if="levelName" class="level-badge">
              <text class="level-badge-text">{{ levelName }}</text>
            </view>
          </view>
          <text v-if="subTitle" class="user-sub">{{ subTitle }}</text>
        </view>
        <view class="mem-points" @tap.stop="goToPoints">
          <text class="mem-points-num">{{ pointsBalance !== null ? pointsBalance : '···' }}</text>
          <text class="mem-points-label">积分 ›</text>
        </view>
      </view>
      <!-- B3 未登录登录引导卡：欢迎主名 + 权益预览行 + 品牌紫一键登录 CTA（整卡 tap 进登录页不变） -->
      <view v-else class="mem-guide">
        <view class="mem-guide-top">
          <image
            class="user-avatar"
            :src="userInfo.avatar || '/static/default-avatar.png'"
            mode="aspectFill"
          />
          <view class="user-info">
            <view class="mem-name-row">
              <text class="user-name">{{ displayName }}</text>
            </view>
            <text class="user-sub">{{ subTitle }}</text>
          </view>
        </view>
        <view class="mem-guide-cta" @tap.stop="goToLogin">
          <text class="user-action-text">微信一键登录</text>
        </view>
      </view>
      <!-- B2 状态行（有等级时走徽章+进度条原渲染，不出现本行） -->
      <view v-if="isLoggedIn && summaryState === 'loading'" class="mem-status">
        <text class="mem-status-text">会员权益加载中…</text>
      </view>
      <view
        v-else-if="isLoggedIn && summaryState === 'error'"
        class="mem-status mem-status-error"
        @tap.stop="loadSummary()"
      >
        <text class="mem-status-text">会员权益加载失败，点击重试</text>
      </view>
      <view v-else-if="isLoggedIn && !levelName" class="mem-status">
        <text class="mem-status-text">会员礼遇持续累积</text>
      </view>
      <view v-if="levelProgress" class="mem-progress">
        <view class="mem-progress-track">
          <view class="mem-progress-fill" :style="{ width: `${levelProgress.percent}%` }" />
        </view>
        <text class="mem-progress-text">{{ levelProgress.text }}</text>
      </view>
    </view>

    <!-- stats 行（演示 s-me stats：积分/券/推荐，三等分 + 发丝线分隔） -->
    <view class="stats">
      <view class="stat" @tap="goToPoints">
        <text class="stat-num serif-display">{{
          pointsBalance !== null ? pointsBalance : '—'
        }}</text>
        <text class="stat-label">积分</text>
      </view>
      <view class="stat" @tap="goToCoupons">
        <text class="stat-num serif-display">{{ couponCount !== null ? couponCount : '—' }}</text>
        <text class="stat-label">券</text>
      </view>
      <view class="stat" @tap="goToReferral">
        <text class="stat-num serif-display">{{
          referralCount !== null ? referralCount : '—'
        }}</text>
        <text class="stat-label">推荐</text>
      </view>
    </view>

    <!-- 双格快捷卡（演示 twocol mini：皮肤档案 lilac 点 + 我的门店 lime 点） -->
    <view class="twocol">
      <view class="mini" @tap="goToSkinArchive">
        <view class="mini-dot purple" />
        <text class="mini-title">我的皮肤档案</text>
        <text class="mini-sub">{{ skinSummary || '完成测肤生成报告' }}</text>
        <text class="mini-link">查看报告 ›</text>
      </view>
      <view class="mini" @tap="goMyStore">
        <view class="mini-dot lime" />
        <text class="mini-title">我的门店</text>
        <text class="mini-sub">{{ bindingStore ? bindingStore.name : '领取到店券绑定门店' }}</text>
        <text class="mini-link">{{ bindingStore ? '查看券码 ›' : '领取并绑定 ›' }}</text>
      </view>
    </view>

    <!-- 订单入口 -->
    <view class="section-card">
      <view class="menu-item" @tap="goToPoints">
        <text class="menu-label">积分商城</text>
        <view class="menu-right">
          <text v-if="isLoggedIn && pointsBalance !== null" class="menu-value">{{
            pointsBalance
          }}</text>
          <view class="menu-arrow" />
        </view>
      </view>
      <view class="menu-item" @tap="goToLedger">
        <text class="menu-label">我的积分</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToOrders">
        <text class="menu-label">我的订单</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToCoupons">
        <text class="menu-label">我的兑换卡</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToReferral">
        <text class="menu-label">推荐有礼</text>
        <view class="menu-arrow" />
      </view>
    </view>

    <!-- 通用菜单 -->
    <view class="section-card">
      <view class="menu-item" @tap="goToServiceProfile">
        <text class="menu-label">服务档案</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToServiceFeed">
        <text class="menu-label">服务动态</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToSettings">
        <text class="menu-label">偏好与授权</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToStaff">
        <text class="menu-label">专属顾问</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToService">
        <text class="menu-label">在线咨询</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAddress">
        <text class="menu-label">收货地址</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToEditProfile">
        <text class="menu-label">编辑资料</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAgreement('user')">
        <text class="menu-label">用户协议</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAgreement('privacy')">
        <text class="menu-label">隐私政策</text>
        <view class="menu-arrow" />
      </view>
    </view>

    <!-- 退出登录 -->
    <view v-if="isLoggedIn" class="logout-btn" @tap="handleLogout">
      <text class="logout-text">退出登录</text>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  /* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
  padding: 20rpx 32rpx calc(env(safe-area-inset-bottom) + 240rpx);
  box-sizing: border-box;
}

/* 会员卡（演示 mem-card）：银卡渐变 + lilac 描边 */
.mem-card {
  background: linear-gradient(160deg, #f8f6fa, #e6e2ea 55%, #d2cdd6);
  border-radius: 44rpx;
  padding: 40rpx 32rpx 32rpx;
  margin-bottom: 24rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.55);
  box-shadow: 0 16rpx 40rpx rgba(79, 61, 120, 0.08);
}

.mem-top {
  display: flex;
  align-items: center;
  gap: 28rpx;
}

/* 字标行（演示 mem-card：衬线 + 大字距） */
.mem-brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 22rpx;
}

.mem-wordmark {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 22rpx;
  letter-spacing: 6rpx;
  color: rgba(42, 42, 46, 0.45);
}

.user-avatar {
  width: 120rpx;
  height: 120rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: rgba(110, 71, 176, 0.1);
  border: 2rpx solid rgba(210, 194, 232, 0.8);
}

.user-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  overflow: hidden;
}

.mem-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  overflow: hidden;
}

.user-name {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 36rpx;
  font-weight: 700;
  color: #2a2a2e;
}

/* 等级 pill：白底紫字（银卡上的徽章） */
.level-badge {
  background: rgba(255, 255, 255, 0.9);
  border: 1rpx solid rgba(210, 194, 232, 0.9);
  border-radius: 999rpx;
  padding: 4rpx 16rpx;
  flex-shrink: 0;
}

.level-badge-text {
  font-size: 20rpx;
  color: #6e47b0;
  font-weight: 600;
  letter-spacing: 1rpx;
}

.user-sub {
  font-size: 24rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 积分 stat（点击进积分商城） */
.mem-points {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2rpx;
  flex-shrink: 0;
  padding: 8rpx 0 8rpx 20rpx;
}

.mem-points-num {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 40rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.1;
}

.mem-points-label {
  font-size: 20rpx;
  color: #6e47b0;
}

/* 成长进度（演示 lv-bar） */
.mem-progress {
  margin-top: 28rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.mem-progress-track {
  height: 10rpx;
  background: rgba(110, 71, 176, 0.14);
  border-radius: 999rpx;
  overflow: hidden;
}

.mem-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #b7a3e0, #6e47b0);
  border-radius: 999rpx;
}

.mem-progress-text {
  font-size: 22rpx;
  color: #5c5c64;
}

/* 状态行（B2 三态：加载中 / 失败重试 / 无等级中性文案） */
.mem-status {
  margin-top: 28rpx;
}

.mem-status-text {
  font-size: 22rpx;
  color: #5c5c64;
}

.mem-status-error {
  &:active {
    opacity: 0.7;
  }

  /* 重试热区用紫色可点 affordance（与 mini-link 一致） */
  .mem-status-text {
    color: #6e47b0;
    font-weight: 600;
  }
}

/* 登录引导卡（B3）：纵向布局，长主名与权益行不受 CTA 挤压 */
.mem-guide-top {
  display: flex;
  align-items: center;
  gap: 28rpx;
}

/* 品牌紫一键登录 CTA：全宽醒目 pill（呼应登录页大按钮形态） */
.mem-guide-cta {
  margin-top: 28rpx;
  height: 88rpx;
  background: #6e47b0;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    opacity: 0.85;
  }
}

.user-action-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}

/* stats 行（演示 stats：三等分 + 发丝线分隔） */
.stats {
  display: flex;
  align-items: stretch;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 40rpx;
  padding: 28rpx 0;
  margin-bottom: 24rpx;
}

.stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;

  & + .stat {
    border-left: 1rpx solid rgba(42, 42, 46, 0.06);
  }

  &:active {
    opacity: 0.7;
  }
}

.stat-num {
  font-size: 40rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.stat-label {
  font-size: 22rpx;
  color: #8a8a92;
  letter-spacing: 1rpx;
}

/* 双格快捷卡（演示 twocol mini） */
.twocol {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20rpx;
  margin-bottom: 24rpx;
}

.mini {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 36rpx;
  padding: 28rpx;
  display: flex;
  flex-direction: column;
  align-items: flex-start;

  &:active {
    opacity: 0.85;
  }
}

/* 圆点色标：紫 = 档案/AI 语义，柠 = 门店/权益语义（双色语义 Rule） */
.mini-dot {
  width: 16rpx;
  height: 16rpx;
  border-radius: 50%;
  margin-bottom: 12rpx;

  &.purple {
    background: #6e47b0;
  }

  &.lime {
    background: #b7c85a;
  }
}

.mini-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.mini-sub {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #8a8a92;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
}

.mini-link {
  margin-top: 12rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
}

/* 卡片与菜单 */
.section-card {
  background: rgba(255, 255, 255, 0.92);
  border-radius: 40rpx;
  margin-bottom: 24rpx;
  padding: 0 32rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
}

.menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 32rpx 0;
  border-bottom: 2rpx solid rgba(42, 42, 46, 0.05);

  &:last-child {
    border-bottom: none;
  }

  &:active {
    opacity: 0.7;
  }
}

.menu-label {
  font-size: 32rpx;
  color: #2a2a2e;
  font-weight: 600;
}

.menu-right {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.menu-value {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 28rpx;
  font-weight: 700;
  color: #6e47b0;
}

.menu-arrow {
  width: 16rpx;
  height: 16rpx;
  border-top: 4rpx solid #d8d5de;
  border-right: 4rpx solid #d8d5de;
  transform: rotate(45deg);
}

/* 退出登录 */
.logout-btn {
  margin-top: 48rpx;
  height: 96rpx;
  background: rgba(255, 255, 255, 0.92);
  border-radius: 40rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid rgba(210, 194, 232, 0.4);

  &:active {
    opacity: 0.7;
  }
}

.logout-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #e5484d;
}
</style>
