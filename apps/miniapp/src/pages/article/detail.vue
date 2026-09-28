<script setup lang="ts">
import type { ArticleDetail } from '@/api/article'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { articleApi } from '@/api/article'

definePage({
  style: {
    backgroundColor: '#FBF7F4',
    navigationStyle: 'default',
    navigationBarBackgroundColor: '#FBF7F4',
    navigationBarTextStyle: 'black',
    navigationBarTitleText: '文章详情',
  },
})

const article = ref<ArticleDetail | null>(null)
const loading = ref(true)

/** rich-text 不约束图片宽度，渲染前注入自适应样式 */
const renderedContent = ref('')

onLoad(async (options) => {
  const id = options?.id as string | undefined
  if (!id) {
    loading.value = false
    uni.showToast({ title: '文章不存在或已下架', icon: 'none' })
    return
  }
  try {
    const res = await articleApi.getById(id)
    article.value = res.data || null
    renderedContent.value = (article.value?.content || '').replace(
      /<img/g,
      '<img style="max-width:100%;height:auto;"',
    )
  } catch (error) {
    console.error('加载文章失败:', error)
    uni.showToast({ title: '文章不存在或已下架', icon: 'none' })
  } finally {
    loading.value = false
  }
})

onShareAppMessage(() => {
  return {
    title: article.value?.title || '如故 Remo',
    path: article.value ? `/pages/article/detail?id=${article.value.id}` : '/pages/index',
  }
})

function formatDate(dateStr?: string) {
  if (!dateStr) return ''
  return dateStr.slice(0, 10).replace(/-/g, '.')
}
</script>

<template>
  <view class="page-root">
    <view v-if="loading" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 加载中... </text>
    </view>

    <view v-else-if="!article" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 文章不存在或已下架 </text>
    </view>

    <view v-else class="article-body">
      <!-- 标题与 meta -->
      <view class="article-head px-4 pt-5">
        <text class="article-title block">{{ article.title }}</text>
        <view class="mt-3 flex flex-wrap items-center gap-2">
          <view v-if="article.category" class="category-tag">
            <text class="category-tag-text">{{ article.category }}</text>
          </view>
          <text class="article-meta">{{ formatDate(article.publishedAt) }}</text>
          <text v-if="article.viewCount" class="article-meta">{{ article.viewCount }} 阅读</text>
        </view>
      </view>

      <!-- 封面图 -->
      <image
        v-if="article.coverImage"
        class="article-cover mt-4 w-full"
        :src="article.coverImage"
        mode="aspectFill"
      />

      <!-- 正文 -->
      <view class="px-4 pb-12 pt-4">
        <rich-text class="article-content" :nodes="renderedContent" />
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #ffffff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.article-title {
  font-size: 44rpx;
  font-weight: 700;
  color: #2b2226;
  line-height: 1.4;
}

.category-tag {
  background: rgba(196, 115, 126, 0.1);
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
}

.category-tag-text {
  font-size: 22rpx;
  color: #8e4553;
  font-weight: 600;
}

.article-meta {
  font-size: 22rpx;
  color: #b5a9ac;
}

.article-cover {
  height: 380rpx;
}

/* 正文基础排版（Quill 的 ql-* class 在 rich-text 中会丢，靠标签默认样式 + 容器设置） */
.article-content {
  font-size: 30rpx;
  line-height: 1.8;
  color: #2b2226;
  word-break: break-all;
}
</style>
