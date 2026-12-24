<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'
import type { GiftCard } from '@/api/points'
import type { ClaimQueueItem } from '@/utils/coupon-claim'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, onMounted, ref } from 'vue'
import { articleApi } from '@/api/article'
import { channelApi } from '@/api/channel'
import { couponApi } from '@/api/coupon'
import { parseCodeFromUrl } from '@/api/itemcode'
import { giftApi } from '@/api/points'
import { pickPopupArticle } from '@/utils/article-popup'
import { isClaimPopupDismissedToday, mergeClaimQueue } from '@/utils/coupon-claim'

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

// ─── 专属美容师卡 ─────────────────────────────────────────────
const greeting = ref('')
/** 已绑美容师（独立卡渲染条件）；binding 失败/未绑为 null → 整块隐藏 */
const boundStaff = ref<{ name: string; title: string | null; avatar: string | null } | null>(null)
/** 绑定门店名（美容师卡副行） */
const boundStoreName = ref('')
/** 领券弹窗展示队列（券发放反馈 C2+D2）：onShow 拉 grants+points-notices 合并，非空挂载弹窗逐张展示 */
const pendingClaimQueue = ref<ClaimQueueItem[]>([])
/** 首页资讯弹窗文章（后台 isPopup 开关；每次 onShow 拉资讯后重新赋值，关闭置 null） */
const popupArticle = ref<ArticleListItem | null>(null)
/** 券到账订阅消息模板 id（grants.pending 顶层下发；null=未配置不调订阅授权） */
const subscribeTmplId = ref<string | null>(null)

const pinnedArticle = computed(() => articles.value[0])
const listArticles = computed(() => articles.value.slice(1))
/** 资讯轮播：置顶优先的前 N 条带封面文章（3–5 条），下方精选内容列表保持原样 */
const carouselArticles = computed(() => {
  const withCover = articles.value.filter((a) => !!a.coverImage)
  const pinned = withCover.filter((a) => a.isPinned)
  const normal = withCover.filter((a) => !a.isPinned)
  return [...pinned, ...normal].slice(0, 5)
})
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
    void loadBinding()
    void loadPendingClaims()
  } else {
    resetMemberSnapshot()
    pendingClaimQueue.value = []
  }

  loadArticles({ withPopup: true })
  loadGifts()
})

onPullDownRefresh(async () => {
  const tasks: Promise<void>[] = [loadArticles(), loadGifts()]
  if (isLoggedIn.value) tasks.push(loadBinding())
  await Promise.all(tasks)
  uni.stopPullDownRefresh()
})

/** 未登录：清空会员态（美容师卡不渲染） */
function resetMemberSnapshot() {
  userInfo.value = {}
  boundStaff.value = null
  boundStoreName.value = ''
}

/** 渠道绑定：仅用于已绑美容师卡；失败/未绑静默整块隐藏（401 属预期） */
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

/**
 * 待领队列：频控（当天被「先不领」/关闭弹窗过不再自动弹）→ 并行拉 grants+points-notices 合并；
 * 单源失败只降级自己（弹窗是增值体验）
 */
async function loadPendingClaims() {
  if (pendingClaimQueue.value.length > 0) return // 本轮弹窗进行中，onShow 重入不重复拉
  if (isClaimPopupDismissedToday()) return
  const [grantsRes, noticesRes] = await Promise.all([
    couponApi.pendingGrants().catch(() => null),
    couponApi.pendingPointsNotices().catch(() => null),
  ])
  if (grantsRes) subscribeTmplId.value = grantsRes.data?.subscribeTmplId ?? null
  pendingClaimQueue.value = mergeClaimQueue(
    grantsRes?.data?.grants ?? [],
    noticesRes?.data?.notices ?? [],
  )
}

/**
 * 拉公开资讯列表。withPopup=true（每次 onShow 进首页）时按 isPopup 重新选弹窗文章；
 * 下拉刷新/失败重试不重新选，避免同一页面停留期间重复弹出（关闭后 popupArticle 保持 null）。
 */
async function loadArticles(options: { withPopup?: boolean } = {}) {
  try {
    const res = await articleApi.list(20)
    articles.value = res.data || []
    articlesError.value = false
    if (options.withPopup) popupArticle.value = pickPopupArticle(articles.value)
  } catch (error) {
    console.error('加载资讯失败:', error)
    articles.value = []
    articlesError.value = true
    if (options.withPopup) popupArticle.value = null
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

/** 她的门店：已绑美容师卡 */
function goToMyStore() {
  uni.navigateTo({ url: '/pages/store/bound' })
}

function goToArticle(article: ArticleListItem) {
  uni.navigateTo({ url: `/pages/article/detail?id=${article.id}` })
}

/** 资讯弹窗「查看详情」：先关闭弹窗再跳详情（返回首页 onShow 重新拉资讯，可再次弹出） */
function goToArticleFromPopup(id: string) {
  popupArticle.value = null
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
    <view v-else-if="carouselArticles.length > 0" class="news-section px-4 pt-3">
      <swiper
        class="news-swiper"
        indicator-dots
        indicator-color="rgba(255, 255, 255, 0.5)"
        indicator-active-color="#ffffff"
        autoplay
        :interval="4000"
        :duration="400"
        circular
      >
        <swiper-item v-for="article in carouselArticles" :key="article.id">
          <view class="news-slide" @tap="goToArticle(article)">
            <image class="news-cover" :src="article.coverImage" mode="aspectFill" />
            <view class="news-overlay">
              <view v-if="article.category" class="news-tag">
                <text class="news-tag-text">{{ article.category }}</text>
              </view>
              <text class="news-title">{{ article.title }}</text>
            </view>
          </view>
        </swiper-item>
      </swiper>
    </view>

    <!-- 专属美容师卡：仅已绑门店美容师时展示，否则整块隐藏（白卡，同原 advisor 材质） -->
    <view v-if="isLoggedIn && boundStaff" class="px-4 pt-3">
      <view class="staff-card" @tap="goToMyStore">
        <image
          v-if="boundStaff.avatar"
          class="staff-avatar"
          :src="boundStaff.avatar"
          mode="aspectFill"
        />
        <view v-else class="staff-avatar staff-avatar-fallback">
          <text class="staff-avatar-letter">{{ avatarLetter(boundStaff.name) }}</text>
        </view>
        <view class="staff-meta">
          <view class="staff-name-row">
            <text class="staff-name">{{ boundStaff.name }}</text>
            <text v-if="boundStaff.title" class="staff-title">{{ boundStaff.title }}</text>
          </view>
          <text v-if="boundStoreName" class="staff-sub">{{ boundStoreName }}</text>
        </view>
        <text class="staff-link">她的门店 ›</text>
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
    <view v-if="articles.length > 0" class="home-bottom-pad px-4 pt-5">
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

    <!-- 领券弹窗（券发放反馈 C2+D2）：券+积分合并队列非空挂载，逐张展示；先不领/✕ 记当天频控 -->
    <CouponClaimModal
      v-if="pendingClaimQueue.length > 0"
      :queue="pendingClaimQueue"
      :subscribe-tmpl-id="subscribeTmplId"
      @close="pendingClaimQueue = []"
    />

    <!-- 首页资讯弹窗：领券队列非空时让位领券弹窗（队列关完后 popupArticle 仍在则自然显示） -->
    <NewsPopup
      v-if="popupArticle && pendingClaimQueue.length === 0"
      :article="popupArticle"
      @close="popupArticle = null"
      @go-to-detail="goToArticleFromPopup"
    />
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

/* 资讯轮播（原今日为你卡位）：大图 + 底部渐变压字 */
.news-swiper {
  height: 320rpx;
  border-radius: 32rpx;
  overflow: hidden;
  background: #efe8f7;
}

.news-slide {
  position: relative;
  width: 100%;
  height: 100%;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.9;
  }
}

.news-cover {
  width: 100%;
  height: 100%;
  display: block;
  background: rgba(110, 71, 176, 0.08);
}

.news-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 56rpx 24rpx 22rpx;
  background: linear-gradient(180deg, rgba(42, 42, 46, 0) 0%, rgba(42, 42, 46, 0.62) 100%);
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.news-tag {
  align-self: flex-start;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 8rpx;
  padding: 2rpx 12rpx;
}

.news-tag-text {
  font-size: 20rpx;
  font-weight: 600;
  color: #6e47b0;
}

.news-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

/* 专属美容师卡：白卡 + 发丝线（沿用原 advisor 材质），仅已绑美容师时展示 */
.staff-card {
  display: flex;
  align-items: center;
  gap: 22rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 40rpx;
  padding: 28rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.staff-avatar {
  width: 84rpx;
  height: 84rpx;
  border-radius: 50%;
  background: #efe8f7;
  border: 2rpx solid rgba(210, 194, 232, 0.8);
  flex-shrink: 0;
}

.staff-avatar-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}

.staff-avatar-letter {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #6e47b0;
}

.staff-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  overflow: hidden;
}

.staff-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  overflow: hidden;
}

.staff-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.staff-title {
  font-size: 20rpx;
  color: #6e47b0;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 2rpx 12rpx;
  flex-shrink: 0;
}

.staff-sub {
  font-size: 22rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.staff-link {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
  flex-shrink: 0;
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
  padding: 4rpx 14rpx;
}

.soldout-badge-text {
  font-size: 20rpx;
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
  font-size: 20rpx;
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
</style>
