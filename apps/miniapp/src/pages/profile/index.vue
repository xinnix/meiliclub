<script setup lang="ts">
import type { ChannelBinding } from '@/api/channel'
import type { MyCoupon } from '@/api/mall'
import type { SkinReportView } from '@/api/skin'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { authApi } from '@/api/auth'
import { channelApi } from '@/api/channel'
import { mallApi } from '@/api/mall'
import { pointsApi } from '@/api/points'
import { referralApi } from '@/api/referral'
import { skinApi } from '@/api/skin'
import AppNavBar from '@/components/AppNavBar.vue'
import TodayForYouCard from '@/components/TodayForYouCard.vue'
import UiIcon from '@/components/UiIcon.vue'
import { MC_COLORS } from '@/config/theme'
import { APP_VERSION, formatVersionDetail, formatVersionLine } from '@/config/version'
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

/** 会员卡主体：状态行 + 细进度条 + 元信息 */
const memberCard = computed(() => {
  if (!isLoggedIn.value || !levelName.value) return null
  const paid = formatYuan(totalPaidFen.value ?? 0)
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

/** 卡面主题：等级名启发式（金 → 香槟金调，默认珍珠淡紫调） */
const cardTheme = computed(() => (levelName.value.includes('金') ? 'gold' : 'silver'))

/** 我的门店 + 专属美容师（A-P3 渠道绑定实数据） */
const channelBinding = ref<ChannelBinding | null>(null)
const bindingStore = computed(() => channelBinding.value?.store ?? null)
const storeView = computed(() => resolveMineStoreStaffView(channelBinding.value))
/** 资产栏：券与推荐数为真实数据，加载失败显示 — */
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

/** 已登录无头像时的衬线首字占位 */
const avatarInitial = computed(() => {
  const n = displayName.value.trim()
  return n ? n.slice(0, 1) : '美'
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
    if (!hasSummary.value) {
      pointsBalance.value = null
      summaryState.value = 'error'
    }
  }
}

const todayCardRef = ref<InstanceType<typeof TodayForYouCard> | null>(null)

onShow(() => {
  void refreshProfile()
})

onPullDownRefresh(async () => {
  await refreshProfile()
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
    await todayCardRef.value?.refresh()
    return
  }

  const storedUserInfo = uni.getStorageSync('userInfo')
  if (storedUserInfo) {
    userInfo.value = { ...storedUserInfo }
  }

  let fetchedCoupons: MyCoupon[] | undefined
  let fetchedLatestReport: SkinReportView | null | undefined

  const profileTask = authApi
    .getProfile()
    .then((res) => {
      if (res.data) {
        userInfo.value = { ...res.data }
        uni.setStorageSync('userInfo', res.data)
      }
    })
    .catch((error) => {
      console.error('刷新用户信息失败:', error)
    })

  const summaryTask = loadSummary(hasSummary.value)

  const couponsTask = mallApi
    .myCoupons({ showLoading: false })
    .then((r) => {
      const list = r.data || []
      fetchedCoupons = list
      couponCount.value = list.length
    })
    .catch(() => {})

  const referralTask = referralApi
    .getOverview()
    .then((r) => {
      referralCount.value = r.data?.stats?.total ?? null
    })
    .catch(() => {})

  const reportsTask = skinApi
    .listReports({ showLoading: false })
    .then((r) => {
      const report = r.data?.[0] ?? null
      fetchedLatestReport = report
      latestReport.value = report
    })
    .catch(() => {})

  const bindingTask = channelApi
    .getBinding()
    .then((bindingRes) => {
      channelBinding.value = bindingRes.data?.binding ?? null
    })
    .catch((error) => {
      console.error('刷新门店绑定失败:', error)
    })

  // 先等券和报告落位后透传给 TodayForYouCard，消除父子页重复请求与 loading 闪烁
  await Promise.all([couponsTask, reportsTask])
  const todayTask = todayCardRef.value?.refresh({
    ...(fetchedCoupons !== undefined ? { coupons: fetchedCoupons } : {}),
    ...(fetchedLatestReport !== undefined ? { latestReport: fetchedLatestReport } : {}),
  })

  await Promise.all([profileTask, summaryTask, referralTask, bindingTask, todayTask])
}

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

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

const versionLine = formatVersionLine(APP_VERSION)

function showVersionDetail() {
  uni.showModal({
    title: '版本信息',
    content: formatVersionDetail(APP_VERSION),
    showCancel: false,
    confirmText: '知道了',
  })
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
        pointsBalance.value = null
        couponCount.value = null
        referralCount.value = null
        summaryState.value = 'loading'
        hasSummary.value = false
        levelName.value = ''
        channelBinding.value = null
        latestReport.value = null
        void todayCardRef.value?.refresh()
        uni.showToast({ title: '已退出登录', icon: 'none' })
      }
    },
  })
}
</script>

<template>
  <view class="page-root">
    <!-- L0：全宽吸顶品牌栏（移出 32rpx 容器，避免双倍缩进） -->
    <AppNavBar />

    <view class="page-body">
      <!-- L1：一体化会员身份卡 + 资产栏（32rpx 圆角，去重复字标） -->
      <view class="mem-shell" :class="`theme-${cardTheme}`">
        <view class="mem-hero" @tap="isLoggedIn ? goToEditProfile() : goToLogin()">
          <view class="mem-identity">
            <image
              v-if="isLoggedIn && userInfo.avatar"
              class="mem-avatar"
              :src="userInfo.avatar"
              mode="aspectFill"
            />
            <view v-else-if="isLoggedIn" class="mem-avatar mem-avatar-fallback">
              <text class="mem-avatar-letter serif-display">{{ avatarInitial }}</text>
            </view>
            <view v-else class="mem-avatar mem-avatar-guest">
              <UiIcon name="user" :size="38" :color="MC_COLORS.purple" :stroke="1.6" />
            </view>

            <view class="mem-identity-main">
              <view class="mem-name-row">
                <text class="mem-name serif-display">{{ displayName }}</text>
                <view v-if="isLoggedIn && levelName" class="level-badge">
                  <text class="level-badge-text">{{ levelName }}</text>
                </view>
              </view>
              <text v-if="!isLoggedIn" class="mem-guest-sub">
                积分兑好礼 · 专属肌肤档案 · 到店礼遇
              </text>
              <text v-else-if="memberCard" class="mem-status">{{ memberCard.statusText }}</text>
              <text v-else-if="summaryState === 'loading'" class="mem-status-muted">
                会员权益加载中…
              </text>
              <text
                v-else-if="summaryState === 'error'"
                class="mem-status mem-status-error"
                @tap.stop="loadSummary()"
              >
                会员权益加载失败，点击重试
              </text>
              <text v-else class="mem-status-muted">会员礼遇持续累积</text>
            </view>

            <view v-if="isLoggedIn" class="mem-edit-link" @tap.stop="goToEditProfile">
              <text class="mem-edit-text">编辑</text>
              <UiIcon name="chevronRight" :size="24" :color="MC_COLORS.mute" :stroke="1.7" />
            </view>
          </view>

          <!-- 进度条与累计实付（有等级态） -->
          <view v-if="memberCard" class="mem-progress-wrap">
            <view class="mem-progress-track">
              <view class="mem-progress-fill" :style="{ width: `${memberCard.percent}%` }" />
            </view>
            <text class="mem-meta">{{ memberCard.metaText }}</text>
          </view>

          <!-- 未登录唯一实心黑 pill CTA -->
          <view v-if="!isLoggedIn" class="mem-login-cta" @tap.stop="goToLogin">
            <text class="mem-login-cta-text">微信一键登录</text>
          </view>
        </view>

        <!-- 融合资产条：三等分 + 极细发丝线 -->
        <view class="mem-stats">
          <view class="mem-stat" @tap="goToPoints">
            <text class="mem-stat-num serif-display">{{
              pointsBalance !== null ? pointsBalance : '—'
            }}</text>
            <text class="mem-stat-label">积分</text>
          </view>
          <view class="mem-stat" @tap="goToCoupons">
            <text class="mem-stat-num serif-display">{{
              couponCount !== null ? couponCount : '—'
            }}</text>
            <text class="mem-stat-label">优惠券</text>
          </view>
          <view class="mem-stat" @tap="goToReferral">
            <text class="mem-stat-num serif-display">{{
              referralCount !== null ? referralCount : '—'
            }}</text>
            <text class="mem-stat-label">推荐有礼</text>
          </view>
        </view>
      </view>

      <!-- L2：首屏 4 宫格高频金刚位 -->
      <view class="quick-grid">
        <view class="quick-cell" @tap="goToOrders">
          <UiIcon name="order" :size="40" :color="MC_COLORS.ink" :stroke="1.6" />
          <text class="quick-label">我的订单</text>
        </view>
        <view class="quick-cell" @tap="goToPoints">
          <UiIcon name="gift" :size="40" :color="MC_COLORS.ink" :stroke="1.6" />
          <text class="quick-label">积分商城</text>
        </view>
        <view class="quick-cell" @tap="goToCoupons">
          <UiIcon name="coupon" :size="40" :color="MC_COLORS.ink" :stroke="1.6" />
          <text class="quick-label">我的兑换卡</text>
        </view>
        <view class="quick-cell" @tap="goToReferral">
          <UiIcon name="share" :size="40" :color="MC_COLORS.ink" :stroke="1.6" />
          <text class="quick-label">推荐有礼</text>
        </view>
      </view>

      <!-- L3①：肌肤档案 + AI 测肤（纯白轻卡，淡紫小胶囊替代重实心按钮） -->
      <view class="service-card">
        <view class="card-head">
          <view class="card-title-row">
            <UiIcon name="skin" :size="32" :color="MC_COLORS.purple" :stroke="1.6" />
            <text class="card-title serif-display">肌肤档案</text>
          </view>
          <view class="card-link" @tap="goToSkinArchive">
            <text class="card-link-text">查看档案</text>
            <UiIcon name="chevronRight" :size="24" :color="MC_COLORS.purple" :stroke="1.7" />
          </view>
        </view>
        <view class="skin-body">
          <view v-if="skinView.hasReport" class="skin-summary">
            <view class="skin-type-pill">
              <text class="skin-type-text">{{ skinView.skinType }}</text>
            </view>
            <text v-if="skinView.concern" class="skin-concern">{{ skinView.concern }}</text>
          </view>
          <text v-else class="card-hint">{{ skinView.hint }}</text>

          <view class="pill-soft" @tap="goToSkin">
            <text class="pill-soft-text">AI 测肤</text>
          </view>
        </view>
      </view>

      <!-- L3②：我的门店 + 专属美容师（纯白轻卡，去黄绿渐变与卡中套卡） -->
      <view class="service-card service-card-tap" @tap="goMyStore">
        <template v-if="storeView.bound">
          <view class="card-head">
            <view class="card-title-row card-title-grow">
              <UiIcon name="store" :size="32" :color="MC_COLORS.ink" :stroke="1.6" />
              <text class="card-title card-title-ellipsis serif-display">{{
                storeView.storeName
              }}</text>
            </view>
            <view class="card-link">
              <text class="card-link-text">{{ storeView.actionText }}</text>
              <UiIcon name="chevronRight" :size="24" :color="MC_COLORS.purple" :stroke="1.7" />
            </view>
          </view>

          <text v-if="storeView.storeAddress" class="store-addr">{{ storeView.storeAddress }}</text>

          <view class="hairline" />

          <view v-if="storeView.staff" class="staff-row">
            <image
              v-if="storeView.staff.avatar"
              class="staff-avatar"
              :src="storeView.staff.avatar"
              mode="aspectFill"
            />
            <view v-else class="staff-avatar staff-avatar-fallback">
              <text class="staff-avatar-letter serif-display">{{ storeView.staff.initial }}</text>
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
            <UiIcon name="chevronRight" :size="26" :color="MC_COLORS.muteLight" :stroke="1.7" />
          </view>

          <view v-else class="staff-guide-row">
            <text class="card-hint">{{ storeView.hint }}</text>
            <view class="card-link">
              <text class="card-link-text">去添加</text>
              <UiIcon name="chevronRight" :size="24" :color="MC_COLORS.purple" :stroke="1.7" />
            </view>
          </view>
        </template>

        <view v-else class="store-unbound-row">
          <view class="store-unbound-main">
            <view class="card-title-row">
              <UiIcon name="store" :size="32" :color="MC_COLORS.ink" :stroke="1.6" />
              <text class="card-title serif-display">我的门店</text>
            </view>
            <text class="card-hint store-unbound-hint">{{ storeView.hint }}</text>
          </view>
          <view class="pill-outline">
            <text class="pill-outline-text">{{ storeView.actionText }}</text>
          </view>
        </view>
      </view>

      <!-- L4：小芬 · 今日为你（视觉轻融化，复用父页已拉取数据避免重复请求） -->
      <view class="today-section">
        <TodayForYouCard ref="todayCardRef" defer-mount-fetch />
      </view>

      <!-- L5：精简工具与账户卡（7 行极简线性图标，彻底告别单字紫色方块） -->
      <view class="menu-card">
        <view class="menu-item" @tap="goToLedger">
          <UiIcon name="points" :size="36" :color="MC_COLORS.ink2" :stroke="1.6" />
          <text class="menu-label">积分明细</text>
          <UiIcon name="chevronRight" :size="26" :color="MC_COLORS.muteLight" :stroke="1.7" />
        </view>
        <view class="menu-item" @tap="goToServiceProfile">
          <UiIcon name="file" :size="36" :color="MC_COLORS.ink2" :stroke="1.6" />
          <text class="menu-label">服务档案</text>
          <UiIcon name="chevronRight" :size="26" :color="MC_COLORS.muteLight" :stroke="1.7" />
        </view>
        <view class="menu-item" @tap="goToServiceFeed">
          <UiIcon name="bell" :size="36" :color="MC_COLORS.ink2" :stroke="1.6" />
          <text class="menu-label">服务动态</text>
          <UiIcon name="chevronRight" :size="26" :color="MC_COLORS.muteLight" :stroke="1.7" />
        </view>
        <view class="menu-item" @tap="goToStaff">
          <UiIcon name="advisor" :size="36" :color="MC_COLORS.ink2" :stroke="1.6" />
          <text class="menu-label">专属顾问</text>
          <UiIcon name="chevronRight" :size="26" :color="MC_COLORS.muteLight" :stroke="1.7" />
        </view>
        <view class="menu-item" @tap="goToService">
          <UiIcon name="chat" :size="36" :color="MC_COLORS.ink2" :stroke="1.6" />
          <text class="menu-label">在线咨询</text>
          <UiIcon name="chevronRight" :size="26" :color="MC_COLORS.muteLight" :stroke="1.7" />
        </view>
        <view class="menu-item" @tap="goToAddress">
          <UiIcon name="pin" :size="36" :color="MC_COLORS.ink2" :stroke="1.6" />
          <text class="menu-label">收货地址</text>
          <UiIcon name="chevronRight" :size="26" :color="MC_COLORS.muteLight" :stroke="1.7" />
        </view>
        <view class="menu-item" @tap="goToSettings">
          <UiIcon name="sliders" :size="36" :color="MC_COLORS.ink2" :stroke="1.6" />
          <text class="menu-label">偏好与授权</text>
          <UiIcon name="chevronRight" :size="26" :color="MC_COLORS.muteLight" :stroke="1.7" />
        </view>
      </view>

      <!-- L6：克制退出按钮 + 底部居中法务文字链 -->
      <view v-if="isLoggedIn" class="logout-btn" @tap="handleLogout">
        <text class="logout-text">退出登录</text>
      </view>

      <view class="legal-row">
        <text class="legal-link" @tap="goToAgreement('user')">用户协议</text>
        <text class="legal-sep">·</text>
        <text class="legal-link" @tap="goToAgreement('privacy')">隐私政策</text>
      </view>

      <view class="version-row" @tap="showVersionDetail">
        <text class="version-text">{{ versionLine }}</text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
}

.page-body {
  /* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
  padding: 12rpx 32rpx calc(env(safe-area-inset-bottom) + 240rpx);
  box-sizing: border-box;
}

/* L1：一体化会员身份卡 + 资产栏（32rpx 圆角，通透珍珠淡紫 / 香槟金） */
.mem-shell {
  --hero-bg: linear-gradient(155deg, #{$mc-paper} 0%, #{$mc-lilac-tint} 62%, #{$mc-lilac} 100%);
  --shell-border: rgba(210, 194, 232, 0.55);
  --badge-bg: rgba(255, 255, 255, 0.9);
  --badge-border: rgba(210, 194, 232, 0.85);
  --badge-text: #{$mc-purple};
  --status-text: #{$mc-purple};
  --track-bg: rgba(110, 71, 176, 0.12);
  --fill-bg: linear-gradient(90deg, #{$mc-purple-mist}, #{$mc-purple});
  --shell-shadow: 0 12rpx 32rpx rgba(79, 61, 120, 0.06);

  border-radius: 32rpx;
  overflow: hidden;
  background: var(--hero-bg);
  border: 1rpx solid var(--shell-border);
  box-shadow: var(--shell-shadow);
  margin-bottom: 24rpx;

  &.theme-gold {
    --hero-bg: linear-gradient(155deg, #fffdf8 0%, #f9f1de 62%, #f4e7ca 100%);
    --shell-border: rgba(214, 186, 134, 0.55);
    --badge-border: rgba(190, 156, 94, 0.45);
    --badge-text: #8a6a2e;
    --status-text: #8a6a2e;
    --track-bg: rgba(154, 122, 60, 0.16);
    --fill-bg: linear-gradient(90deg, #d4b47c, #9a7a3c);
    --shell-shadow: 0 12rpx 32rpx rgba(146, 116, 60, 0.08);
  }
}

.mem-hero {
  padding: 32rpx 28rpx 28rpx;
}

.mem-identity {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.mem-avatar {
  width: 88rpx;
  height: 88rpx;
  border-radius: 50%;
  flex-shrink: 0;
  border: 2rpx solid rgba(255, 255, 255, 0.95);
  box-shadow: 0 4rpx 12rpx rgba(79, 61, 120, 0.08);
}

.mem-avatar-fallback,
.mem-avatar-guest {
  background: #efe8f7;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mem-avatar-letter {
  font-size: 34rpx;
  font-weight: 700;
  color: #6e47b0;
  line-height: 1;
}

.mem-identity-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.mem-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}

.mem-name {
  font-size: 36rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.level-badge {
  flex-shrink: 0;
  background: var(--badge-bg);
  border: 1rpx solid var(--badge-border);
  border-radius: 999rpx;
  padding: 4rpx 16rpx;
}

.level-badge-text {
  font-size: 20rpx;
  font-weight: 600;
  color: var(--badge-text);
  letter-spacing: 0.5rpx;
}

.mem-edit-link {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 2rpx;
  padding: 10rpx 4rpx 10rpx 12rpx;
  align-self: flex-start;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.mem-edit-text {
  font-size: 22rpx;
  color: #5c5c64;
}

.mem-guest-sub {
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.45;
}

.mem-status {
  font-size: 24rpx;
  font-weight: 600;
  color: var(--status-text);
  line-height: 1.4;
}

.mem-status-muted {
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.4;
}

.mem-status-error {
  &:active {
    opacity: 0.65;
  }
}

.mem-progress-wrap {
  margin-top: 22rpx;
}

.mem-progress-track {
  height: 6rpx;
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

.mem-meta {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #5c5c64;
  line-height: 1.4;
}

/* 未登录唯一主 CTA：黑 pill #1c1c22（DESIGN.md Buttons 规范） */
.mem-login-cta {
  margin-top: 24rpx;
  height: 80rpx;
  background: #1c1c22;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    transform 0.2s ease,
    opacity 0.2s ease;

  &:active {
    transform: scale(0.98);
    opacity: 0.88;
  }
}

.mem-login-cta-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 2rpx;
}

/* 融合资产条：发丝线分隔，三等分 */
.mem-stats {
  display: flex;
  align-items: stretch;
  background: rgba(255, 255, 255, 0.72);
  border-top: 1rpx solid $mc-rule;
  padding: 22rpx 0;
}

.mem-stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6rpx;
  transition: opacity 0.2s ease;

  & + .mem-stat {
    border-left: 1rpx solid $mc-rule;
  }

  &:active {
    opacity: 0.65;
  }
}

.mem-stat-num {
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
}

.mem-stat-label {
  font-size: 22rpx;
  color: #5c5c64;
  line-height: 1.3;
}

/* L2：首屏 4 宫格高频金刚位 */
.quick-grid {
  display: flex;
  align-items: stretch;
  background: #ffffff;
  border: 1rpx solid $mc-rule;
  border-radius: 32rpx;
  box-shadow: 0 8rpx 28rpx rgba(42, 42, 46, 0.04);
  padding: 24rpx 8rpx;
  margin-bottom: 24rpx;
}

.quick-cell {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12rpx;
  padding: 6rpx 0;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.65;
  }
}

.quick-label {
  font-size: 22rpx;
  font-weight: 500;
  color: #2a2a2e;
  line-height: 1.3;
}

/* L3：专属服务双卡（统一纯白轻卡，去彩色渐变与卡中套卡） */
.service-card {
  background: #ffffff;
  border: 1rpx solid $mc-rule;
  border-radius: 32rpx;
  box-shadow: 0 8rpx 28rpx rgba(42, 42, 46, 0.04);
  padding: 28rpx;
  margin-bottom: 24rpx;
}

.service-card-tap {
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.card-title-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}

.card-title-grow {
  flex: 1;
}

.card-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.35;
  letter-spacing: 0.5rpx;
}

.card-title-ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-link {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 2rpx;
  padding: 6rpx 0 6rpx 10rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.card-link-text {
  font-size: 24rpx;
  font-weight: 500;
  color: #6e47b0;
  line-height: 1.3;
}

.card-hint {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.5;
}

/* 肌肤档案卡内容行 */
.skin-body {
  margin-top: 20rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.skin-summary {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12rpx;
}

.skin-type-pill {
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 6rpx 18rpx;
}

.skin-type-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
  line-height: 1.3;
}

.skin-concern {
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.4;
}

/* 克制的浅紫小胶囊（AI 测肤） */
.pill-soft {
  flex-shrink: 0;
  height: 58rpx;
  padding: 0 28rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.72;
  }
}

.pill-soft-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}

/* 克制的描边小胶囊（未绑门店：领券绑店） */
.pill-outline {
  flex-shrink: 0;
  height: 58rpx;
  padding: 0 26rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #d2c2e8;
  display: flex;
  align-items: center;
  justify-content: center;
}

.pill-outline-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}

/* 门店 + 专属美容师卡内容 */
.store-addr {
  display: block;
  margin-top: 8rpx;
  padding-left: 44rpx;
  font-size: 22rpx;
  color: #5c5c64;
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hairline {
  height: 1rpx;
  background: $mc-surface-soft;
  margin: 22rpx 0;
}

.staff-row {
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.staff-avatar {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.7);
  flex-shrink: 0;
}

.staff-avatar-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}

.staff-avatar-letter {
  font-size: 30rpx;
  font-weight: 700;
  color: #6e47b0;
  line-height: 1;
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
  color: #6e47b0;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 2rpx 14rpx;
}

.staff-sub {
  font-size: 22rpx;
  color: #5c5c64;
  line-height: 1.4;
}

.staff-guide-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.store-unbound-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.store-unbound-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.store-unbound-hint {
  display: block;
}

/* L4：今日为你卡间距 */
.today-section {
  margin-bottom: 24rpx;
}

/* L5：精简工具与账户卡（7 行线性图标） */
.menu-card {
  background: #ffffff;
  border: 1rpx solid $mc-rule;
  border-radius: 32rpx;
  box-shadow: 0 8rpx 28rpx rgba(42, 42, 46, 0.04);
  padding: 0 28rpx;
  margin-bottom: 28rpx;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 20rpx;
  min-height: 94rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx solid $mc-rule;
  transition: opacity 0.2s ease;

  &:last-child {
    border-bottom: none;
  }

  &:active {
    opacity: 0.65;
  }
}

.menu-label {
  flex: 1;
  font-size: 28rpx;
  font-weight: 400;
  color: #2a2a2e;
  line-height: 1.4;
}

/* L6：克制退出按钮 + 底部居中法务文字链 */
.logout-btn {
  height: 84rpx;
  background: #ffffff;
  border: 1rpx solid $mc-rule;
  border-radius: 32rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 28rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.7;
  }
}

.logout-text {
  font-size: 26rpx;
  font-weight: 500;
  color: $mc-danger;
}

.legal-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12rpx;
  padding: 8rpx 0 16rpx;
}

.legal-link {
  font-size: 22rpx;
  color: #5c5c64;
  padding: 12rpx 8rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.legal-sep {
  font-size: 22rpx;
  color: #8a8a92;
}

.version-row {
  display: flex;
  justify-content: center;
  padding: 0 0 8rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.version-text {
  font-size: 20rpx;
  color: $mc-mute;
  line-height: 1.4;
  letter-spacing: 0.5rpx;
}
</style>
