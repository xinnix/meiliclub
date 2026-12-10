<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'
import type { MallProduct, MallRecommendProduct } from '@/api/mall'
import type { SkinReportView } from '@/api/skin'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, onMounted, ref } from 'vue'
import { articleApi } from '@/api/article'
import { channelApi } from '@/api/channel'
import { parseCodeFromUrl } from '@/api/itemcode'
import { formatPrice, mallApi, productApi } from '@/api/mall'
import { pointsApi } from '@/api/points'
import { skinApi } from '@/api/skin'

definePage({
  type: 'home',
  layout: 'default',
  style: {
    enablePullDownRefresh: true,
    backgroundColor: '#F6F5F8',
  },
})

const statusBarHeight = ref(0)
const isLoggedIn = ref(false)
/** 区块加载失败标记：失败显示可重试错误行，而不是让区块凭空消失 */
const articlesError = ref(false)
const productsError = ref(false)
const articles = ref<ArticleListItem[]>([])
const recommendProducts = ref<MallRecommendProduct[]>([])
const userInfo = ref<{ nickname?: string; avatar?: string; username?: string }>({})
const pointsBalance = ref<number | null>(null)

// ─── 今日为你卡 ───────────────────────────────────────────────
const greeting = ref('')
/** 已绑美容师（state a）；binding 失败/未绑为 null → 降级引导态 */
const boundStaff = ref<{ name: string; title: string | null; avatar: string | null } | null>(null)
/** 绑定门店名（state a 副行 / state b 带店名） */
const boundStoreName = ref('')
/** 可用券计数（同一次 myCoupons 派生；口径同 store/bound.vue） */
const issuedStoreCouponCount = ref(0)
const redeemCouponCount = ref(0)
/** 最新测肤报告（今日一句 ② 与报告 chip） */
const latestReport = ref<SkinReportView | null>(null)

const pinnedArticle = computed(() => articles.value[0])
const listArticles = computed(() => articles.value.slice(1))
/** 昵称优先；微信静默注册的 wx_ 前缀 username 不直接展示；超 8 字截断 */
const displayName = computed(() => {
  const n = userInfo.value.nickname?.trim()
  if (n) return n.length > 8 ? `${n.slice(0, 8)}…` : n
  const u = userInfo.value.username
  if (u && !u.startsWith('wx_')) return u.length > 8 ? `${u.slice(0, 8)}…` : u
  return '美丽俱乐部会员'
})

/** 兜底品牌句变体：优雅不营销，按日期轮换保持稳定 */
const BRAND_LINES = ['今天，从善待自己开始', '好状态，是一天一天养出来的', '记得自己，才帮得上自己']

/** 今日一句：券 > 测肤报告 > 品牌句兜底（数据驱动优先级） */
const todayLine = computed(() => {
  if (issuedStoreCouponCount.value > 0) {
    return `你有 ${issuedStoreCouponCount.value} 张到店券待使用`
  }
  if (latestReport.value) {
    return `最新报告：${latestReport.value.skinType}肤质 · ${formatDate(latestReport.value.reportedAt)}`
  }
  return BRAND_LINES[new Date().getDate() % BRAND_LINES.length]
})

/** 快捷 chips：全部为空（或对应数据加载失败）整组隐藏 */
const hasChips = computed(
  () => issuedStoreCouponCount.value > 0 || redeemCouponCount.value > 0 || !!latestReport.value,
)

onMounted(() => {
  const systemInfo = uni.getSystemInfoSync()
  statusBarHeight.value = systemInfo.statusBarHeight || 0
})

/** 按时段问候；onShow 重算（computed 不追踪时间，跨时段不刷新） */
function computeGreeting(): string {
  const h = new Date().getHours()
  if (h < 12) return '早上好'
  if (h < 18) return '下午好'
  return '晚上好'
}

/** 姓名首字圆块兜底（同 store/bound.vue avatarLetter 惯例） */
function avatarLetter(name: string): string {
  return name.trim().slice(0, 1) || '美'
}

onShow(() => {
  const token = uni.getStorageSync('token')
  isLoggedIn.value = !!token
  greeting.value = computeGreeting()

  if (token) {
    const stored = uni.getStorageSync('userInfo')
    if (stored) userInfo.value = stored
    loadMemberSnapshot()
  } else {
    resetMemberSnapshot()
  }

  loadArticles()
  loadRecommendProducts()
})

onPullDownRefresh(async () => {
  const tasks: Promise<void>[] = [loadArticles(), loadRecommendProducts()]
  if (isLoggedIn.value) {
    tasks.push(loadPoints(), loadBinding(), loadCoupons(), loadReports())
  }
  await Promise.all(tasks)
  uni.stopPullDownRefresh()
})

/** 未登录：清空会员态（今日卡只剩问候 + 品牌句 + 顾问引导行） */
function resetMemberSnapshot() {
  userInfo.value = {}
  pointsBalance.value = null
  boundStaff.value = null
  boundStoreName.value = ''
  issuedStoreCouponCount.value = 0
  redeemCouponCount.value = 0
  latestReport.value = null
}

/** 登录态并行拉会员快照；每块独立 try/catch，单块失败只降级自己 */
function loadMemberSnapshot() {
  void loadPoints()
  void loadBinding()
  void loadCoupons()
  void loadReports()
}

/** 积分快照：首页只取余额（成长值/等级明细归「我的」页） */
async function loadPoints() {
  try {
    const res = await pointsApi.getSummary()
    pointsBalance.value = res.data?.pointsBalance ?? 0
  } catch {
    pointsBalance.value = null
  }
}

/** 渠道绑定：已绑→美容师行（a 态）；失败/未绑静默降级引导态（b/c 态，401 属预期） */
async function loadBinding() {
  try {
    const res = await channelApi.getBinding()
    const binding = res.data?.binding
    const staff = binding?.storeStaff
    boundStaff.value = staff
      ? { name: staff.name, title: staff.title ?? null, avatar: staff.avatar?.trim() || null }
      : null
    boundStoreName.value = binding?.store?.name || ''
  } catch {
    boundStaff.value = null
    boundStoreName.value = ''
  }
}

/** 券快照：STORE_VISIT+ISSUED 待用数（今日一句①）与可用兑换卡数 */
async function loadCoupons() {
  try {
    const res = await mallApi.myCoupons()
    const list = res.data || []
    issuedStoreCouponCount.value = list.filter(
      (c) => c.kind === 'STORE_VISIT' && c.status === 'ISSUED',
    ).length
    redeemCouponCount.value = list.filter(
      (c) => c.kind === 'REDEEM' && c.status === 'ISSUED',
    ).length
  } catch {
    issuedStoreCouponCount.value = 0
    redeemCouponCount.value = 0
  }
}

/** 测肤快照：最新一条（列表按报告时间倒序） */
async function loadReports() {
  try {
    const res = await skinApi.listReports()
    latestReport.value = (res.data || [])[0] ?? null
  } catch {
    latestReport.value = null
  }
}

async function loadArticles() {
  try {
    const res = await articleApi.list(20)
    articles.value = res.data || []
    articlesError.value = false
  } catch (error) {
    console.error('加载资讯失败:', error)
    articles.value = []
    articlesError.value = true
  }
}

async function loadRecommendProducts() {
  try {
    const res = await productApi.listRecommendations()
    recommendProducts.value = res.data || []
    productsError.value = false
  } catch (error) {
    console.error('加载推荐商品失败:', error)
    recommendProducts.value = []
    productsError.value = true
  }
}

function formatDate(dateStr?: string) {
  if (!dateStr) return ''
  return dateStr.slice(0, 10).replace(/-/g, '.')
}

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

/** 专属顾问：一对一顾问页（未登录引导行） */
function goToStaff() {
  uni.navigateTo({ url: '/pages/staff/index' })
}

/** 她的门店：已绑美容师行 */
function goToMyStore() {
  uni.navigateTo({ url: '/pages/store/bound' })
}

/** 引导绑店：领券选店 */
function goToStoreClaim() {
  uni.navigateTo({ url: '/pages/store/claim' })
}

/** 券包：到店券 + 兑换卡两分区 */
function goToCoupons() {
  uni.navigateTo({ url: '/pages/coupons/index' })
}

/** 测肤记录：switchTab 不能带 query，用 storage 标记（同 profile 页惯例） */
function goToSkinRecords() {
  uni.setStorageSync('skinTab', 'record')
  uni.switchTab({ url: '/pages/skin/index' })
}

function goToArticle(article: ArticleListItem) {
  uni.navigateTo({ url: `/pages/article/detail?id=${article.id}` })
}

function goToProduct(product: MallProduct) {
  uni.navigateTo({ url: `/pages/product/detail?slug=${product.slug}` })
}

function goToMall() {
  uni.switchTab({ url: '/pages/mall/index' })
}

/** 应用内扫码入口：uni.scanCode 拿到码链接原文 → 交 /pages/scan 走品牌路由旅程（匿名可扫，登录门槛在领取一步） */
function startScan() {
  uni.scanCode({
    success: (res) => {
      const raw = res.result ?? ''
      const code = parseCodeFromUrl(raw)
      if (!code) {
        uni.showToast({ title: '未识别到产品码', icon: 'none' })
        return
      }
      uni.navigateTo({ url: `/pages/scan/index?q=${encodeURIComponent(raw)}` })
    },
    // 用户取消扫码不打扰
    fail: () => {},
  })
}

function goToPoints() {
  if (isLoggedIn.value) {
    uni.navigateTo({ url: '/pages/points/index' })
  } else {
    goToLogin()
  }
}
</script>

<template>
  <view class="page-root">
    <!-- 顶栏：logo -->
    <view
      class="top-bar-bg sticky top-0 z-50 flex items-center px-4 py-3"
      :style="{ paddingTop: `${statusBarHeight}px` }"
    >
      <image class="logo-image" src="/static/logo.png" mode="aspectFit" />
    </view>

    <!-- 品牌带：wordmark + slogan + 黑 pill CTA（演示 brand-band：LUOLIH-FEN 衬线字标领起） -->
    <view class="brand-band">
      <view class="brand-band-main">
        <text class="brand-wordmark">LUOLIH-FEN</text>
        <text class="brand-slogan">记得你，才帮得上你</text>
        <text class="brand-sub">美丽俱乐部 · 你的会员服务中心</text>
      </view>
      <view class="brand-cta" @tap="startScan">
        <text class="brand-cta-text">扫码领积分</text>
      </view>
    </view>

    <!-- 今日为你主卡：问候 + 今日一句 + 专属美容师三态 + 快捷 chips（会员资产明细归「我的」） -->
    <view class="px-4 pt-3">
      <view class="today-card">
        <view class="greet-row">
          <text class="greet-text">{{
            isLoggedIn ? `${greeting}，${displayName}` : '你好，新朋友'
          }}</text>
          <view class="points-chip" @tap="goToPoints">
            <text v-if="isLoggedIn" class="points-chip-num">{{
              pointsBalance !== null ? pointsBalance : '···'
            }}</text>
            <text v-else class="points-chip-num">登录</text>
            <text class="points-chip-label">积分</text>
          </view>
        </view>

        <text class="today-line">{{ todayLine }}</text>

        <!-- 专属美容师行三态（同屏只出现一个）：a 已绑 / b 已登录未绑引导 / c 未登录顾问 -->
        <view v-if="isLoggedIn && boundStaff" class="advisor-row" @tap="goToMyStore">
          <image
            v-if="boundStaff.avatar"
            class="advisor-avatar"
            :src="boundStaff.avatar"
            mode="aspectFill"
          />
          <view v-else class="advisor-avatar advisor-avatar-fallback">
            <text class="advisor-avatar-letter">{{ avatarLetter(boundStaff.name) }}</text>
          </view>
          <view class="advisor-meta">
            <view class="advisor-name-row">
              <text class="advisor-name">{{ boundStaff.name }}</text>
              <text v-if="boundStaff.title" class="advisor-title">{{ boundStaff.title }}</text>
            </view>
            <text v-if="boundStoreName" class="advisor-sub">{{ boundStoreName }}</text>
          </view>
          <text class="advisor-link">她的门店 ›</text>
        </view>

        <view v-else-if="isLoggedIn" class="advisor-row" @tap="goToStoreClaim">
          <view class="advisor-avatar advisor-avatar-fallback">
            <text class="advisor-avatar-plus">+</text>
          </view>
          <view class="advisor-meta">
            <text class="advisor-name">到店扫码，加你的专属美容师</text>
            <text v-if="boundStoreName" class="advisor-sub">{{ boundStoreName }}</text>
          </view>
          <text class="advisor-link">去绑定 ›</text>
        </view>

        <view v-else class="advisor-row" @tap="goToStaff">
          <view class="advisor-avatar advisor-avatar-fallback">
            <text class="advisor-avatar-letter">顾</text>
          </view>
          <view class="advisor-meta">
            <text class="advisor-name">专属顾问</text>
            <text class="advisor-sub">一对一 · 懂你所需</text>
          </view>
          <text class="advisor-link">了解更多 ›</text>
        </view>

        <!-- 快捷 chips：空/加载失败整组隐藏 -->
        <view v-if="hasChips" class="chips-row">
          <view v-if="issuedStoreCouponCount > 0" class="chip" @tap="goToCoupons">
            <text class="chip-text">待用券 {{ issuedStoreCouponCount }}</text>
          </view>
          <view v-if="latestReport" class="chip" @tap="goToSkinRecords">
            <text class="chip-text">测肤报告</text>
          </view>
          <view v-if="redeemCouponCount > 0" class="chip" @tap="goToCoupons">
            <text class="chip-text">兑换卡</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 今日好物：处方化推荐 -->
    <view v-if="productsError" class="section-error" @tap="loadRecommendProducts">
      <text class="section-error-text">今日推荐加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="recommendProducts.length > 0" class="px-4 pt-5">
      <view class="section-header flex items-center justify-between">
        <text class="section-title">今日好物</text>
        <view class="flex items-center gap-1" @tap="goToMall">
          <text class="more-text">全部好物</text>
          <text class="more-arrow">›</text>
        </view>
      </view>
      <scroll-view class="mt-3 whitespace-nowrap" scroll-x :show-scrollbar="false">
        <view class="inline-flex gap-3">
          <view
            v-for="product in recommendProducts"
            :key="product.id"
            class="recommend-card inline-block overflow-hidden rounded-xl"
            @tap="goToProduct(product)"
          >
            <view class="recommend-cover-wrap">
              <image
                class="recommend-cover w-full"
                :src="product.coverImage || '/static/logo-mark.png'"
                mode="aspectFill"
              />
            </view>
            <view class="p-2.5">
              <text class="recommend-name block">{{ product.name }}</text>
              <!-- 理由优先:选品信号命中展示理由(◦ 前缀玫瑰色),缺失回落商品卖点 -->
              <text
                v-if="product.reason?.text || product.shortDescription"
                class="recommend-reason block"
                :class="{ 'recommend-reason--why': !!product.reason?.text }"
              >
                {{ product.reason?.text ? `◦ ${product.reason.text}` : product.shortDescription }}
              </text>
              <view class="recommend-price-row">
                <text class="recommend-price">¥{{ formatPrice(product.priceFen) }}</text>
                <text
                  v-if="product.originalPriceFen && product.originalPriceFen > product.priceFen"
                  class="recommend-price-original"
                >
                  ¥{{ formatPrice(product.originalPriceFen) }}
                </text>
              </view>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- 视频号直播卡：今日好物之后、精选内容之前；直播中/预告两态，未配置 sph id、接口不可用（100008 等）时整体不渲染 -->
    <ChannelsLiveCard />

    <!-- 精选内容：失败显示可重试错误行，不让区块凭空消失 -->
    <view v-if="articlesError" class="section-error section-error-last" @tap="loadArticles">
      <text class="section-error-text">精选内容加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="articles.length > 0" class="home-bottom-pad px-4 pt-5">
      <view class="section-header">
        <text class="section-title">精选内容</text>
      </view>

      <!-- 置顶大卡 -->
      <view
        v-if="pinnedArticle"
        class="article-hero mt-3 overflow-hidden rounded-xl"
        @tap="goToArticle(pinnedArticle)"
      >
        <image
          class="hero-cover w-full"
          :src="pinnedArticle.coverImage || '/static/logo-mark.png'"
          mode="aspectFill"
        />
        <view class="p-4">
          <view class="flex items-center gap-2">
            <view v-if="pinnedArticle.category" class="category-tag">
              <text class="category-tag-text">{{ pinnedArticle.category }}</text>
            </view>
            <text v-if="pinnedArticle.isPinned" class="pin-badge">置顶</text>
          </view>
          <text class="hero-title mt-2 block">{{ pinnedArticle.title }}</text>
          <text v-if="pinnedArticle.summary" class="hero-summary mt-1 block">
            {{ pinnedArticle.summary }}
          </text>
          <text class="hero-meta mt-2 block">{{ formatDate(pinnedArticle.publishedAt) }}</text>
        </view>
      </view>

      <!-- 文章行卡列表 -->
      <view class="mt-3 flex flex-col gap-3">
        <view
          v-for="article in listArticles"
          :key="article.id"
          class="article-row flex gap-3 overflow-hidden rounded-xl p-3"
          @tap="goToArticle(article)"
        >
          <image
            class="row-cover h-160rpx w-160rpx flex-shrink-0 rounded-lg"
            :src="article.coverImage || '/static/logo-mark.png'"
            mode="aspectFill"
          />
          <view class="min-w-0 flex flex-1 flex-col justify-between">
            <text class="row-title">{{ article.title }}</text>
            <view class="flex flex-col gap-1">
              <text v-if="article.summary" class="row-summary">{{ article.summary }}</text>
              <view class="flex items-center gap-2">
                <text v-if="article.category" class="row-meta">{{ article.category }}</text>
                <text class="row-meta">{{ formatDate(article.publishedAt) }}</text>
                <text v-if="article.viewCount" class="row-meta">{{ article.viewCount }} 阅读</text>
              </view>
            </view>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
}

/* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
.home-bottom-pad {
  padding-bottom: calc(env(safe-area-inset-bottom) + 240rpx);
}

.top-bar-bg {
  background: rgba(246, 245, 248, 0.95);
}

/* 品牌带：衬线 slogan + 黑 pill CTA（演示 brand-band：文字为主角，图下不压图） */
.brand-band {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24rpx;
  margin: 20rpx 32rpx 0;
}

.brand-band-main {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  min-width: 0;
}

/* 字标（演示 LUOLIH-FEN：衬线 + 大字距，品牌带的第一行） */
.brand-wordmark {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 24rpx;
  letter-spacing: 8rpx;
  color: #8a8a92;
}

.brand-slogan {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 36rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 2rpx;
}

.brand-sub {
  font-size: 22rpx;
  color: #8a8a92;
  letter-spacing: 1rpx;
}

.brand-cta {
  flex-shrink: 0;
  background: #1c1c22;
  border-radius: 999rpx;
  padding: 20rpx 32rpx;
  transition: transform 0.2s ease;

  &:active {
    transform: scale(0.97);
  }
}

.brand-cta-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 2rpx;
}

/* 今日为你主卡：lilac 渐变（对齐原 member-card 品牌紫系材质：圆角 40rpx + 发丝线 + 轻投影） */
.today-card {
  background: linear-gradient(180deg, #f7f4f8, #efebf3);
  border-radius: 40rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.55);
  box-shadow: 0 12rpx 32rpx rgba(79, 61, 120, 0.06);
  padding: 30rpx 28rpx;
}

.greet-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.greet-text {
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 今日一句：衬线 display */
.today-line {
  display: block;
  margin-top: 22rpx;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}

/* 积分快照 chip：小号衬线数字 + 积分小字（不再大数字铺张；未登录显示「登录」） */
.points-chip {
  display: flex;
  align-items: baseline;
  gap: 6rpx;
  background: rgba(255, 255, 255, 0.7);
  border: 1rpx solid rgba(210, 194, 232, 0.8);
  border-radius: 999rpx;
  padding: 10rpx 22rpx;
  flex-shrink: 0;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.points-chip-num {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.points-chip-label {
  font-size: 20rpx;
  color: #6e47b0;
}

/* 专属美容师行三态：a 已绑（头像/首字兜底）/ b 引导绑店 / c 未登录顾问 */
.advisor-row {
  margin-top: 26rpx;
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 20rpx;
  background: rgba(255, 255, 255, 0.72);
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  border-radius: 28rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.advisor-avatar {
  width: 76rpx;
  height: 76rpx;
  border-radius: 50%;
  background: #efe8f7;
  border: 2rpx solid rgba(210, 194, 232, 0.8);
  flex-shrink: 0;
}

.advisor-avatar-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}

.advisor-avatar-letter {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #6e47b0;
}

.advisor-avatar-plus {
  font-size: 36rpx;
  font-weight: 400;
  color: #6e47b0;
  line-height: 1;
}

.advisor-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  overflow: hidden;
}

.advisor-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  overflow: hidden;
}

.advisor-name {
  font-size: 26rpx;
  font-weight: 700;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.advisor-title {
  font-size: 20rpx;
  color: #6e47b0;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 2rpx 12rpx;
  flex-shrink: 0;
}

.advisor-sub {
  font-size: 22rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.advisor-link {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
  flex-shrink: 0;
}

/* 快捷 chips：可选项，空/加载失败整组隐藏 */
.chips-row {
  margin-top: 20rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.chip {
  background: rgba(110, 71, 176, 0.08);
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  border-radius: 999rpx;
  padding: 10rpx 24rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.7;
  }
}

.chip-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
}

.logo-image {
  width: 200rpx;
  height: 80rpx;
}

/* 区块标题：衬线（演示 serif 标题语言） */
.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.section-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}

.more-text {
  font-size: 24rpx;
  color: #8a8a92;
}

.more-arrow {
  font-size: 28rpx;
  color: #8a8a92;
}

/* 精选内容 */
.article-hero {
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  box-shadow: 0 10rpx 28rpx rgba(79, 61, 120, 0.05);

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.hero-cover {
  height: 340rpx;
}

.hero-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.hero-summary {
  font-size: 24rpx;
  color: #8a8a92;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.hero-meta {
  font-size: 22rpx;
  color: #5c5c64;
}

.category-tag {
  background: #efe8f7;
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
}

.category-tag-text {
  font-size: 20rpx;
  color: #6e47b0;
  font-weight: 600;
}

.pin-badge {
  font-size: 20rpx;
  color: #6e47b0;
  font-weight: 700;
}

/* 文章行卡 */
.article-row {
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.row-cover {
  background: rgba(110, 71, 176, 0.08);
}

.row-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.row-summary {
  font-size: 22rpx;
  color: #8a8a92;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
}

.row-meta {
  font-size: 22rpx;
  color: #5c5c64;
}

/* 为你推荐 */
.recommend-card {
  width: 240rpx;
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  white-space: normal;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.recommend-cover-wrap {
  position: relative;
}

.recommend-cover {
  height: 240rpx;
}

/* 推荐理由行:reason 缺失回落 short_description,最多两行截断 */
.recommend-reason {
  margin-top: 4rpx;
  font-size: 20rpx;
  color: #8a8a92;
  line-height: 1.4;
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

/* 理由命中变体:品牌紫细字 + ◦ 前缀(理由优先替换,缺失回落灰色卖点行) */
.recommend-reason--why {
  color: #6e47b0;
}

.recommend-price-row {
  margin-top: 6rpx;
  display: flex;
  align-items: baseline;
  gap: 8rpx;
}

.recommend-price {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.recommend-price-original {
  font-size: 20rpx;
  color: #b6b2bc;
  text-decoration: line-through;
}

.recommend-name {
  font-size: 24rpx;
  font-weight: 600;
  color: #2a2a2e;
  line-height: 1.4;
  height: 68rpx;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

/* 区块加载失败错误行：白卡 + 发丝线，整行可点重试 */
.section-error {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  margin: 40rpx 32rpx 0;
  padding: 24rpx;
  background: #ffffff;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 24rpx;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.section-error-last {
  margin-bottom: 32rpx;
}

.section-error-text {
  font-size: 24rpx;
  color: #5c5c64;
}

.section-error-retry {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}
</style>
