<script setup lang="ts">
import type { ServiceReminder } from '@/api/serviceDesk'
import { onPullDownRefresh, onReachBottom, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { serviceDeskApi } from '@/api/serviceDesk'

definePage({
  style: {
    navigationBarTitleText: '服务动态',
    backgroundColor: '#FBF7F4',
    enablePullDownRefresh: true,
  },
})

const rows = ref<ServiceReminder[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const finished = ref(false)

onShow(() => {
  if (!uni.getStorageSync('token')) {
    uni.showToast({ title: '请先登录', icon: 'none' })
    setTimeout(() => {
      // H5 端栈=1 时 navigateBack 走 success 且无动作，fail 不触发——显式判栈兜底
      if (getCurrentPages().length > 1) uni.navigateBack()
      else uni.reLaunch({ url: '/pages/index' })
    }, 800)
    return
  }
  refresh()
})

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
    <AppNavBar title="服务动态" />
    <view class="feed-content">
      <template v-if="rows.length > 0">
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
              <text class="item-title">{{ item.title }}</text>
            </view>
            <text class="item-time">{{ formatTime(item.occurredAt) }}</text>
          </view>
          <text class="item-body">{{ item.body }}</text>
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

<style scoped>
.feed-page {
  min-height: 100vh;
  background: #fbf7f4;
  padding: 0;
  box-sizing: border-box;
}
.feed-content {
  padding: 24rpx 32rpx 60rpx;
}
.feed-item {
  background: #fff;
  border: 1rpx solid #f0e4dc;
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
  background: #c4737e;
  margin-right: 12rpx;
  flex-shrink: 0;
}
.item-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #3d2b28;
}
.item-time {
  font-size: 22rpx;
  color: #b7a49c;
  margin-left: 16rpx;
  flex-shrink: 0;
}
.item-body {
  display: block;
  margin-top: 10rpx;
  font-size: 26rpx;
  color: #8a756e;
  line-height: 1.6;
}
.list-end {
  display: block;
  text-align: center;
  margin-top: 24rpx;
  font-size: 22rpx;
  color: #c4b3ab;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 200rpx;
}
.empty-title {
  font-size: 32rpx;
  color: #6b554e;
  font-weight: 500;
}
.empty-desc {
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #b7a49c;
}
</style>
