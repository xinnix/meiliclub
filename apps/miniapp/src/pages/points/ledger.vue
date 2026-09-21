<script setup lang="ts">
import type { PointsLedgerRow, PointsSummary } from '@/api/points'
import { onReachBottom, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { POINTS_REASON_TEXT, pointsApi } from '@/api/points'

definePage({
  style: {
    navigationStyle: 'default',
    navigationBarBackgroundColor: '#F5FAFF',
    navigationBarTextStyle: 'black',
    navigationBarTitleText: '我的积分',
    enablePullDownRefresh: true,
    backgroundColor: '#F5FAFF',
  },
})

const summary = ref<PointsSummary | null>(null)
const rows = ref<PointsLedgerRow[]>([])
const page = ref(1)
const totalPages = ref(1)
const loading = ref(false)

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
  } finally {
    loading.value = false
  }
}

onShow(() => {
  if (!uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  reload()
})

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
    <!-- 余额头部 -->
    <view class="balance-card">
      <text class="balance-label">当前积分</text>
      <text class="balance-value">{{ summary?.pointsBalance ?? '—' }}</text>
    </view>

    <!-- 流水列表 -->
    <view v-if="rows.length === 0 && !loading" class="empty-text">暂无积分记录</view>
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
  background-color: #f5faff;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

.balance-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  background: linear-gradient(135deg, #00658d 0%, #00aeef 100%);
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
  font-weight: 800;
  color: #ffffff;
  line-height: 1.1;
}

/* 流水 */
.ledger-list {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 0 32rpx;
  border: 2rpx solid rgba(189, 200, 209, 0.2);
}

.ledger-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 0;
  border-bottom: 2rpx solid rgba(189, 200, 209, 0.1);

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
  font-weight: 500;
  color: #171c20;
}

.ledger-time {
  font-size: 22rpx;
  color: #6e7881;
}

.ledger-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8rpx;
}

.ledger-delta {
  font-size: 30rpx;
  font-weight: 700;
  color: #e5484d;

  &.positive {
    color: #22a06b;
  }
}

.ledger-balance {
  font-size: 22rpx;
  color: #6e7881;
}

.list-end {
  text-align: center;
  padding: 24rpx 0;
  font-size: 22rpx;
  color: #bdc8d1;
}

.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #6e7881;
}
</style>
