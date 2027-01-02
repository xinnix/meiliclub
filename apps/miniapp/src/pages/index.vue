<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'
import type { ChannelSwitchNotice } from '@/api/channel'
import type { GiftCard } from '@/api/points'
import type { WelcomeGiftActiveResult } from '@/api/welcome-gift'
import type { ClaimQueueItem } from '@/utils/coupon-claim'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, onMounted, ref } from 'vue'
import { articleApi } from '@/api/article'
import { channelApi } from '@/api/channel'
import { couponApi } from '@/api/coupon'
import { parseCodeFromUrl } from '@/api/itemcode'
import { giftApi } from '@/api/points'
import { welcomeGiftApi } from '@/api/welcome-gift'
import {
  markArticlePopupDismissed,
  pickBannerArticles,
  pickNormalArticles,
  pickPopupArticle,
} from '@/utils/article-display'
import { isClaimPopupDismissedToday, mergeClaimQueue } from '@/utils/coupon-claim'
import { markSwitchNoticeAckedLocally, pickVisibleSwitchNotice } from '@/utils/switch-notice'
import { isWelcomeGiftPopupDismissedToday } from '@/utils/welcome-gift-popup'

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
const giftsError = ref(false)
const articles = ref<ArticleListItem[]>([])
const gifts = ref<GiftCard[]>([])
const userInfo = ref<{ id?: string; nickname?: string; avatar?: string; username?: string }>({})

// ─── 会员问候与弹窗 ───────────────────────────────────────────
const greeting = ref('')
/** 领券弹窗展示队列（券发放反馈 C2+D2）：onShow 拉 grants+points-notices 合并，非空挂载弹窗逐张展示 */
const pendingClaimQueue = ref<ClaimQueueItem[]>([])
/** 券到账订阅消息模板 id（grants.pending 顶层下发；null=未配置不调订阅授权） */
const subscribeTmplId = ref<string | null>(null)
/** 领券队列是否已判定完毕（避免资讯弹窗先闪一下再被领券弹窗压掉） */
const claimsChecked = ref(false)
/** 本次进入首页待展示的资讯弹窗（displayType=POPUP 或 isPopup=true，且今天未关闭过） */
const articlePopup = ref<ArticleListItem | null>(null)
/** 跨店随美容师切换后的待提示（服务端待提示 + 本地按 bindingId 只提示一次） */
const switchNotice = ref<ChannelSwitchNotice | null>(null)

/** 新人礼状态（未登录亦可拉取公开预览） */
const welcomeGiftData = ref<WelcomeGiftActiveResult | null>(null)
const welcomeGiftChecked = ref(false)
const welcomeGiftPopupVisible = ref(false)

/** 新人礼是否处于可领态（未登录且有活跃礼包，或已登录且 ELIGIBLE / PHONE_REQUIRED） */
const welcomeGiftClaimable = computed(() => {
  const d = welcomeGiftData.value
  if (!d?.pack) return false
  if (!isLoggedIn.value) return true
  return d.claimStatus === 'ELIGIBLE' || d.claimStatus === 'PHONE_REQUIRED'
})

/** 首页新人礼轻入口卡：配置开启且当前可领时显示，领完后自动隐藏 */
const showWelcomeGiftEntry = computed(
  () => Boolean(welcomeGiftData.value?.pack?.showHomeEntry) && welcomeGiftClaimable.value,
)

/** 头图轮播：仅展示类型 BANNER 的资讯（置顶优先，最多 5 条） */
const bannerArticles = computed(() => pickBannerArticles(articles.value))
/** 精选内容列表：仅普通资讯（BANNER 进头图位、POPUP 走弹窗，不重复进列表） */
const normalArticles = computed(() => pickNormalArticles(articles.value))
const pinnedArticle = computed(() => normalArticles.value[0])
const listArticles = computed(() => normalArticles.value.slice(1))
/** 弹窗优先级：跨店切换提示 > 新人礼弹窗 > CouponClaimModal > NewsPopup */
const visibleClaimModal = computed(
  () =>
    !switchNotice.value &&
    welcomeGiftChecked.value &&
    !welcomeGiftPopupVisible.value &&
    pendingClaimQueue.value.length > 0,
)
const visibleArticlePopup = computed(() =>
  !switchNotice.value &&
  welcomeGiftChecked.value &&
  !welcomeGiftPopupVisible.value &&
  claimsChecked.value &&
  pendingClaimQueue.value.length === 0
    ? articlePopup.value
    : null,
)
/** 昵称优先；微信静默注册的 wx_ 前缀 username 不直接展示；超 8 字截断 */
const displayName = computed(() => {
  const n = userInfo.value.nickname?.trim()
  if (n) return n.length > 8 ? `${n.slice(0, 8)}…` : n
  const u = userInfo.value.username
  if (u && !u.startsWith('wx_')) return u.length > 8 ? `${u.slice(0, 8)}…` : u
  return '美丽俱乐部会员'
})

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

onShow(() => {
  const token = uni.getStorageSync('token')
  isLoggedIn.value = !!token
  greeting.value = computeGreeting()

  if (token) {
    const stored = uni.getStorageSync('userInfo')
    if (stored) userInfo.value = stored
    void loadPendingClaims()
    void loadSwitchNotice()
  } else {
    resetMemberSnapshot()
    pendingClaimQueue.value = []
    claimsChecked.value = true
    switchNotice.value = null
  }

  void loadWelcomeGift()
  loadArticles({ withPopup: true })
  loadGifts()
})

onPullDownRefresh(async () => {
  await Promise.all([loadWelcomeGift(), loadArticles(), loadGifts()])
  uni.stopPullDownRefresh()
})

async function loadWelcomeGift() {
  try {
    const res = await welcomeGiftApi.getActive(undefined, { showLoading: false })
    welcomeGiftData.value = res.data
    const pack = res.data?.pack
    const status = res.data?.claimStatus
    const eligible = !isLoggedIn.value || status === 'ELIGIBLE' || status === 'PHONE_REQUIRED'
    const canPopup =
      Boolean(pack?.showHomePopup) && eligible && !isWelcomeGiftPopupDismissedToday(pack?.id)
    welcomeGiftPopupVisible.value = canPopup
  } catch {
    welcomeGiftData.value = null
    welcomeGiftPopupVisible.value = false
  } finally {
    welcomeGiftChecked.value = true
  }
}

function openWelcomeGift(source: 'HOME_POPUP' | 'HOME_ENTRY') {
  const packId = welcomeGiftData.value?.pack?.id
  welcomeGiftPopupVisible.value = false
  const query = packId
    ? `?packId=${encodeURIComponent(packId)}&source=${source}`
    : `?source=${source}`
  uni.navigateTo({ url: `/pages/welcome-gift/index${query}` })
}

/** 未登录：清空会员态 */
function resetMemberSnapshot() {
  userInfo.value = {}
}

/** 跨店切换待提示：拉我的绑定取 switchNotice；失败/无提示静默降级，不打扰首页 */
async function loadSwitchNotice() {
  try {
    const res = await channelApi.getBinding()
    switchNotice.value = pickVisibleSwitchNotice(res.data?.switchNotice ?? null)
  } catch {
    // 提示是增值体验：拉取失败不弹
  }
}

/** 关闭跨店切换提示：本地按 bindingId 记已关闭 + 调服务端 ack（只提示一次） */
function closeSwitchNotice() {
  const notice = switchNotice.value
  if (!notice) return
  markSwitchNoticeAckedLocally(notice.bindingId)
  switchNotice.value = null
  void channelApi.ackSwitchNotice().catch(() => {})
}

/**
 * 待领队列：频控（当天被「先不领」/关闭弹窗过不再自动弹）→ 并行拉 grants+points-notices 合并；
 * 单源失败只降级自己（弹窗是增值体验）
 */
async function loadPendingClaims() {
  if (pendingClaimQueue.value.length > 0) return // 本轮弹窗进行中，onShow 重入不重复拉
  if (isClaimPopupDismissedToday()) {
    claimsChecked.value = true
    return
  }
  try {
    const [grantsRes, noticesRes] = await Promise.all([
      couponApi.pendingGrants().catch(() => null),
      couponApi.pendingPointsNotices().catch(() => null),
    ])
    if (grantsRes) subscribeTmplId.value = grantsRes.data?.subscribeTmplId ?? null
    pendingClaimQueue.value = mergeClaimQueue(
      grantsRes?.data?.grants ?? [],
      noticesRes?.data?.notices ?? [],
    )
  } finally {
    claimsChecked.value = true
  }
}

/**
 * 拉公开资讯列表。withPopup=true（每次 onShow 进首页）时重新选弹窗文章；
 * 下拉刷新/失败重试不重新选，避免同一页面停留期间重复弹出（关闭后 articlePopup 保持 null）。
 */
async function loadArticles(options: { withPopup?: boolean } = {}) {
  try {
    const res = await articleApi.list(20)
    articles.value = res.data || []
    articlesError.value = false
    if (options.withPopup) articlePopup.value = pickPopupArticle(articles.value)
  } catch (error) {
    console.error('加载资讯失败:', error)
    articles.value = []
    articlesError.value = true
    if (options.withPopup) articlePopup.value = null
  }
}

async function loadGifts() {
  try {
    const res = await giftApi.list()
    gifts.value = res.data || []
    giftsError.value = false
  } catch (error) {
    console.error('加载积分礼品失败:', error)
    gifts.value = []
    giftsError.value = true
  }
}

function formatDate(dateStr?: string) {
  if (!dateStr) return ''
  return dateStr.slice(0, 10).replace(/-/g, '.')
}

function formatGiftCash(fen: number) {
  return (fen / 100).toFixed(2)
}

function goToArticle(article: ArticleListItem) {
  uni.navigateTo({ url: `/pages/article/detail?id=${article.id}` })
}

/** 关闭资讯弹窗：记当天已关闭，本次及当天不再重复弹 */
function closeArticlePopup() {
  if (articlePopup.value) markArticlePopupDismissed(articlePopup.value.id)
  articlePopup.value = null
}

/** 资讯弹窗「查看详情」：先关闭弹窗再跳详情 */
function goToArticleFromPopup(id: string) {
  closeArticlePopup()
  uni.navigateTo({ url: `/pages/article/detail?id=${id}` })
}

/** 积分商城（非 tab 页）：好物卡与「全部礼品」入口 */
function goToPoints() {
  uni.navigateTo({ url: '/pages/points/index' })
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
</script>

<template>
  <view class="page-root">
    <!-- 品牌带（页面首行，随页滚动不 sticky）：字标区 + 问候与黑 pill CTA 同行，statusBarHeight 让出状态栏 -->
    <view class="brand-band" :style="{ paddingTop: `${statusBarHeight}px` }">
      <view class="brand-band-main">
        <text class="brand-wordmark">LUOLIH-FEN</text>
        <text class="brand-sub">美丽俱乐部 · 你的会员服务中心</text>
      </view>
      <view class="brand-greet-row">
        <text class="brand-greet">{{
          isLoggedIn ? `${greeting}，${displayName}` : '你好，新朋友'
        }}</text>
        <view class="brand-cta" @tap="startScan">
          <text class="brand-cta-text">扫码领积分</text>
        </view>
      </view>
    </view>

    <!-- 资讯轮播：置顶优先的带封面文章（原今日为你卡位）；失败可重试，空数据整区隐藏 -->
    <view v-if="articlesError" class="section-error" @tap="loadArticles">
      <text class="section-error-text">资讯加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <ArticleBannerCarousel
      v-else-if="bannerArticles.length > 0"
      :articles="bannerArticles"
      @select="goToArticle"
    />

    <!-- 新人礼轻入口卡：后台开启 showHomeEntry 且未领取时展示，领完自动隐藏 -->
    <view
      v-if="showWelcomeGiftEntry && welcomeGiftData?.pack"
      class="wg-entry"
      @tap="openWelcomeGift('HOME_ENTRY')"
    >
      <view class="wg-entry-main">
        <text class="wg-entry-tag">新人礼遇</text>
        <text class="wg-entry-title">{{ welcomeGiftData.pack.title }}</text>
        <text class="wg-entry-sub">
          {{
            welcomeGiftData.pack.subtitle ||
            `内含 ${welcomeGiftData.pack.items.length} 项精选礼券 · 一键领取`
          }}
        </text>
      </view>
      <view class="wg-entry-cta">
        <text class="wg-entry-cta-text">去领取</text>
      </view>
    </view>

    <!-- 积分好礼：积分兑换奖品（公开可浏览，未登录/0 积分态均可看） -->
    <view v-if="giftsError" class="section-error" @tap="loadGifts">
      <text class="section-error-text">积分好礼加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="gifts.length > 0" class="px-4 pt-5">
      <view class="section-header flex items-center justify-between">
        <text class="section-title">积分好礼</text>
        <view class="flex items-center gap-1" @tap="goToPoints">
          <text class="more-text">全部礼品</text>
          <text class="more-arrow">›</text>
        </view>
      </view>
      <scroll-view class="mt-3 whitespace-nowrap" scroll-x :show-scrollbar="false">
        <view class="inline-flex gap-3">
          <view
            v-for="gift in gifts"
            :key="gift.id"
            class="recommend-card inline-block overflow-hidden rounded-xl"
            :class="{ 'recommend-card--soldout': gift.stock <= 0 }"
            @tap="goToPoints"
          >
            <view class="recommend-cover-wrap">
              <image
                class="recommend-cover w-full"
                :src="gift.coverImage || '/static/logo-mark.png'"
                mode="aspectFill"
              />
              <view v-if="gift.stock <= 0" class="soldout-badge">
                <text class="soldout-badge-text">已售罄</text>
              </view>
            </view>
            <view class="p-2.5">
              <text class="recommend-name block">{{ gift.name }}</text>
              <view class="recommend-price-row">
                <text class="recommend-price">{{ gift.pointsPrice }} 积分</text>
                <text v-if="(gift.cashPriceFen ?? 0) > 0" class="recommend-price-cash">
                  +¥{{ formatGiftCash(gift.cashPriceFen ?? 0) }}
                </text>
              </view>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- 视频号直播卡：今日好物之后、精选内容之前；直播中/预告两态，未配置 sph id、接口不可用（100008 等）时整体不渲染 -->
    <ChannelsLiveCard />

    <!-- 精选内容：失败可重试错误行已由上方资讯区块统一承接；空数据整区隐藏 -->
    <view v-if="normalArticles.length > 0" class="home-bottom-pad px-4 pt-5">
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

    <!-- 新人礼弹窗：新人礼 > 领券弹窗 > 资讯弹窗（跨店切换提示优先于全部） -->
    <WelcomeGiftPopup
      v-if="!switchNotice && welcomeGiftPopupVisible && welcomeGiftData?.pack"
      :pack="welcomeGiftData.pack"
      @close="welcomeGiftPopupVisible = false"
      @open-pack="openWelcomeGift('HOME_POPUP')"
    />

    <!-- 资讯弹窗（displayType=POPUP 或 isPopup=true）：今天未关闭过的首条；领券弹窗优先 -->
    <NewsPopup
      v-if="visibleArticlePopup"
      :article="visibleArticlePopup"
      @close="closeArticlePopup"
      @go-to-detail="goToArticleFromPopup"
    />

    <!-- 领券弹窗（券发放反馈 C2+D2）：券+积分合并队列非空挂载，逐张展示；先不领/✕ 记当天频控 -->
    <CouponClaimModal
      v-if="visibleClaimModal"
      :queue="pendingClaimQueue"
      :subscribe-tmpl-id="subscribeTmplId"
      @close="pendingClaimQueue = []"
    />

    <!-- 跨店随美容师切换提示：本次进入只弹一次，关闭时 ack 服务端 -->
    <StoreSwitchNoticeModal v-if="switchNotice" :notice="switchNotice" @close="closeSwitchNotice" />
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

/* 品牌带：字标区 + 问候/黑 pill CTA 同行（首行随页滚动） */
.brand-band {
  display: flex;
  flex-direction: column;
  margin: 20rpx 32rpx 0;
}

.brand-band-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* 字标（LUOLIH-FEN）：样式单源 uni.scss mixin（与全站公共品牌头同源） */
.brand-wordmark {
  @include mc-brand-wordmark;
}

/* 问候与 CTA 同行：问候占满按钮左侧剩余宽（ellipsis 仅超长兜底），按钮固定不缩 */
.brand-greet-row {
  display: flex;
  align-items: center;
  gap: 24rpx;
  margin: 26rpx 0 16rpx;
}

/* 问候（Songti 衬线 400 不加粗；34rpx 保证最坏态「晚上好，」+8 字名+… 在按钮左侧单行放下） */
.brand-greet {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: 'Songti SC', 'STSong', 'Noto Serif SC', 'Source Han Serif SC', serif;
  font-size: 34rpx;
  font-weight: 400;
  line-height: 1.3;
  letter-spacing: 1rpx;
  color: #2a2a2e;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 副标（紧跟字标下）：样式单源 uni.scss mixin（与全站公共品牌头同源） */
.brand-sub {
  @include mc-brand-sub;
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
  font-size: 24rpx;
  color: #5c5c64;
}

.category-tag {
  background: #efe8f7;
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
}

.category-tag-text {
  font-size: 22rpx;
  color: #6e47b0;
  font-weight: 600;
}

.pin-badge {
  font-size: 22rpx;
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
  font-size: 24rpx;
  color: #5c5c64;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
}

.row-meta {
  font-size: 24rpx;
  color: #5c5c64;
}

/* 积分好礼卡（沿用原推荐卡尺寸与材质） */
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

.recommend-card--soldout {
  opacity: 0.62;
}

.recommend-cover-wrap {
  position: relative;
}

.recommend-cover {
  height: 240rpx;
}

.soldout-badge {
  position: absolute;
  top: 12rpx;
  right: 12rpx;
  background: rgba(42, 42, 46, 0.72);
  border-radius: 999rpx;
  padding: 5rpx 16rpx;
}

.soldout-badge-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #ffffff;
}

.recommend-price-row {
  margin-top: 8rpx;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6rpx;
}

.recommend-price {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.recommend-price-cash {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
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

/* 首页新人礼轻入口卡 */
.wg-entry {
  margin: 28rpx 32rpx 0;
  padding: 26rpx 28rpx;
  border-radius: 28rpx;
  background: linear-gradient(135deg, #efe8f7 0%, #ffffff 100%);
  border: 1rpx solid rgba(110, 71, 176, 0.22);
  display: flex;
  align-items: center;
  gap: 20rpx;

  &:active {
    opacity: 0.85;
  }
}

.wg-entry-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.wg-entry-tag {
  align-self: flex-start;
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 999rpx;
  padding: 3rpx 16rpx;
}

.wg-entry-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wg-entry-sub {
  font-size: 24rpx;
  color: #5c5c64;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wg-entry-cta {
  flex-shrink: 0;
  padding: 14rpx 28rpx;
  border-radius: 999rpx;
  background: #1c1c22;
}

.wg-entry-cta-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
}
</style>
