<script setup lang="ts">
import type { PointsLedgerRow, PointsSummary } from '@/api/points'
import { onReachBottom, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { POINTS_REASON_TEXT, pointsApi } from '@/api/points'

definePage({
  style: {
    navigationStyle: 'custom',
    enablePullDownRefresh: true,
    backgroundColor: '#F6F5F8',
  },
})

const summary = ref<PointsSummary | null>(null)
const rows = ref<PointsLedgerRow[]>([])
const page = ref(1)
const totalPages = ref(1)
const loading = ref(false)
// 审核合规：未登录不再自动跳转登录页，展示可浏览空态，由用户主动选择登录
const notLoggedIn = ref(false)

async function reload() {
  page.value = 1
  loading.value = true
  try {
    const [summaryRes, ledgerRes] = await Promise.all([
      pointsApi.getSummary(),
      pointsApi.getLedger({ page: 1 }),
    ])
    summary.value = summaryRes.data
    rows.value = ledgerRes.data || []
    totalPages.value = ledgerRes.totalPages || 1
  } catch (error: any) {
    console.error('积分明细加载失败:', error)
    // 401/未登录（http 层刷新失败已清凭证）→ 走登录引导空态；其余错误提示并保留旧数据
    if (error?.statusCode === 401 || String(error?.message || '').includes('Unauthorized')) {
      notLoggedIn.value = true
    } else {
      uni.showToast({ title: '加载失败', icon: 'none' })
    }
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (loading.value || page.value >= totalPages.value) return
  loading.value = true
  try {
    const next = page.value + 1
    const res = await pointsApi.getLedger({ page: next })
    rows.value = [...rows.value, ...(res.data || [])]
    page.value = next
    totalPages.value = res.totalPages || 1
  } catch {
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

onShow(() => {
  // 审核合规：未登录不强制跳转，展示引导空态，用户可随时返回或主动登录
  if (!uni.getStorageSync('token')) {
    notLoggedIn.value = true
    return
  }
  notLoggedIn.value = false
  reload()
})

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

onPullDownRefresh(async () => {
  await reload()
  uni.stopPullDownRefresh()
})

onReachBottom(() => {
  loadMore()
})

function formatTime(val: string) {
  return val ? new Date(val).toLocaleString('zh-CN') : ''
}

function reasonText(row: PointsLedgerRow) {
  return POINTS_REASON_TEXT[row.reasonCode] || row.reason
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">我的积分</text>
    <!-- 余额头部 -->
    <view class="balance-card">
      <text class="balance-label">当前积分</text>
      <text class="balance-value">{{ summary?.pointsBalance ?? '—' }}</text>
    </view>

    <!-- 流水列表 -->
    <view v-if="notLoggedIn" class="empty-wrap">
      <text class="empty-text">登录后查看积分明细</text>
      <view class="login-cta" @tap="goToLogin">
        <text class="login-cta-text"> 去登录 </text>
      </view>
    </view>
    <view v-else-if="rows.length === 0 && !loading" class="empty-text">暂无积分记录</view>
    <view v-else class="ledger-list">
      <view v-for="row in rows" :key="row.id" class="ledger-item">
        <view class="ledger-info">
          <text class="ledger-reason">{{ reasonText(row) }}</text>
          <text class="ledger-time">{{ formatTime(row.createdAt) }}</text>
        </view>
        <view class="ledger-right">
          <text class="ledger-delta" :class="{ positive: row.delta >= 0 }">
            {{ row.delta >= 0 ? `+${row.delta}` : row.delta }}
          </text>
          <text class="ledger-balance">余额 {{ row.balanceAfter }}</text>
        </view>
      </view>
      <view v-if="page >= totalPages && rows.length > 0" class="list-end">没有更多了</view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

.balance-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  border-radius: 24rpx;
  padding: 48rpx 36rpx;
  margin-bottom: 24rpx;
}

.balance-label {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.8);
}

.balance-value {
  font-size: 72rpx;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.1;
}

/* 流水 */
.ledger-list {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 0 32rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
}

.ledger-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 0;
  border-bottom: 2rpx solid rgba(42, 42, 46, 0.06);

  &:last-of-type {
    border-bottom: none;
  }
}

.ledger-info {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.ledger-reason {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.ledger-time {
  font-size: 24rpx;
  color: #5c5c64;
}

.ledger-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8rpx;
}

.ledger-delta {
  font-size: 28rpx;
  font-weight: 700;
  color: #e5484d;

  &.positive {
    color: #22a06b;
  }
}

.ledger-balance {
  font-size: 24rpx;
  color: #5c5c64;
}

.list-end {
  text-align: center;
  padding: 24rpx 0;
  font-size: 24rpx;
  color: $mc-mute;
}

.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #8a8a92;
}

/* 未登录空态与登录引导 */
.empty-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.empty-wrap .empty-text {
  padding-bottom: 0;
}

.login-cta {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 32rpx;
  padding: 20rpx 80rpx;
  background: #1c1c22;
  border-radius: 44rpx;

  &:active {
    opacity: 0.85;
  }
}

.login-cta-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}
</style>
