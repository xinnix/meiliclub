<script setup lang="ts">
import type { ArticleListItem } from '@/api/article'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { articleApi } from '@/api/article'
import AppNavBar from '@/components/AppNavBar.vue'
import {
  markArticlePopupDismissed,
  pickBannerArticles,
  pickNormalArticles,
  pickPopupArticle,
} from '@/utils/article-display'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
    enablePullDownRefresh: true,
  },
})

/** 接口仅支持 limit 无分页：一次取较大条数（50） */
const ARTICLE_LIMIT = 50

const articles = ref<ArticleListItem[]>([])
const loading = ref(true)
const loadError = ref(false)

/** 头图轮播：仅展示类型 BANNER 的资讯（置顶优先，最多 5 条） */
const bannerArticles = computed(() => pickBannerArticles(articles.value))
/** 列表：仅普通资讯（BANNER 进头图位、POPUP 走弹窗，不重复进列表） */
const normalArticles = computed(() => pickNormalArticles(articles.value))
const pinnedArticle = computed(() => normalArticles.value[0])
const listArticles = computed(() => normalArticles.value.slice(1))
/** 本次进入资讯页待展示的弹窗（POPUP 类型且今天未关闭过） */
const articlePopup = ref<ArticleListItem | null>(null)

async function loadArticles() {
  loading.value = true
  try {
    const res = await articleApi.list(ARTICLE_LIMIT)
    articles.value = res.data || []
    articlePopup.value = pickPopupArticle(articles.value)
    loadError.value = false
  } catch (error) {
    console.error('加载资讯失败:', error)
    articlePopup.value = null
    loadError.value = true
  } finally {
    loading.value = false
  }
}

onShow(() => {
  void loadArticles()
})

onPullDownRefresh(async () => {
  await loadArticles()
  uni.stopPullDownRefresh()
})

function formatDate(dateStr?: string) {
  if (!dateStr) return ''
  return dateStr.slice(0, 10).replace(/-/g, '.')
}

function goToArticle(article: ArticleListItem) {
  uni.navigateTo({ url: `/pages/article/detail?id=${article.id}` })
}

/** 关闭资讯弹窗：记当天已关闭，本次及当天不再重复弹 */
function closeArticlePopup() {
  if (articlePopup.value) markArticlePopupDismissed(articlePopup.value.id)
  articlePopup.value = null
}

function goToArticleFromPopup(id: string) {
  closeArticlePopup()
  uni.navigateTo({ url: `/pages/article/detail?id=${id}` })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">资讯</text>

    <!-- 加载失败：可重试错误行 -->
    <view v-if="loadError" class="section-error" @tap="loadArticles">
      <text class="section-error-text">资讯加载失败</text>
      <text class="section-error-retry">点击重试 ›</text>
    </view>

    <!-- 首次加载中 -->
    <view v-else-if="loading && articles.length === 0" class="state-tip">
      <text class="state-text">加载中...</text>
    </view>

    <!-- 空态 -->
    <view v-else-if="articles.length === 0" class="state-tip">
      <text class="state-text">暂无资讯</text>
    </view>

    <view v-else>
      <!-- 头图轮播（展示类型 BANNER） -->
      <ArticleBannerCarousel
        v-if="bannerArticles.length > 0"
        :articles="bannerArticles"
        @select="goToArticle"
      />

      <view v-if="normalArticles.length > 0" class="content">
        <!-- 置顶大卡（复用首页精选内容材质） -->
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
                  <text v-if="article.viewCount" class="row-meta"
                    >{{ article.viewCount }} 阅读</text
                  >
                </view>
              </view>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- 资讯弹窗（展示类型 POPUP）：今天未关闭过的首条 -->
    <NewsPopup
      v-if="articlePopup"
      :article="articlePopup"
      @close="closeArticlePopup"
      @go-to-detail="goToArticleFromPopup"
    />
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  /* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
  padding-bottom: calc(env(safe-area-inset-bottom) + 240rpx);
}

.content {
  padding: 0 32rpx;
}

.state-tip {
  padding: 120rpx 32rpx 0;
  text-align: center;
}

.state-text {
  font-size: 26rpx;
  color: #8a8a92;
}

/* 精选内容材质（与首页一致） */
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

/* 错误行（沿用首页 section-error 样式） */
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
