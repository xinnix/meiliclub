<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'
import type { MallProduct } from '@/api/mall'
import type { ServiceSummary } from '@/api/serviceDesk'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, onMounted, ref } from 'vue'
import { articleApi } from '@/api/article'
import { formatPrice, productApi } from '@/api/mall'
import { pointsApi } from '@/api/points'
import { serviceDeskApi } from '@/api/serviceDesk'
import TodayForYouCard from '@/components/TodayForYouCard.vue'

definePage({
  type: 'home',
  layout: 'default',
  style: {
    enablePullDownRefresh: true,
    backgroundColor: '#FBF7F4',
  },
})

const statusBarHeight = ref(0)
const isLoggedIn = ref(false)
const serviceSummary = ref<ServiceSummary | null>(null)
const serviceSummaryLoading = ref(false)
/** 区块加载失败标记：失败显示可重试错误行，而不是让区块凭空消失 */
const articlesError = ref(false)
const productsError = ref(false)
const articles = ref<ArticleListItem[]>([])
const recommendProducts = ref<MallProduct[]>([])
const userInfo = ref<{ nickname?: string; avatar?: string; username?: string }>({})
const pointsBalance = ref<number | null>(null)
const levelName = ref('')
const totalPaidFen = ref(0)
const levelMinFen = ref(0)
const nextLevelName = ref('')
const nextLevelMinFen = ref(0)

const pinnedArticle = computed(() => articles.value[0])
const listArticles = computed(() => articles.value.slice(1))
/** 昵称优先；微信静默注册的 wx_ 前缀 username 不直接展示；超 8 字截断 */
const displayName = computed(() => {
  const n = userInfo.value.nickname?.trim()
  if (n) return n.length > 8 ? `${n.slice(0, 8)}…` : n
  const u = userInfo.value.username
  if (u && !u.startsWith('wx_')) return u.length > 8 ? `${u.slice(0, 8)}…` : u
  return '如故会员'
})

/** 头像：无头像时走暖色占位块（腮红雾底+玫瑰描边+「如」字），不再用冷灰默认图 */
const avatarUrl = computed(() => {
  if (!isLoggedIn.value) return ''
  return userInfo.value.avatar?.trim() || ''
})
/** 等级成长进度：距下一等级还差多少（已是最高级返回 null） */
const levelProgress = computed(() => {
  if (!isLoggedIn.value || !nextLevelName.value) return null
  const span = nextLevelMinFen.value - levelMinFen.value
  const done = totalPaidFen.value - levelMinFen.value
  const percent = span > 0 ? Math.min(100, Math.max(2, Math.round((done / span) * 100))) : 100
  const gapYuan = Math.max(0, Math.ceil((nextLevelMinFen.value - totalPaidFen.value) / 100))
  return { percent, text: `距「${nextLevelName.value}」还差 ¥${gapYuan}` }
})

onMounted(() => {
  const systemInfo = uni.getSystemInfoSync()
  statusBarHeight.value = systemInfo.statusBarHeight || 0
})

onShow(() => {
  const token = uni.getStorageSync('token')
  isLoggedIn.value = !!token

  if (token) {
    const stored = uni.getStorageSync('userInfo')
    if (stored) userInfo.value = stored
    loadPoints()
    loadServiceSummary()
  } else {
    userInfo.value = {}
    pointsBalance.value = null
    serviceSummary.value = null
  }

  loadArticles()
  loadRecommendProducts()
})

onPullDownRefresh(async () => {
  const tasks: Promise<void>[] = [loadArticles(), loadRecommendProducts()]
  if (isLoggedIn.value) tasks.push(loadPoints(), loadServiceSummary())
  await Promise.all(tasks)
  uni.stopPullDownRefresh()
})

async function loadPoints() {
  try {
    const res = await pointsApi.getSummary()
    pointsBalance.value = res.data?.pointsBalance ?? 0
    levelName.value = res.data?.level?.name || '普通会员'
    totalPaidFen.value = res.data?.totalPaidFen ?? 0
    levelMinFen.value = res.data?.level?.minPaidAmountFen ?? 0
    nextLevelName.value = res.data?.nextLevel?.name || ''
    nextLevelMinFen.value = res.data?.nextLevel?.minPaidAmountFen ?? 0
  } catch {
    pointsBalance.value = null
    levelName.value = ''
  }
}

/** 首页「今日为你」摘要（失败静默，卡片显示占位态） */
async function loadServiceSummary() {
  serviceSummaryLoading.value = true
  try {
    const res = await serviceDeskApi.getSummary()
    serviceSummary.value = res.data
  } catch {
    serviceSummary.value = null
  } finally {
    serviceSummaryLoading.value = false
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
    const res = await productApi.listActive()
    recommendProducts.value = (res.data || []).slice(0, 6)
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

function goToServiceFeed() {
  uni.navigateTo({ url: '/pages/service-feed/index' })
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

function goToPoints() {
  if (isLoggedIn.value) {
    uni.navigateTo({ url: '/pages/points/index' })
  } else {
    goToLogin()
  }
}

function goToStaff() {
  uni.navigateTo({ url: '/pages/staff/index' })
}

function goToService() {
  uni.navigateTo({ url: '/pages/service/index' })
}
</script>

<template>
  <view class="page-root">
    <!-- 顶栏 -->
    <view
      class="top-bar-bg sticky top-0 z-50 flex items-center px-4 py-3"
      :style="{ paddingTop: `${statusBarHeight}px` }"
    >
      <image class="logo-image" src="/static/logo.png" mode="aspectFit" />
    </view>

    <!-- 会员卡：用户信息 + 等级成长 + 积分商城 + 专属服务 -->
    <view class="px-4 pt-3">
      <view class="member-card">
        <view class="member-top">
          <view class="member-left" @tap="!isLoggedIn && goToLogin()">
            <image v-if="avatarUrl" class="member-avatar" :src="avatarUrl" mode="aspectFill" />
            <!-- 无头像：腮红雾底暖色占位（冷灰默认头像违反「冷灰不进门」） -->
            <view v-else class="member-avatar member-avatar-fallback">
              <text class="member-avatar-glyph">如</text>
            </view>
            <view class="member-info">
              <view class="member-name-row">
                <text class="member-name">{{ isLoggedIn ? displayName : '如故新朋友' }}</text>
                <view v-if="isLoggedIn && levelName" class="level-badge">
                  <text class="level-badge-text">{{ levelName }}</text>
                </view>
              </view>
              <text class="member-sub">{{
                isLoggedIn ? '欢迎回来 · 一如故往' : '积分 · 订单 · 专属顾问'
              }}</text>
            </view>
          </view>
          <view v-if="isLoggedIn" class="points-entry" @tap="goToPoints">
            <text class="points-value">
              {{ pointsBalance !== null ? pointsBalance : '···' }}
            </text>
            <view class="points-label-row">
              <text class="points-label">积分商城</text>
              <text class="points-arrow">›</text>
            </view>
          </view>
          <view v-else class="login-entry" @tap="goToLogin">
            <text class="login-entry-text">立即登录</text>
            <text class="login-entry-arrow">›</text>
          </view>
        </view>

        <!-- 等级成长进度 -->
        <view v-if="levelProgress" class="level-progress">
          <view class="progress-track">
            <view class="progress-fill" :style="{ width: `${levelProgress.percent}%` }" />
          </view>
          <text class="progress-text">{{ levelProgress.text }}</text>
        </view>

        <!-- 专属服务 -->
        <view class="member-services">
          <view class="service-item" @tap="goToStaff">
            <view class="service-icon">
              <text class="service-icon-text">顾问</text>
            </view>
            <view class="service-text">
              <text class="service-title">专属顾问</text>
              <text class="service-sub">一对一 · 懂你所需</text>
            </view>
          </view>
          <view class="service-divider" />
          <view class="service-item" @tap="goToService">
            <view class="service-icon">
              <text class="service-icon-text">咨询</text>
            </view>
            <view class="service-text">
              <text class="service-title">在线咨询</text>
              <text class="service-sub">有问必答 · 随时待命</text>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- 今日为你：服务动态第一屏（登录前为引导态） -->
    <TodayForYouCard
      :is-logged-in="isLoggedIn"
      :summary="serviceSummary"
      :loading="serviceSummaryLoading"
      @open-feed="goToServiceFeed"
    />

    <!-- 精选内容：失败显示可重试错误行，不让区块凭空消失 -->
    <view v-if="articlesError" class="section-error" @tap="loadArticles">
      <text class="section-error-text">精选内容加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="articles.length > 0" class="px-4 pt-5">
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

    <!-- 为你推荐：失败显示可重试错误行 -->
    <view
      v-if="productsError"
      class="section-error section-error-last"
      @tap="loadRecommendProducts"
    >
      <text class="section-error-text">推荐商品加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="recommendProducts.length > 0" class="px-4 pb-8 pt-5">
      <view class="section-header flex items-center justify-between">
        <text class="section-title">为你推荐</text>
        <view class="flex items-center gap-1" @tap="goToMall">
          <text class="more-text">查看更多</text>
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
            <image
              class="recommend-cover w-full"
              :src="product.coverImage || '/static/logo-mark.png'"
              mode="aspectFill"
            />
            <view class="p-2.5">
              <text class="recommend-name block">{{ product.name }}</text>
              <text class="mt-1 block text-base text-primary font-bold">
                ¥{{ formatPrice(product.priceFen) }}
              </text>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #fbf7f4;
}

.top-bar-bg {
  background: rgba(251, 247, 244, 0.95);
}

/* 会员卡（与内容区白卡风格一致） */
.member-card {
  background: #ffffff;
  border-radius: 24rpx;
  border: 2rpx solid rgba(43, 34, 38, 0.08);
  padding: 28rpx 28rpx 20rpx;
}

.member-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.member-left {
  display: flex;
  align-items: center;
  gap: 22rpx;
  min-width: 0;
}

.member-avatar {
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  background: rgba(196, 115, 126, 0.12);
  border: 2rpx solid rgba(196, 115, 126, 0.25);
  flex-shrink: 0;
}

/* 无头像暖色占位：腮红雾底 + 玫瑰「如」字 */
.member-avatar-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
}

.member-avatar-glyph {
  font-size: 40rpx;
  font-weight: 700;
  color: #8e4553;
}

.member-info {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  overflow: hidden;
}

.member-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  overflow: hidden;
}

.member-name {
  font-size: 32rpx;
  font-weight: 700;
  color: #2b2226;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.level-badge {
  background: rgba(196, 115, 126, 0.1);
  border-radius: 999rpx;
  padding: 4rpx 16rpx;
  flex-shrink: 0;
}

.level-badge-text {
  font-size: 20rpx;
  color: #8e4553;
  font-weight: 600;
  letter-spacing: 1rpx;
}

.member-sub {
  font-size: 22rpx;
  color: #9a8f92;
}

.points-entry {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
  background: rgba(196, 115, 126, 0.08);
  border: 1rpx solid rgba(196, 115, 126, 0.2);
  border-radius: 24rpx;
  padding: 14rpx 26rpx;
  flex-shrink: 0;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.points-value {
  font-size: 36rpx;
  font-weight: 700;
  color: #8e4553;
  line-height: 1.1;
}

.points-label-row {
  display: flex;
  align-items: center;
  gap: 2rpx;
}

.points-label {
  font-size: 22rpx;
  color: #8e4553;
}

.points-arrow {
  font-size: 22rpx;
  color: #8e4553;
}

/* 未登录时的卡内登录入口 */
.login-entry {
  display: flex;
  align-items: center;
  gap: 4rpx;
  background: #8e4553;
  border-radius: 999rpx;
  padding: 14rpx 26rpx;
  flex-shrink: 0;
  transition: transform 0.2s ease;

  &:active {
    transform: scale(0.98);
  }
}

.login-entry-text {
  font-size: 24rpx;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: 1rpx;
}

.login-entry-arrow {
  font-size: 26rpx;
  color: rgba(255, 255, 255, 0.8);
}

/* 等级成长进度 */
.level-progress {
  margin-top: 26rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.progress-track {
  height: 10rpx;
  background: rgba(196, 115, 126, 0.12);
  border-radius: 999rpx;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #d4848e, #8e4553);
  border-radius: 999rpx;
}

.progress-text {
  font-size: 22rpx;
  color: #6d5c5e;
}

/* 卡内专属服务 */
.member-services {
  margin-top: 26rpx;
  padding-top: 22rpx;
  border-top: 1rpx solid rgba(43, 34, 38, 0.06);
  display: flex;
  align-items: stretch;
}

.service-item {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 6rpx 8rpx;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.service-divider {
  width: 1rpx;
  background: rgba(43, 34, 38, 0.08);
  margin: 4rpx 12rpx;
}

.service-icon {
  width: 64rpx;
  height: 64rpx;
  border-radius: 16rpx;
  background: rgba(196, 115, 126, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.service-icon-text {
  font-size: 22rpx;
  font-weight: 700;
  color: #8e4553;
}

.service-text {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  overflow: hidden;
}

.service-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2b2226;
}

.service-sub {
  font-size: 22rpx;
  color: #6d5c5e;
}

.logo-image {
  width: 200rpx;
  height: 80rpx;
}

/* 区块标题 */
.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.section-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #2b2226;
}

.more-text {
  font-size: 24rpx;
  color: #9a8f92;
}

.more-arrow {
  font-size: 28rpx;
  color: #9a8f92;
}

/* 精选内容 */
.article-hero {
  background: #ffffff;
  border: 2rpx solid rgba(43, 34, 38, 0.08);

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
  color: #2b2226;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.hero-summary {
  font-size: 24rpx;
  color: #9a8f92;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.hero-meta {
  font-size: 22rpx;
  color: #6d5c5e;
}

.category-tag {
  background: rgba(196, 115, 126, 0.1);
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
}

.category-tag-text {
  font-size: 20rpx;
  color: #8e4553;
  font-weight: 600;
}

.pin-badge {
  font-size: 20rpx;
  color: #c4737e;
  font-weight: 700;
}

/* 文章行卡 */
.article-row {
  background: #ffffff;
  border: 2rpx solid rgba(43, 34, 38, 0.08);

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.row-cover {
  background: rgba(196, 115, 126, 0.12);
}

.row-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2b2226;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.row-summary {
  font-size: 22rpx;
  color: #9a8f92;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
}

.row-meta {
  font-size: 22rpx;
  color: #6d5c5e;
}

/* 为你推荐 */
.recommend-card {
  width: 240rpx;
  background: #ffffff;
  border: 2rpx solid rgba(43, 34, 38, 0.08);
  white-space: normal;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.recommend-cover {
  height: 240rpx;
}

.recommend-name {
  font-size: 24rpx;
  font-weight: 600;
  color: #2b2226;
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
  border: 2rpx solid rgba(43, 34, 38, 0.08);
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
  color: #6d5c5e;
}

.section-error-retry {
  font-size: 24rpx;
  font-weight: 600;
  color: #8e4553;
}
</style>
