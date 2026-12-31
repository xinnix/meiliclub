<script setup lang="ts">
import type { ArticleComment, ArticleDetail } from '@/api/article'
import { onLoad } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { articleApi } from '@/api/article'

definePage({
  style: {
    backgroundColor: '#F6F5F8',
    navigationStyle: 'custom',
  },
})

const article = ref<ArticleDetail | null>(null)
const loading = ref(true)

/** rich-text 不约束图片宽度，渲染前注入自适应样式 */
const renderedContent = ref('')

/** 评论区（M5-N2）：公开只读；登录顾客可评论/点赞，未登录引导登录 */
const comments = ref<ArticleComment[]>([])
const commentsTotal = ref(0)
const commentsPage = ref(0)
const commentsTotalPages = ref(1)
const commentsLoading = ref(false)
const commentInput = ref('')
const submitting = ref(false)
const likedCommentIds = ref<Set<string>>(new Set())
const isLoggedIn = ref(false)

onLoad(async (options) => {
  const id = options?.id as string | undefined
  isLoggedIn.value = !!uni.getStorageSync('token')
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
    loadComments(id)
  } catch (error) {
    console.error('加载文章失败:', error)
    uni.showToast({ title: '文章不存在或已下架', icon: 'none' })
  } finally {
    loading.value = false
  }
})

async function loadComments(id: string, page = 1) {
  commentsLoading.value = true
  try {
    const res = await articleApi.getComments(id, page)
    const list = res.data || []
    comments.value = page === 1 ? list : [...comments.value, ...list]
    commentsTotal.value = res.total || 0
    commentsPage.value = res.page || page
    commentsTotalPages.value = res.totalPages || 1
  } catch (error) {
    console.error('加载评论失败:', error)
  } finally {
    commentsLoading.value = false
  }
}

function loadMoreComments() {
  if (!article.value || commentsPage.value >= commentsTotalPages.value) return
  loadComments(article.value.id, commentsPage.value + 1)
}

/** 登录守卫：未登录跳登录页（登录后返回本页，同商品详情先例） */
function requireLogin(): boolean {
  if (!uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login' })
    return false
  }
  return true
}

async function submitComment() {
  const content = commentInput.value.trim()
  if (!content) return
  if (!requireLogin()) return
  if (!article.value || submitting.value) return
  submitting.value = true
  try {
    const res = await articleApi.addComment(article.value.id, content)
    comments.value = [...comments.value, res.data]
    commentsTotal.value += 1
    commentInput.value = ''
    uni.showToast({ title: '评论已发布', icon: 'success' })
  } catch (error: any) {
    // 违禁词命中 422：message 带命中词提示，直接展示
    uni.showToast({ title: error?.message || '评论发布失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function toggleLike(comment: ArticleComment) {
  if (!requireLogin()) return
  if (!article.value) return
  try {
    const res = await articleApi.toggleCommentLike(comment.id)
    comment.likesCount = res.data.likesCount
    const ids = new Set(likedCommentIds.value)
    if (res.data.liked) ids.add(comment.id)
    else ids.delete(comment.id)
    likedCommentIds.value = ids
  } catch (error: any) {
    uni.showToast({ title: error?.message || '操作失败', icon: 'none' })
  }
}

const isLiked = (comment: ArticleComment) => likedCommentIds.value.has(comment.id)

function isOfficial(comment: ArticleComment) {
  return comment.authorType === 'ADMIN_OFFICIAL'
}

/** 作者副标：员工带角色/门店快照，顾客只有昵称 */
function authorSubline(comment: ArticleComment) {
  return [comment.authorRole, comment.storeName].filter(Boolean).join(' · ')
}

function formatDate(dateStr?: string) {
  if (!dateStr) return ''
  return dateStr.slice(0, 10).replace(/-/g, '.')
}

function formatTime(dateStr?: string) {
  return dateStr ? dateStr.slice(0, 16).replace('T', ' ').slice(0, 16) : ''
}

const hasMoreComments = computed(() => commentsPage.value < commentsTotalPages.value)
</script>

<template>
  <view class="page-root">
    <AppNavBar />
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
      <view class="px-4 pb-4 pt-4">
        <rich-text class="article-content" :nodes="renderedContent" />
      </view>

      <!-- 评论区（M5-N2） -->
      <view class="comment-section">
        <view class="comment-header">
          <text class="comment-title">评论 ({{ commentsTotal }})</text>
        </view>

        <view v-if="comments.length === 0 && !commentsLoading" class="comment-empty">
          <text class="comment-empty-text">暂无评论，来说两句吧～</text>
        </view>

        <view v-for="comment in comments" :key="comment.id" class="comment-item">
          <view class="comment-avatar" :class="{ 'comment-avatar-official': isOfficial(comment) }">
            <text class="comment-avatar-text">{{ comment.authorName.slice(0, 1) }}</text>
          </view>
          <view class="comment-main">
            <view class="comment-author-row">
              <text
                class="comment-author"
                :class="{ 'comment-author-official': isOfficial(comment) }"
              >
                {{ comment.authorName }}
              </text>
              <text v-if="isOfficial(comment)" class="comment-official-tag">官方</text>
            </view>
            <text v-if="authorSubline(comment)" class="comment-subline">{{
              authorSubline(comment)
            }}</text>
            <text class="comment-content">{{ comment.content }}</text>
            <view class="comment-footer">
              <text class="comment-time">{{ formatTime(comment.createdAt) }}</text>
              <view class="comment-like" @tap="toggleLike(comment)">
                <text
                  class="comment-like-icon"
                  :class="{ 'comment-like-active': isLiked(comment) }"
                >
                  {{ isLiked(comment) ? '♥' : '♡' }}
                </text>
                <text class="comment-like-count">{{
                  comment.likesCount > 0 ? comment.likesCount : '有帮助'
                }}</text>
              </view>
            </view>
          </view>
        </view>

        <view v-if="hasMoreComments" class="comment-more" @tap="loadMoreComments">
          <text class="comment-more-text">{{
            commentsLoading ? '加载中...' : '查看更多评论'
          }}</text>
        </view>

        <!-- 未登录引导 / 登录评论输入框 -->
        <view class="comment-editor">
          <template v-if="isLoggedIn">
            <input
              v-model="commentInput"
              class="comment-input"
              placeholder-class="comment-input-placeholder"
              placeholder="说说你的想法…"
              :maxlength="500"
              confirm-type="send"
              @confirm="submitComment"
            />
            <button
              class="comment-send"
              :disabled="submitting || !commentInput.trim()"
              @tap="submitComment"
            >
              发送
            </button>
          </template>
          <template v-else>
            <view class="comment-login-guide" @tap="requireLogin">
              <text class="comment-login-text">登录后即可评论</text>
              <text class="comment-login-btn">去登录</text>
            </view>
          </template>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #ffffff;
}

.article-title {
  font-size: 36rpx;
  font-weight: 600;
  color: #2a2a2e;
  line-height: 1.4;
}

.category-tag {
  background: rgba(110, 71, 176, 0.1);
  border-radius: 8rpx;
  padding: 4rpx 12rpx;
}

.category-tag-text {
  font-size: 22rpx;
  color: #6e47b0;
  font-weight: 600;
}

.article-meta {
  font-size: 24rpx;
  color: #5c5c64;
}

.article-cover {
  height: 380rpx;
}

/* 正文基础排版（Quill 的 ql-* class 在 rich-text 中会丢，靠标签默认样式 + 容器设置） */
.article-content {
  font-size: 28rpx;
  line-height: 1.6;
  color: #2a2a2e;
  word-break: break-all;
}

/* ---------- 评论区 ---------- */
.comment-section {
  background-color: #f6f5f8;
  padding: 24rpx 24rpx 48rpx;
}

.comment-header {
  margin-bottom: 20rpx;
}

.comment-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.comment-empty {
  padding: 40rpx 0;
  text-align: center;
}

.comment-empty-text {
  font-size: 24rpx;
  color: $mc-mute;
}

.comment-item {
  display: flex;
  background: #ffffff;
  border-radius: 16rpx;
  padding: 24rpx;
  margin-bottom: 16rpx;
}

.comment-avatar {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: rgba(110, 71, 176, 0.12);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.comment-avatar-official {
  background: rgba(202, 138, 4, 0.15);
}

.comment-avatar-text {
  font-size: 26rpx;
  color: #6e47b0;
  font-weight: 600;
}

.comment-avatar-official .comment-avatar-text {
  color: #ca8a04;
}

.comment-main {
  flex: 1;
  margin-left: 16rpx;
  min-width: 0;
}

.comment-author-row {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.comment-author {
  font-size: 26rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.comment-author-official {
  color: #ca8a04;
}

.comment-official-tag {
  font-size: 22rpx;
  color: #ca8a04;
  border: 1rpx solid rgba(202, 138, 4, 0.5);
  border-radius: 6rpx;
  padding: 0 8rpx;
}

.comment-subline {
  display: block;
  font-size: 24rpx;
  color: $mc-ink-2;
  margin-top: 2rpx;
}

.comment-content {
  display: block;
  font-size: 26rpx;
  color: #2a2a2e;
  line-height: 1.5;
  margin-top: 8rpx;
  word-break: break-all;
}

.comment-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 12rpx;
}

.comment-time {
  font-size: 24rpx;
  color: $mc-ink-2;
}

.comment-like {
  display: flex;
  align-items: center;
  gap: 6rpx;
  padding: 4rpx 8rpx;
}

.comment-like-icon {
  font-size: 26rpx;
  color: $mc-mute;
}

.comment-like-active {
  color: $mc-purple;
}

.comment-like-count {
  font-size: 24rpx;
  color: $mc-ink-2;
}

.comment-more {
  padding: 16rpx 0;
  text-align: center;
}

.comment-more-text {
  font-size: 24rpx;
  color: #6e47b0;
}

.comment-editor {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-top: 8rpx;
}

.comment-input {
  flex: 1;
  height: 72rpx;
  background: #ffffff;
  border-radius: 36rpx;
  padding: 0 28rpx;
  font-size: 26rpx;
  /* 显式声明文字色：darkmode 下微信原生 input 默认文字随系统变白，浅色底上不可见 */
  color: #2a2a2e;
}

.comment-input-placeholder {
  color: $mc-mute;
}

.comment-send {
  height: 72rpx;
  line-height: 72rpx;
  padding: 0 32rpx;
  background: $mc-purple;
  color: $mc-paper;
  font-size: 26rpx;
  border-radius: 36rpx;

  &[disabled] {
    background: rgba(110, 71, 176, 0.4);
    color: rgba(255, 255, 255, 0.7);
  }
}

.comment-login-guide {
  flex: 1;
  height: 72rpx;
  background: $mc-paper;
  border-radius: 36rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 28rpx;
}

.comment-login-text {
  font-size: 24rpx;
  color: $mc-mute;
}

.comment-login-btn {
  font-size: 24rpx;
  color: $mc-purple;
  font-weight: 600;
}
</style>
