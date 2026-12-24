<script setup lang="ts">
import type { ChannelBinding } from '@/api/channel'
import type { SkinReportView } from '@/api/skin'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { authApi } from '@/api/auth'
import { channelApi } from '@/api/channel'
import { mallApi } from '@/api/mall'
import { pointsApi } from '@/api/points'
import { referralApi } from '@/api/referral'
import { skinApi } from '@/api/skin'
import TodayForYouCard from '@/components/TodayForYouCard.vue'
import { resolveMineStoreStaffView, resolveSkinPanel } from '@/utils/mine-page'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
    enablePullDownRefresh: true,
  },
})

const isLoggedIn = ref(false)
const pointsBalance = ref<number | null>(null)
const levelName = ref('')
const nextLevelName = ref('')
const levelMinGrowth = ref(0)
const nextLevelMinGrowth = ref(0)
const cycleGrowthValue = ref(0)
const totalPaidFen = ref<number | null>(null)
/** B2 会员卡三态：loading=首次加载中 / loaded=已拿到数据 / error=首次加载失败可点击重试 */
const summaryState = ref<'loading' | 'loaded' | 'error'>('loading')
/** 是否已成功加载过一次（决定再次 onShow 静默刷新、失败时保留旧展示） */
const hasSummary = ref(false)

/** 金额格式化：分 → 元，千分位，整数省小数（¥1,260） */
function formatYuan(fen: number): string {
  const [int, dec] = (fen / 100).toFixed(2).split('.')
  const withComma = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return dec === '00' ? withComma : `${withComma}.${dec}`
}

/** 千分位整数（成长值按 1 元 = 1 成长值默认比例展示为金额） */
function formatNumber(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** 会员卡主体（参考稿 mem-card：状态行 + 进度 + 元信息） */
const memberCard = computed(() => {
  if (!isLoggedIn.value || !levelName.value) return null
  const paid = formatYuan(totalPaidFen.value ?? 0)
  // 已是最高等级：满进度 + 已达成文案
  if (!nextLevelName.value) {
    return {
      percent: 100,
      statusText: `已达${levelName.value}，礼遇持续累积`,
      metaText: `累计实付 ¥${paid} · ${levelName.value}已达成`,
    }
  }
  const span = nextLevelMinGrowth.value - levelMinGrowth.value
  const done = cycleGrowthValue.value - levelMinGrowth.value
  const percent = span > 0 ? Math.min(100, Math.max(3, Math.round((done / span) * 100))) : 100
  const gap = Math.max(0, nextLevelMinGrowth.value - cycleGrowthValue.value)
  return {
    percent,
    statusText: `距${nextLevelName.value}还差 ¥${formatNumber(gap)}`,
    metaText: `累计实付 ¥${paid} · ${nextLevelName.value}门槛 ¥${formatNumber(nextLevelMinGrowth.value)}`,
  }
})

/** 卡面主题：等级名启发式（金 → 金调，默认银紫调）；黑/钻等级运营配置后再扩展 */
const cardTheme = computed(() => (levelName.value.includes('金') ? 'gold' : 'silver'))

/** 我的门店 + 专属美容师（A-P3 渠道绑定实数据）：合并卡点进「我的门店」 */
const channelBinding = ref<ChannelBinding | null>(null)
const bindingStore = computed(() => channelBinding.value?.store ?? null)
const storeView = computed(() => resolveMineStoreStaffView(channelBinding.value))
/** stats 行（演示 s-me stats）：券与推荐数为真实数据，加载失败显示 — */
const couponCount = ref<number | null>(null)
const referralCount = ref<number | null>(null)
/** 肌肤档案 + AI 测肤合并卡：最新报告摘要（无报告时给引导文案） */
const latestReport = ref<SkinReportView | null>(null)
const skinView = computed(() => resolveSkinPanel(latestReport.value))
const userInfo = ref<{
  username?: string
  email?: string
  nickname?: string
  phone?: string
  avatar?: string
}>({})

/** 昵称优先；微信静默注册的 wx_ 前缀 username 不直接展示；超 8 字截断（与首页一致） */
const displayName = computed(() => {
  if (!isLoggedIn.value) return '欢迎来到美丽俱乐部'
  const n = userInfo.value.nickname?.trim()
  if (n) return n.length > 8 ? `${n.slice(0, 8)}…` : n
  const u = userInfo.value.username
  if (u && !u.startsWith('wx_')) return u.length > 8 ? `${u.slice(0, 8)}…` : u
  return '美丽俱乐部会员'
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
    totalPaidFen.value = summaryRes.data?.totalPaidFen ?? 0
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

const todayCardRef = ref<InstanceType<typeof TodayForYouCard> | null>(null)

onShow(() => {
  void todayCardRef.value?.refresh()
  void refreshProfile()
})

onPullDownRefresh(async () => {
  await Promise.all([todayCardRef.value?.refresh(), refreshProfile()])
  uni.stopPullDownRefresh()
})

async function refreshProfile() {
  const token = uni.getStorageSync('token')
  isLoggedIn.value = !!token

  if (!token) {
    userInfo.value = {}
    pointsBalance.value = null
    couponCount.value = null
    referralCount.value = null
    channelBinding.value = null
    latestReport.value = null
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

  // 肌肤档案合并卡：最新报告肤质（失败静默，保持上次展示）
  skinApi
    .listReports()
    .then((r) => {
      latestReport.value = r.data?.[0] ?? null
    })
    .catch(() => {})

  // 刷新渠道绑定（失败静默，保持上次展示）
  try {
    const bindingRes = await channelApi.getBinding()
    channelBinding.value = bindingRes.data?.binding ?? null
  } catch (error) {
    console.error('刷新门店绑定失败:', error)
  }
}

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

/** 我的订单：已去 tabBar（非 tab 页），走 navigateTo */
function goToOrders() {
  uni.navigateTo({ url: '/pages/order/list' })
}

/** 肌肤合并卡 · AI 测肤动作：测肤页默认落在「测肤」段 */
function goToSkin() {
  uni.removeStorageSync('skinTab')
  uni.navigateTo({ url: '/pages/skin/index' })
}

/** 肌肤合并卡 · 皮肤档案动作：测肤页 onShow 消费 skinTab=record 落在「测肤记录」段 */
function goToSkinArchive() {
  uni.setStorageSync('skinTab', 'record')
  uni.navigateTo({ url: '/pages/skin/index' })
}

/** 门店与美容师合并卡：已绑定进详情；未绑定去领券选店（登录门槛由目标页处理） */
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
        channelBinding.value = null
        latestReport.value = null
        uni.showToast({ title: '已退出登录', icon: 'none' })
      }
    },
  })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <!-- 会员卡（参考稿 mem-card：wordmark + 等级徽章 + 名字 + 状态行 + 进度条 + 元信息），点击进入编辑资料 -->
    <view
      class="mem-card"
      :class="`theme-${cardTheme}`"
      @tap="isLoggedIn ? goToEditProfile() : goToLogin()"
    >
      <view class="mem-brand-row">
        <text class="mem-wordmark">LUOLIH-FEN</text>
        <view v-if="isLoggedIn && levelName" class="level-badge">
          <text class="level-badge-text">{{ levelName }}</text>
        </view>
      </view>
      <text class="mem-name">{{ displayName }}</text>
      <template v-if="memberCard">
        <text class="mem-status">{{ memberCard.statusText }}</text>
        <view class="mem-progress-track">
          <view class="mem-progress-fill" :style="{ width: `${memberCard.percent}%` }" />
        </view>
        <text class="mem-meta">{{ memberCard.metaText }}</text>
      </template>
      <!-- B2 状态行兜底（有等级时走 memberCard 原渲染）：加载中 / 失败可重试 / 无等级中性 -->
      <text v-else-if="isLoggedIn && summaryState === 'loading'" class="mem-status">
        会员权益加载中…
      </text>
      <text
        v-else-if="isLoggedIn && summaryState === 'error'"
        class="mem-status mem-status-error"
        @tap.stop="loadSummary()"
      >
        会员权益加载失败，点击重试
      </text>
      <text v-else-if="isLoggedIn" class="mem-status">会员礼遇持续累积</text>
      <!-- B3 未登录登录引导：权益预览行 + 品牌紫一键登录 CTA（整卡 tap 进登录页不变） -->
      <template v-else>
        <text class="mem-status">赚积分 · 领券 · 等级礼遇</text>
        <view class="mem-login-cta" @tap.stop="goToLogin">
          <text class="mem-login-cta-text">微信一键登录</text>
        </view>
      </template>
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

    <!-- 合并卡①：肌肤档案 + AI 测肤（入口聚合：卡内两个动作分别直达测肤 / 测肤记录） -->
    <view class="panel-card skin-panel">
      <view class="panel-head">
        <view class="panel-title-row">
          <view class="panel-dot purple" />
          <text class="panel-title">肌肤档案</text>
        </view>
        <text class="panel-kicker purple">AI 测肤</text>
      </view>
      <text class="panel-desc">{{ skinView.summary || skinView.hint }}</text>
      <view class="panel-actions">
        <view class="action-btn action-primary" @tap="goToSkin">
          <text class="action-btn-text action-primary-text">AI 测肤</text>
        </view>
        <view class="action-btn action-ghost" @tap="goToSkinArchive">
          <text class="action-btn-text">我的皮肤档案</text>
        </view>
      </view>
    </view>

    <!-- 合并卡②：我的门店 + 专属美容师（与首页美容师卡同源口径） -->
    <view class="panel-card store-panel" @tap="goMyStore">
      <view class="panel-head">
        <view class="panel-title-row">
          <view class="panel-dot lime" />
          <text class="panel-title">我的门店</text>
        </view>
        <text class="panel-kicker lime">{{ storeView.bound ? '已绑定' : '待绑定' }}</text>
      </view>

      <template v-if="storeView.bound">
        <text class="store-name">{{ storeView.storeName }}</text>
        <text v-if="storeView.storeAddress" class="store-addr">{{ storeView.storeAddress }}</text>

        <!-- 专属美容师行：有美容师展示头像/姓名/职务，无则给添加引导 -->
        <view v-if="storeView.staff" class="staff-row">
          <image
            v-if="storeView.staff.avatar"
            class="staff-avatar"
            :src="storeView.staff.avatar"
            mode="aspectFill"
          />
          <view v-else class="staff-avatar staff-avatar-fallback">
            <text class="staff-avatar-letter">{{ storeView.staff.initial }}</text>
          </view>
          <view class="staff-meta">
            <view class="staff-name-row">
              <text class="staff-name">{{ storeView.staff.name }}</text>
              <text v-if="storeView.staff.title" class="staff-title">{{
                storeView.staff.title
              }}</text>
            </view>
            <text class="staff-sub">专属美容师 · 到店有人接待</text>
          </view>
          <view class="panel-arrow" />
        </view>
        <text v-else class="panel-desc panel-desc-gap">{{ storeView.hint }}</text>
      </template>
      <template v-else>
        <text class="panel-desc">{{ storeView.hint }}</text>
      </template>

      <view class="panel-actions" @tap.stop="goMyStore">
        <view class="action-btn action-primary action-primary-lime">
          <text class="action-btn-text action-primary-text">{{ storeView.actionText }}</text>
        </view>
      </view>
    </view>

    <!-- 小芬 · 今日为你卡（自首页迁入，含 tips/服务提醒/券 chips 数据与交互） -->
    <view class="today-section">
      <TodayForYouCard ref="todayCardRef" />
    </view>

    <!-- 订单与权益 -->
    <text class="group-title">订单与权益</text>
    <view class="section-card">
      <view class="menu-item" @tap="goToOrders">
        <view class="menu-icon"><text class="menu-glyph">单</text></view>
        <text class="menu-label">我的订单</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToPoints">
        <view class="menu-icon"><text class="menu-glyph">礼</text></view>
        <text class="menu-label">积分商城</text>
        <view class="menu-right">
          <text v-if="isLoggedIn && pointsBalance !== null" class="menu-value">{{
            pointsBalance
          }}</text>
          <view class="menu-arrow" />
        </view>
      </view>
      <view class="menu-item" @tap="goToLedger">
        <view class="menu-icon"><text class="menu-glyph">积</text></view>
        <text class="menu-label">我的积分</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToCoupons">
        <view class="menu-icon"><text class="menu-glyph">券</text></view>
        <text class="menu-label">我的兑换卡</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToReferral">
        <view class="menu-icon"><text class="menu-glyph">荐</text></view>
        <text class="menu-label">推荐有礼</text>
        <view class="menu-arrow" />
      </view>
    </view>

    <!-- 服务与账户 -->
    <text class="group-title">服务与账户</text>
    <view class="section-card">
      <view class="menu-item" @tap="goToServiceProfile">
        <view class="menu-icon"><text class="menu-glyph">档</text></view>
        <text class="menu-label">服务档案</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToServiceFeed">
        <view class="menu-icon"><text class="menu-glyph">态</text></view>
        <text class="menu-label">服务动态</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToStaff">
        <view class="menu-icon"><text class="menu-glyph">顾</text></view>
        <text class="menu-label">专属顾问</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToService">
        <view class="menu-icon"><text class="menu-glyph">询</text></view>
        <text class="menu-label">在线咨询</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToSettings">
        <view class="menu-icon"><text class="menu-glyph">设</text></view>
        <text class="menu-label">偏好与授权</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAddress">
        <view class="menu-icon"><text class="menu-glyph">址</text></view>
        <text class="menu-label">收货地址</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToEditProfile">
        <view class="menu-icon"><text class="menu-glyph">编</text></view>
        <text class="menu-label">编辑资料</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAgreement('user')">
        <view class="menu-icon"><text class="menu-glyph">约</text></view>
        <text class="menu-label">用户协议</text>
        <view class="menu-arrow" />
      </view>
      <view class="menu-item" @tap="goToAgreement('privacy')">
        <view class="menu-icon"><text class="menu-glyph">私</text></view>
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

/* 会员卡（参考稿 mem-card）：主题 CSS 变量 + 纵向布局，银紫 / 金两套卡面 */
.mem-card {
  --card-bg: linear-gradient(160deg, #f8f6fa, #e6e2ea 55%, #d2cdd6);
  --card-border: rgba(210, 194, 232, 0.55);
  --badge-border: rgba(210, 194, 232, 0.9);
  --badge-text: #6e47b0;
  --status-text: #6e47b0;
  --track-bg: rgba(110, 71, 176, 0.14);
  --fill-bg: linear-gradient(90deg, #b7a3e0, #6e47b0);
  --shadow: rgba(79, 61, 120, 0.08);

  background: var(--card-bg);
  border-radius: 44rpx;
  padding: 40rpx 36rpx 36rpx;
  margin-bottom: 24rpx;
  border: 1rpx solid var(--card-border);
  box-shadow: 0 16rpx 40rpx var(--shadow);

  &.theme-gold {
    --card-bg: linear-gradient(165deg, #f8f3e6, #eddfc0 55%, #dcc496);
    --card-border: rgba(214, 186, 134, 0.6);
    --badge-border: rgba(190, 156, 94, 0.5);
    --badge-text: #9a7a3c;
    --status-text: #8a6a2e;
    --track-bg: rgba(154, 122, 60, 0.18);
    --fill-bg: linear-gradient(90deg, #d9bd8a, #b08d4f);
    --shadow: rgba(146, 116, 60, 0.12);
  }
}

/* 字标行（wordmark 左 + 等级徽章右） */
.mem-brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20rpx;
}

.mem-wordmark {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 22rpx;
  letter-spacing: 6rpx;
  color: rgba(42, 42, 46, 0.45);
}

/* 等级徽章：白底 pill（参考稿右上角） */
.level-badge {
  background: rgba(255, 255, 255, 0.9);
  border: 1rpx solid var(--badge-border);
  border-radius: 999rpx;
  padding: 6rpx 20rpx;
}

.level-badge-text {
  font-size: 20rpx;
  color: var(--badge-text);
  font-weight: 600;
  letter-spacing: 1rpx;
}

/* 会员名：衬线大字 */
.mem-name {
  display: block;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 44rpx;
  font-weight: 600;
  color: #2a2a2e;
  line-height: 1.3;
}

/* 状态行：距下一等级差值 / 已达成（品牌色） */
.mem-status {
  display: block;
  margin-top: 14rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: var(--status-text);
}

/* 加载失败重试行（B2）：热区整行可点 */
.mem-status-error {
  &:active {
    opacity: 0.7;
  }
}

/* 未登录登录引导 CTA（B3）：品牌紫全宽 pill（呼应登录页大按钮形态） */
.mem-login-cta {
  margin-top: 24rpx;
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

.mem-login-cta-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}

/* 进度条（参考稿粗条） */
.mem-progress-track {
  margin-top: 18rpx;
  height: 12rpx;
  background: var(--track-bg);
  border-radius: 999rpx;
  overflow: hidden;
}

.mem-progress-fill {
  height: 100%;
  background: var(--fill-bg);
  border-radius: 999rpx;
  transition: width 0.3s ease;
}

/* 元信息行：累计实付 · 门槛 */
.mem-meta {
  display: block;
  margin-top: 16rpx;
  font-size: 22rpx;
  color: rgba(42, 42, 46, 0.45);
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

/* 合并功能卡（肌肤档案 / 门店与美容师）：玻璃卡 + 双色语义轴 */
.panel-card {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 40rpx;
  padding: 32rpx;
  margin-bottom: 24rpx;
  box-shadow: 0 12rpx 32rpx rgba(79, 61, 120, 0.06);
  transition: opacity 0.2s ease;
}

.skin-panel {
  background: linear-gradient(160deg, #f7f2fc 0%, #ffffff 62%);
  border-color: rgba(210, 194, 232, 0.65);
}

.store-panel {
  background: linear-gradient(160deg, #f7f9ec 0%, #ffffff 62%);
  border-color: rgba(183, 200, 90, 0.45);

  &:active {
    opacity: 0.88;
  }
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.panel-title-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

/* 圆点色标：紫 = 肌肤/AI 语义，柠 = 门店/权益语义（双色语义 Rule） */
.panel-dot {
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;

  &.purple {
    background: #6e47b0;
  }

  &.lime {
    background: #b7c85a;
  }
}

.panel-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}

.panel-kicker {
  font-size: 20rpx;
  font-weight: 600;
  border-radius: 999rpx;
  padding: 4rpx 16rpx;

  &.purple {
    color: #6e47b0;
    background: #efe8f7;
  }

  &.lime {
    color: #4d5817;
    background: #e8edc8;
  }
}

.panel-desc {
  display: block;
  font-size: 24rpx;
  color: #8a8a92;
  line-height: 1.55;
}

.panel-desc-gap {
  margin-top: 14rpx;
}

/* 合并卡内动作按钮（服务 tab 同款圆角胶囊） */
.panel-actions {
  display: flex;
  gap: 16rpx;
  margin-top: 24rpx;
}

.action-btn {
  flex: 1;
  height: 76rpx;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.8;
  }
}

.action-primary {
  background: #6e47b0;
}

.action-primary-lime {
  background: #1c1c22;
}

.action-ghost {
  background: rgba(255, 255, 255, 0.85);
  border: 1rpx solid #d2c2e8;
}

.action-btn-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #57368e;
}

.action-primary-text {
  color: #ffffff;
}

/* 门店卡内容 */
.store-name {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: #2a2a2e;
  line-height: 1.35;
}

.store-addr {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #8a8a92;
  line-height: 1.5;
}

/* 专属美容师行 */
.staff-row {
  display: flex;
  align-items: center;
  gap: 18rpx;
  margin-top: 20rpx;
  padding: 20rpx;
  background: rgba(255, 255, 255, 0.78);
  border: 1rpx solid rgba(183, 200, 90, 0.4);
  border-radius: 28rpx;
}

.staff-avatar {
  width: 76rpx;
  height: 76rpx;
  border-radius: 50%;
  background: #eef2d3;
  border: 2rpx solid rgba(183, 200, 90, 0.55);
  flex-shrink: 0;
}

.staff-avatar-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}

.staff-avatar-letter {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #4d5817;
}

.staff-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.staff-name-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
}

.staff-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.staff-title {
  flex-shrink: 0;
  font-size: 20rpx;
  font-weight: 600;
  color: #57368e;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 2rpx 12rpx;
}

.staff-sub {
  font-size: 22rpx;
  color: #8a8a92;
}

.panel-arrow {
  width: 14rpx;
  height: 14rpx;
  border-top: 3rpx solid #cdb8c6;
  border-right: 3rpx solid #cdb8c6;
  transform: rotate(45deg);
  flex-shrink: 0;
}

/* 今日为你卡：与下方卡片同节奏 */
.today-section {
  margin-bottom: 24rpx;
}

/* 分组标题：衬线（与首页/服务 tab 区块标题同语言） */
.group-title {
  display: block;
  margin: 8rpx 4rpx 16rpx;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}

/* 卡片与菜单 */
.section-card {
  background: rgba(255, 255, 255, 0.92);
  border-radius: 40rpx;
  margin-bottom: 28rpx;
  padding: 0 28rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  box-shadow: 0 12rpx 32rpx rgba(79, 61, 120, 0.05);
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 20rpx;
  min-height: 104rpx;
  padding: 20rpx 0;
  border-bottom: 2rpx solid rgba(42, 42, 46, 0.05);

  &:last-child {
    border-bottom: none;
  }

  &:active {
    opacity: 0.7;
  }
}

/* 菜单图标块：服务 tab quick-icon 同款 lilac 圆角方 + 紫字 */
.menu-icon {
  width: 64rpx;
  height: 64rpx;
  border-radius: 24rpx;
  background: #efe8f7;
  border: 1rpx solid #d9c9ee;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.menu-glyph {
  font-size: 28rpx;
  font-weight: 600;
  color: #6e47b0;
  line-height: 1;
}

.menu-label {
  flex: 1;
  font-size: 30rpx;
  color: #2a2a2e;
  font-weight: 500;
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
  flex-shrink: 0;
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
