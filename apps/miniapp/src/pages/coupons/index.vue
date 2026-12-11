<script setup lang="ts">
import type { PendingGrant } from '@/api/coupon'
import type { MyCoupon } from '@/api/mall'
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { couponApi } from '@/api/coupon'
import { mallApi } from '@/api/mall'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const list = ref<MyCoupon[]>([])
const loading = ref(true)
const isLoggedIn = ref(false)
/** 待领取条（券发放反馈 C2）：弹窗被频控/错过时的兜底入口 */
const pendingGrants = ref<PendingGrant[]>([])
const pendingExpanded = ref(false)
const claimingGrantId = ref('')

/** 到店券（待使用优先）与兑换卡两分区；兑换卡渲染行为保持不变 */
const storeCoupons = computed(() => {
  const rank = (c: MyCoupon) => (c.status === 'ISSUED' ? 0 : c.status === 'REDEEMED' ? 1 : 2)
  return list.value
    .filter((c) => c.kind === 'STORE_VISIT')
    .sort(
      (a, b) =>
        rank(a) - rank(b) || new Date(a.expireAt).getTime() - new Date(b.expireAt).getTime(),
    )
})
const redeemCoupons = computed(() => list.value.filter((c) => c.kind !== 'STORE_VISIT'))

const STATUS_TEXT: Record<string, string> = {
  ISSUED: '待兑换',
  REDEEMED: '已兑换',
  EXPIRED: '已过期',
}

const STORE_STATUS_TEXT: Record<string, string> = {
  ISSUED: '待使用',
  REDEEMED: '已核销',
  EXPIRED: '已过期',
}

function fmtDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function load() {
  isLoggedIn.value = !!uni.getStorageSync('token')
  if (!isLoggedIn.value) {
    loading.value = false
    pendingGrants.value = []
    return
  }
  loading.value = true
  try {
    const res = await mallApi.myCoupons()
    list.value = res.data || []
  } catch (error: any) {
    console.error('兑换卡加载失败:', error)
  }
  try {
    const res = await couponApi.pendingGrants()
    pendingGrants.value = res.data?.grants ?? []
  } catch {
    pendingGrants.value = []
  } finally {
    loading.value = false
  }
}

onShow(load)

/** 内联领取：成功 toast + 本地移除 + 静默刷新券包列表（不闪全页 loading） */
async function claimPending(grant: PendingGrant) {
  if (claimingGrantId.value) return
  claimingGrantId.value = grant.grantId
  try {
    await couponApi.claimGrant(grant.grantId)
    uni.showToast({ title: '已放入券包', icon: 'success' })
    pendingGrants.value = pendingGrants.value.filter((g) => g.grantId !== grant.grantId)
    if (pendingGrants.value.length === 0) pendingExpanded.value = false
    try {
      const res = await mallApi.myCoupons()
      list.value = res.data || []
    } catch (error: any) {
      console.error('券包刷新失败:', error)
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '领取失败，请稍后再试', icon: 'none' })
  } finally {
    claimingGrantId.value = ''
  }
}

function goLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

function goRedeem(item: MyCoupon) {
  uni.navigateTo({ url: `/pages/coupon/redeem?token=${item.token}` })
}

/** 到店券出示：未核销跳「我的门店」并自动打开券码（无效态只提示） */
function openStoreCoupon(item: MyCoupon) {
  if (item.status !== 'ISSUED') {
    uni.showToast({
      title: item.status === 'REDEEMED' ? '该到店券已核销' : '该到店券已过期',
      icon: 'none',
    })
    return
  }
  uni.navigateTo({ url: `/pages/store/bound?couponId=${item.id}` })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">我的券包</text>

    <template v-if="!isLoggedIn">
      <view class="empty-block">
        <text class="empty-title">登录后查看我的券包</text>
        <view class="primary-btn" @tap="goLogin">
          <text class="primary-btn-text">去登录</text>
        </view>
      </view>
    </template>

    <template v-else>
      <view v-if="loading" class="hint-text">加载中...</view>

      <!-- 待领取条（券发放反馈 C2）：首页弹窗被频控/错过时的兜底入口，点开内联逐个领取 -->
      <view v-if="!loading && pendingGrants.length > 0" class="pending-block">
        <view class="pending-head" @tap="pendingExpanded = !pendingExpanded">
          <view class="pending-badge">
            <text class="pending-badge-text">{{ pendingGrants.length }}</text>
          </view>
          <text class="pending-title">待领取</text>
          <text class="pending-sub">{{ pendingGrants.length }} 张券待领取</text>
          <text class="pending-toggle">{{ pendingExpanded ? '收起 ▴' : '展开 ▾' }}</text>
        </view>
        <view v-if="pendingExpanded" class="pending-list">
          <view v-for="grant in pendingGrants" :key="grant.grantId" class="pending-row">
            <view class="pending-row-info">
              <view class="pending-row-name-row">
                <text class="pending-row-name">{{ grant.templateName }}</text>
                <text class="pending-row-kind">
                  {{ grant.kind === 'STORE_VISIT' ? '到店券' : '兑换卡' }}
                </text>
              </view>
              <text class="pending-row-meta">{{ fmtDate(grant.expireAt) }} 前有效</text>
            </view>
            <view
              class="pending-claim-btn"
              :class="{ disabled: claimingGrantId === grant.grantId }"
              @tap="claimPending(grant)"
            >
              <text class="pending-claim-text">
                {{ claimingGrantId === grant.grantId ? '领取中…' : '领取' }}
              </text>
            </view>
          </view>
        </view>
      </view>

      <view v-if="list.length === 0" class="empty-block">
        <text class="empty-title">还没有券</text>
        <text class="empty-sub">参与「推荐有礼」等活动即可获得兑换卡</text>
      </view>

      <template v-else>
        <!-- 到店券：门店 / 有效期 / 状态；未核销点开出示券码 -->
        <template v-if="storeCoupons.length > 0">
          <view class="sec-head">
            <text class="sec-title">到店券</text>
            <text class="sec-sub">到店出示券码即可使用</text>
          </view>
          <view class="coupon-list">
            <view
              v-for="item in storeCoupons"
              :key="item.id"
              class="coupon-card store-coupon"
              :class="{ dimmed: item.status !== 'ISSUED' }"
              @tap="openStoreCoupon(item)"
            >
              <view class="store-coupon-badge">
                <text class="store-coupon-badge-text">到店</text>
              </view>
              <view class="coupon-info">
                <text class="coupon-name">{{ item.couponName }}</text>
                <text class="coupon-product">{{ item.storeVisit?.storeName || '门店' }}</text>
                <text class="coupon-meta">{{ fmtDate(item.expireAt) }} 前有效</text>
              </view>
              <view class="coupon-right">
                <text class="coupon-status" :class="item.status.toLowerCase()">{{
                  STORE_STATUS_TEXT[item.status] || item.status
                }}</text>
                <view v-if="item.status === 'ISSUED'" class="store-present-btn">
                  <text class="store-present-text">出示券码</text>
                </view>
              </view>
            </view>
          </view>
        </template>

        <!-- 兑换卡：行为不变 -->
        <template v-if="redeemCoupons.length > 0">
          <view class="sec-head">
            <text class="sec-title">兑换卡</text>
          </view>
          <view class="coupon-list">
            <view
              v-for="item in redeemCoupons"
              :key="item.id"
              class="coupon-card"
              :class="{ dimmed: item.status !== 'ISSUED' }"
            >
              <image
                class="coupon-cover"
                :src="item.coverImage || '/static/default-avatar.png'"
                mode="aspectFill"
              />
              <view class="coupon-info">
                <text class="coupon-name">{{ item.couponName }}</text>
                <text v-if="item.productName" class="coupon-product">{{ item.productName }}</text>
                <text class="coupon-meta">
                  {{
                    item.status === 'REDEEMED' && item.redeemedAt
                      ? `${fmtDate(item.redeemedAt)} 已兑换`
                      : `${fmtDate(item.expireAt)} 前有效`
                  }}
                </text>
              </view>
              <view class="coupon-right">
                <text class="coupon-status" :class="item.status.toLowerCase()">{{
                  STATUS_TEXT[item.status] || item.status
                }}</text>
                <view v-if="item.status === 'ISSUED'" class="redeem-btn" @tap="goRedeem(item)">
                  <text class="redeem-btn-text">去兑换</text>
                </view>
              </view>
            </view>
          </view>
        </template>
      </template>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

.empty-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 80rpx 40rpx;
  margin-top: 40rpx;
}
.empty-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #333333;
}
.empty-sub {
  font-size: 24rpx;
  color: #999999;
}
.hint-text {
  padding: 48rpx 0;
  text-align: center;
  font-size: 24rpx;
  color: #999999;
}

.sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 28rpx 4rpx 16rpx;
}
.sec-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
}
.sec-sub {
  font-size: 22rpx;
  color: #8a8a92;
}

.coupon-list {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}
.coupon-card {
  display: flex;
  align-items: center;
  gap: 20rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
}
.coupon-card.dimmed {
  opacity: 0.72;
}

/* 到店券：lilac 徽标 + 出示入口（品牌紫链接态） */
.store-coupon:active {
  opacity: 0.85;
}
.store-coupon-badge {
  width: 120rpx;
  height: 120rpx;
  border-radius: 16rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.store-coupon-badge-text {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 26rpx;
  font-weight: 700;
  color: #6e47b0;
  letter-spacing: 2rpx;
}
.store-present-btn {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.8);
}
.store-present-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #57368e;
}
.coupon-cover {
  width: 120rpx;
  height: 120rpx;
  border-radius: 16rpx;
  background: #f1e9df;
  flex-shrink: 0;
}
.coupon-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.coupon-name {
  font-size: 28rpx;
  font-weight: 700;
  color: #333333;
}
.coupon-product {
  font-size: 22rpx;
  color: #5c5c64;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.coupon-meta {
  font-size: 20rpx;
  color: #b0a89d;
}
.coupon-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12rpx;
  flex-shrink: 0;
}
.coupon-status {
  font-size: 22rpx;
}
.coupon-status.issued {
  color: #8a8a92;
}
.coupon-status.redeemed {
  color: #4e8a5a;
}
.coupon-status.expired {
  color: #b0a89d;
}
.redeem-btn {
  padding: 10rpx 28rpx;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  border-radius: 32rpx;
}
.redeem-btn-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #ffffff;
}

/* 待领取条（券发放反馈 C2）：白卡 + 数量红点徽标，内联展开逐个领取 */
.pending-block {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
  margin-top: 20rpx;
}
.pending-head {
  display: flex;
  align-items: center;
  gap: 16rpx;
}
.pending-badge {
  min-width: 36rpx;
  height: 36rpx;
  border-radius: 999rpx;
  background: #e0533d;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 8rpx;
  flex-shrink: 0;
}
.pending-badge-text {
  font-size: 20rpx;
  font-weight: 700;
  color: #ffffff;
}
.pending-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #333333;
}
.pending-sub {
  flex: 1;
  min-width: 0;
  font-size: 22rpx;
  color: #8a8a92;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pending-toggle {
  font-size: 22rpx;
  color: #6e47b0;
  flex-shrink: 0;
}
.pending-list {
  margin-top: 20rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.pending-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  background: #f9f7fb;
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 16rpx;
  padding: 20rpx;
}
.pending-row-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.pending-row-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  overflow: hidden;
}
.pending-row-name {
  font-size: 26rpx;
  font-weight: 600;
  color: #333333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pending-row-kind {
  font-size: 20rpx;
  color: #6e47b0;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 2rpx 12rpx;
  flex-shrink: 0;
}
.pending-row-meta {
  font-size: 20rpx;
  color: #b0a89d;
}
.pending-claim-btn {
  padding: 10rpx 28rpx;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  border-radius: 32rpx;
  flex-shrink: 0;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }

  &.disabled {
    opacity: 0.6;
  }
}
.pending-claim-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #ffffff;
}

.primary-btn {
  margin-top: 16rpx;
  padding: 20rpx 80rpx;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  border-radius: 44rpx;
}
.primary-btn-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #ffffff;
}
</style>
