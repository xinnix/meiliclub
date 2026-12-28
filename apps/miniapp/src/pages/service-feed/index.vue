<script setup lang="ts">
import type { ServiceReminder } from '@/api/serviceDesk'
import { onPullDownRefresh, onReachBottom, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { REMINDER_TYPE_TEXT, serviceDeskApi } from '@/api/serviceDesk'
import AiContentNotice from '@/components/AiContentNotice.vue'
import { AI_ADVISOR_REMINDER_DISCLAIMER } from '@/config/ai-disclaimer'

definePage({
  style: {
    navigationBarTitleText: '服务动态',
    backgroundColor: '#F6F5F8',
    enablePullDownRefresh: true,
  },
})

const rows = ref<ServiceReminder[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const finished = ref(false)

// 审核合规：未登录不再踢回，展示可浏览空态，由用户主动选择登录
const notLoggedIn = ref(false)

onShow(() => {
  // 审核合规：未登录不强制跳转；数据接口未登录会 401，保留「未登录不发请求」短路
  if (!uni.getStorageSync('token')) {
    notLoggedIn.value = true
    return
  }
  notLoggedIn.value = false
  refresh()
})

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

onPullDownRefresh(async () => {
  await refresh()
  uni.stopPullDownRefresh()
})

onReachBottom(() => {
  if (!finished.value && !loading.value) loadMore()
})

async function refresh() {
  page.value = 1
  finished.value = false
  loading.value = true
  try {
    const res = await serviceDeskApi.listReminders(1)
    rows.value = res.data.rows
    total.value = res.data.total
    if (rows.value.length >= total.value) finished.value = true
  } catch {
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (finished.value) return
  loading.value = true
  try {
    const next = page.value + 1
    const res = await serviceDeskApi.listReminders(next)
    rows.value = [...rows.value, ...res.data.rows]
    page.value = next
    if (rows.value.length >= res.data.total) finished.value = true
  } catch {
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

async function onItemTap(item: ServiceReminder) {
  // 未读即标记（fire-and-forget），本地同步消除红点态
  if (!item.readAt) {
    item.readAt = new Date().toISOString()
    serviceDeskApi.markRemindersRead({ ids: [item.id] }).catch(() => undefined)
  }
  if (item.linkPath) {
    uni.navigateTo({
      url: item.linkPath,
      fail: () => uni.showToast({ title: '链接暂不可用', icon: 'none' }),
    })
  }
}

function formatTime(dateStr?: string) {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  const now = new Date()
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86400000)
  if (diffDays <= 0) return '今天'
  if (diffDays === 1) return '昨天'
  if (diffDays < 30) return `${diffDays} 天前`
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`
}
</script>

<template>
  <view class="feed-page">
    <AppNavBar />
    <text class="mc-page-title">服务动态</text>
    <view class="feed-content">
      <view v-if="notLoggedIn" class="empty">
        <text class="empty-title">登录后查看服务动态</text>
        <text class="empty-desc">下单后，物流进展和使用提醒会出现在这里</text>
        <view class="login-cta" @tap="goToLogin">
          <text class="login-cta-text"> 去登录 </text>
        </view>
      </view>
      <template v-else-if="rows.length > 0">
        <view
          v-for="item in rows"
          :key="item.id"
          class="feed-item"
          :class="{ unread: !item.readAt }"
          @tap="onItemTap(item)"
        >
          <view class="item-top">
            <view class="item-head">
              <view v-if="!item.readAt" class="dot" />
              <text class="item-tag">{{ REMINDER_TYPE_TEXT[item.type] }}</text>
              <text class="item-title">{{ item.title }}</text>
            </view>
            <text class="item-time">{{ formatTime(item.occurredAt) }}</text>
          </view>
          <text class="item-body">{{ item.body }}</text>
          <!-- 顾问动态正文可能来自 AI 生成的跟进话术（合规标识） -->
          <AiContentNotice
            v-if="item.type === 'ADVISOR_ACTION'"
            class="item-ai-notice"
            :text="AI_ADVISOR_REMINDER_DISCLAIMER"
          />
        </view>
        <text v-if="finished" class="list-end">— 没有更多了 —</text>
      </template>
      <view v-else-if="!loading" class="empty">
        <text class="empty-title">还没有服务动态</text>
        <text class="empty-desc">下单后，物流进展和使用提醒会出现在这里</text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.feed-page {
  min-height: 100vh;
  background: $mc-bg;
  padding: 0;
  box-sizing: border-box;
}
.feed-content {
  padding: 24rpx 32rpx 60rpx;
}
.feed-item {
  background: $mc-paper;
  border: 1rpx solid $mc-lilac;
  border-radius: 24rpx;
  padding: 28rpx 32rpx;
  margin-bottom: 20rpx;
}
.item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.item-head {
  display: flex;
  align-items: center;
  min-width: 0;
}
.dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: $mc-purple-light;
  margin-right: 12rpx;
  flex-shrink: 0;
}
.item-title {
  font-size: 32rpx;
  font-weight: 600;
  color: $mc-ink;
}
/* 类型标签：与首页服务台卡同款（物流/回购/顾问） */
.item-tag {
  flex-shrink: 0;
  margin-right: 10rpx;
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  background: $mc-lilac;
  font-size: 20rpx;
  font-weight: 600;
  color: $mc-purple;
  line-height: 1.6;
}
.item-time {
  font-size: 22rpx;
  color: $mc-mute;
  margin-left: 16rpx;
  flex-shrink: 0;
}
.item-body {
  display: block;
  margin-top: 10rpx;
  font-size: 26rpx;
  color: $mc-ink-2;
  line-height: 1.6;
}
.item-ai-notice {
  margin-top: 16rpx;
}
.list-end {
  display: block;
  text-align: center;
  margin-top: 24rpx;
  font-size: 22rpx;
  color: $mc-mute-light;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 200rpx;
}
.empty-title {
  font-size: 32rpx;
  color: $mc-ink;
  font-weight: 600;
}
.empty-desc {
  margin-top: 12rpx;
  font-size: 24rpx;
  color: $mc-mute;
}
/* 未登录空态登录引导 */
.login-cta {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 32rpx;
  padding: 20rpx 80rpx;
  background: $mc-cta;
  border-radius: 44rpx;
}
.login-cta:active {
  opacity: 0.85;
}
.login-cta-text {
  font-size: 28rpx;
  font-weight: 700;
  color: $mc-paper;
}
</style>
