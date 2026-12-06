<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'
import type { MallProduct, MallRecommendProduct } from '@/api/mall'
import type { ServiceSummary } from '@/api/serviceDesk'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, onMounted, ref } from 'vue'
import { articleApi } from '@/api/article'
import { parseCodeFromUrl } from '@/api/itemcode'
import { formatPrice, productApi } from '@/api/mall'
import { pointsApi } from '@/api/points'
import { serviceDeskApi } from '@/api/serviceDesk'
import AiServiceDeskCard from '@/components/AiServiceDeskCard.vue'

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
const recommendProducts = ref<MallRecommendProduct[]>([])
const userInfo = ref<{ nickname?: string; avatar?: string; username?: string }>({})
const pointsBalance = ref<number | null>(null)
const levelName = ref('')
const cycleGrowthValue = ref(0)
const lifetimeGrowthValue = ref(0)
const levelMinGrowth = ref(0)
const nextLevelName = ref('')
const nextLevelMinGrowth = ref(0)
const cycleEndText = ref('')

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

/** 头像：无头像时走暖色占位块（腮红雾底+玫瑰描边+「美」字），不再用冷灰默认图 */
const avatarUrl = computed(() => {
  if (!isLoggedIn.value) return ''
  return userInfo.value.avatar?.trim() || ''
})
/** 等级成长进度：按本期成长值算距下一等级还差多少（已是最高级返回 null） */
const levelProgress = computed(() => {
  if (!isLoggedIn.value || !nextLevelName.value) return null
  const span = nextLevelMinGrowth.value - levelMinGrowth.value
  const done = cycleGrowthValue.value - levelMinGrowth.value
  const percent = span > 0 ? Math.min(100, Math.max(2, Math.round((done / span) * 100))) : 100
  const gap = Math.max(0, nextLevelMinGrowth.value - cycleGrowthValue.value)
  return { percent, text: `距「${nextLevelName.value}」还差 ${gap} 成长值` }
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
    cycleGrowthValue.value = res.data?.cycleGrowthValue ?? 0
    lifetimeGrowthValue.value = res.data?.lifetimeGrowthValue ?? 0
    levelMinGrowth.value = res.data?.level?.minGrowthValue ?? 0
    nextLevelName.value = res.data?.nextLevel?.name || ''
    nextLevelMinGrowth.value = res.data?.nextLevel?.minGrowthValue ?? 0
    const end = res.data?.cycleEndAt
    cycleEndText.value = end ? new Date(end).toISOString().slice(0, 10).replaceAll('-', '/') : ''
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

/** AI 测肤入口：问卷 + 拍照 VLM 评估，后端全端点 JWT 门控——未登录先引导登录（goToPoints 同款分流） */
function goSkin() {
  if (isLoggedIn.value) {
    uni.navigateTo({ url: '/pages/skin/index' })
  } else {
    goToLogin()
  }
}
</script>

<template>
  <view class="page-root">
    <!-- 顶栏：logo + 扫码验真领积分入口 -->
    <view
      class="top-bar-bg sticky top-0 z-50 flex items-center justify-between px-4 py-3"
      :style="{ paddingTop: `${statusBarHeight}px` }"
    >
      <image class="logo-image" src="/static/logo.png" mode="aspectFit" />
      <view class="scan-entry" @tap="startScan">
        <view class="scan-icon" />
      </view>
    </view>

    <!-- 会员卡：用户信息 + 等级成长 + 积分商城（专属顾问/在线咨询双格已集成进服务台卡） -->
    <view class="px-4 pt-3">
      <view class="member-card">
        <view class="member-top">
          <view class="member-left" @tap="!isLoggedIn && goToLogin()">
            <image v-if="avatarUrl" class="member-avatar" :src="avatarUrl" mode="aspectFill" />
            <!-- 无头像：腮红雾底暖色占位（冷灰默认头像违反「冷灰不进门」） -->
            <view v-else class="member-avatar member-avatar-fallback">
              <text class="member-avatar-glyph">美</text>
            </view>
            <view class="member-info">
              <view class="member-name-row">
                <text class="member-name">{{ isLoggedIn ? displayName : '美丽俱乐部新朋友' }}</text>
                <view v-if="isLoggedIn && levelName" class="level-badge">
                  <text class="level-badge-text">{{ levelName }}</text>
                </view>
              </view>
              <text class="member-sub">{{
                isLoggedIn ? '欢迎回来 · 一如往常' : '积分 · 订单 · 专属顾问'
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

        <!-- 等级成长：本期/累计成长值 + 进度（周期到期按本期值重匹配等级） -->
        <view v-if="isLoggedIn && levelName" class="growth-row">
          <text class="growth-num">本期成长值 {{ cycleGrowthValue }}</text>
          <text class="growth-sub">累计 {{ lifetimeGrowthValue }}</text>
          <text v-if="cycleEndText" class="growth-reset">{{ cycleEndText }} 重置</text>
        </view>
        <view v-if="levelProgress" class="level-progress">
          <view class="progress-track">
            <view class="progress-fill" :style="{ width: `${levelProgress.percent}%` }" />
          </view>
          <text class="progress-text">{{ levelProgress.text }}</text>
        </view>
      </view>
    </view>

    <!-- 扫码验真领积分：产品包装二维码 → 验真 + 积分领取旅程（显性入口，顶栏小钮的强化位） -->
    <view class="px-4 pt-3">
      <view class="scan-verify-card" @tap="startScan">
        <view class="scan-verify-icon">
          <view class="scan-verify-glyph" />
        </view>
        <view class="scan-verify-info">
          <text class="scan-verify-title">扫码验真 · 领积分</text>
          <text class="scan-verify-sub">扫描产品包装上的二维码，验真后积分自动到账</text>
        </view>
        <text class="scan-verify-arrow">›</text>
      </view>
    </view>

    <!-- AI 测肤：问卷 + 拍照 VLM 肌肤评估（登录门槛在后端端点，入口未登录先引导登录） -->
    <view class="px-4 pt-3">
      <view class="skin-entry-card" @tap="goSkin">
        <view class="skin-entry-icon">
          <text class="skin-entry-glyph">肤</text>
        </view>
        <view class="skin-entry-info">
          <text class="skin-entry-title">AI 测肤 · 肌肤测评</text>
          <text class="skin-entry-sub">{{
            isLoggedIn ? '拍张照，AI 帮你读懂肌肤状态' : '登录后体验 AI 肌肤测评'
          }}</text>
        </view>
        <text class="skin-entry-arrow">›</text>
      </view>
    </view>

    <!-- 服务台：问候 + 建议 chips + 服务提醒 + meiliclub 深聊入口 + 人工服务（首页 AI 承载位，悬浮球在此页隐藏） -->
    <AiServiceDeskCard
      :is-logged-in="isLoggedIn"
      :summary="serviceSummary"
      :loading="serviceSummaryLoading"
      @open-feed="goToServiceFeed"
    />

    <!-- 今日为你选：处方化推荐（首页叙事改为 服务 → 处方 → 内容） -->
    <view v-if="productsError" class="section-error" @tap="loadRecommendProducts">
      <text class="section-error-text">今日推荐加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="recommendProducts.length > 0" class="px-4 pt-5">
      <view class="section-header flex items-center justify-between">
        <text class="section-title">今日为你选</text>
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

    <!-- 精选内容：失败显示可重试错误行，不让区块凭空消失 -->
    <view v-if="articlesError" class="section-error section-error-last" @tap="loadArticles">
      <text class="section-error-text">精选内容加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>
    <view v-else-if="articles.length > 0" class="px-4 pb-8 pt-5">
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
  background-color: #fbf7f4;
}

.top-bar-bg {
  background: rgba(251, 247, 244, 0.95);
}

/* 会员卡（与内容区白卡风格一致）；专属顾问/在线咨询双格已集成进服务台卡 */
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

/* 无头像暖色占位：腮红雾底 + 玫瑰「美」字 */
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

/* 成长值行：本期（判定口径）/累计（荣誉口径）+ 周期重置日 */
.growth-row {
  margin-top: 26rpx;
  display: flex;
  align-items: baseline;
  gap: 12rpx;
}

.growth-num {
  font-size: 24rpx;
  font-weight: 600;
  color: #8e4553;
}

.growth-sub {
  font-size: 22rpx;
  color: rgba(94, 62, 66, 0.55);
}

.growth-reset {
  margin-left: auto;
  font-size: 20rpx;
  color: rgba(94, 62, 66, 0.4);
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

.logo-image {
  width: 200rpx;
  height: 80rpx;
}

/* 扫码验真入口：取景框 + 扫描线（CSS 绘制，不引图标库） */
.scan-entry {
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  background: rgba(196, 115, 126, 0.08);
  border: 2rpx solid rgba(196, 115, 126, 0.25);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.scan-icon {
  width: 28rpx;
  height: 28rpx;
  border: 4rpx solid #8e4553;
  border-radius: 8rpx;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    left: 3rpx;
    right: 3rpx;
    top: 50%;
    height: 4rpx;
    transform: translateY(-50%);
    border-radius: 2rpx;
    background: #8e4553;
  }
}

/* 扫码验真领积分入口卡：金棕品牌色，显性可识别（顶栏小圆钮语义弱，用户找不到入口） */
.scan-verify-card {
  display: flex;
  align-items: center;
  gap: 24rpx;
  background: linear-gradient(135deg, #fdf6ef, #f8ecdd);
  border: 2rpx solid rgba(184, 134, 95, 0.28);
  border-radius: 24rpx;
  padding: 28rpx 32rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.scan-verify-icon {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: rgba(184, 134, 95, 0.14);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.scan-verify-glyph {
  width: 32rpx;
  height: 32rpx;
  border: 4rpx solid #b8865f;
  border-radius: 8rpx;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    left: 4rpx;
    right: 4rpx;
    top: 50%;
    height: 4rpx;
    transform: translateY(-50%);
    border-radius: 2rpx;
    background: #b8865f;
  }
}

.scan-verify-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  min-width: 0;
}

.scan-verify-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #8e5a2e;
}

.scan-verify-sub {
  font-size: 24rpx;
  color: #b08d68;
}

.scan-verify-arrow {
  font-size: 36rpx;
  color: #b8865f;
  flex-shrink: 0;
}

/* AI 测肤入口卡：与扫码验真卡同构（横条 icon+文案+箭头），玫瑰色系区分 AI 能力（与服务台/悬浮球同源） */
.skin-entry-card {
  display: flex;
  align-items: center;
  gap: 24rpx;
  background: linear-gradient(135deg, #fbf3f4, #f6e9eb);
  border: 2rpx solid rgba(196, 115, 126, 0.28);
  border-radius: 24rpx;
  padding: 28rpx 32rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.skin-entry-icon {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: linear-gradient(135deg, #c4737e, #8e4553);
  box-shadow: 0 4rpx 14rpx rgba(142, 69, 83, 0.22);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.skin-entry-glyph {
  font-size: 30rpx;
  font-weight: 700;
  color: #ffffff;
}

.skin-entry-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.skin-entry-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2b2226;
}

.skin-entry-sub {
  font-size: 22rpx;
  color: #9a8f92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.skin-entry-arrow {
  font-size: 36rpx;
  color: #c4737e;
  flex-shrink: 0;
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
  color: #9a8f92;
  line-height: 1.4;
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

/* 理由命中变体:玫瑰色细字 + ◦ 前缀(理由优先替换,缺失回落灰色卖点行) */
.recommend-reason--why {
  color: #a44e5a;
}

.recommend-price-row {
  margin-top: 6rpx;
  display: flex;
  align-items: baseline;
  gap: 8rpx;
}

.recommend-price {
  font-size: 30rpx;
  font-weight: 700;
  color: #8e4553;
}

.recommend-price-original {
  font-size: 20rpx;
  color: #c4b3ab;
  text-decoration: line-through;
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
