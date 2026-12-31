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

/** 到店券、商城优惠券、兑换卡三分区 */
function rankCoupon(c: MyCoupon) {
  return c.status === 'ISSUED' ? 0 : c.status === 'REDEEMED' ? 1 : 2
}
function sortCoupons(items: MyCoupon[]) {
  return [...items].sort(
    (a, b) =>
      rankCoupon(a) - rankCoupon(b) ||
      new Date(a.expireAt).getTime() - new Date(b.expireAt).getTime(),
  )
}

const mallCoupons = computed(() =>
  sortCoupons(list.value.filter((c) => c.kind === 'MALL_DISCOUNT')),
)
const storeCoupons = computed(() => sortCoupons(list.value.filter((c) => c.kind === 'STORE_VISIT')))
const redeemCoupons = computed(() => sortCoupons(list.value.filter((c) => c.kind === 'REDEEM')))

const STATUS_TEXT: Record<string, string> = {
  ISSUED: '待兑换',
  REDEEMED: '已兑换',
  EXPIRED: '已过期',
}

const MALL_STATUS_TEXT: Record<string, string> = {
  ISSUED: '可使用',
  REDEEMED: '已使用',
  EXPIRED: '已过期',
}

const STORE_STATUS_TEXT: Record<string, string> = {
  ISSUED: '待使用',
  REDEEMED: '已核销',
  EXPIRED: '已过期',
}

function fmtYuan(fen?: number): string {
  const v = fen ?? 0
  if (v <= 0) return '0'
  return v % 100 === 0 ? `${v / 100}` : (v / 100).toFixed(2)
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

/** 商城抵扣券去使用：优先跳适用单品，否则跳商城首页 */
function useMallCoupon(item: MyCoupon) {
  if (item.status !== 'ISSUED') {
    uni.showToast({
      title: item.status === 'REDEEMED' ? '该优惠券已使用' : '该优惠券已过期',
      icon: 'none',
    })
    return
  }
  if (item.firstProductSlug) {
    uni.navigateTo({
      url: `/pages/product/detail?slug=${encodeURIComponent(item.firstProductSlug)}`,
    })
    return
  }
  uni.switchTab({
    url: '/pages/mall/index',
    fail: () => uni.navigateTo({ url: '/pages/mall/index' }),
  })
}

/** 到店券两态：未选店（orderId=null）去选店激活；已选店跳「我的门店」出示券码 */
function openStoreCoupon(item: MyCoupon) {
  if (item.status !== 'ISSUED') {
    uni.showToast({
      title: item.status === 'REDEEMED' ? '该到店券已核销' : '该到店券已过期',
      icon: 'none',
    })
    return
  }
  if (!item.storeVisit?.orderId) {
    uni.navigateTo({ url: `/pages/store/claim?couponId=${item.id}` })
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
        <!-- 商城优惠券（MALL_DISCOUNT）：下单抵扣/0元免兑 -->
        <template v-if="mallCoupons.length > 0">
          <view class="sec-head">
            <text class="sec-title">商城优惠券</text>
            <text class="sec-sub">下单结算自动抵扣，满额可 0 元兑</text>
          </view>
          <view class="coupon-list">
            <view
              v-for="item in mallCoupons"
              :key="item.id"
              class="coupon-card mall-coupon"
              :class="{ dimmed: item.status !== 'ISSUED' }"
              @tap="useMallCoupon(item)"
            >
              <view class="mall-coupon-badge">
                <text class="mall-coupon-val">¥{{ fmtYuan(item.discountFen) }}</text>
                <text class="mall-coupon-min">
                  {{ (item.minOrderFen ?? 0) > 0 ? `满¥${fmtYuan(item.minOrderFen)}` : '无门槛' }}
                </text>
              </view>
              <view class="coupon-info">
                <text class="coupon-name">{{ item.couponName }}</text>
                <text class="coupon-product">
                  {{ item.applyScopeSummary || '全场商品适用' }}
                </text>
                <text class="coupon-meta">
                  {{
                    item.validStartAt && new Date(item.validStartAt).getTime() > Date.now()
                      ? `${fmtDate(item.validStartAt)} 起可用`
                      : `${fmtDate(item.expireAt)} 前有效`
                  }}
                </text>
              </view>
              <view class="coupon-right">
                <text class="coupon-status" :class="item.status.toLowerCase()">{{
                  MALL_STATUS_TEXT[item.status] || item.status
                }}</text>
                <view v-if="item.status === 'ISSUED'" class="redeem-btn">
                  <text class="redeem-btn-text">去使用</text>
                </view>
              </view>
            </view>
          </view>
        </template>

        <!-- 到店券：未选店（待选门店）与已选店（出示券码）两态 -->
        <template v-if="storeCoupons.length > 0">
          <view class="sec-head">
            <text class="sec-title">到店券</text>
            <text class="sec-sub">选定门店后到店出示券码即可体验</text>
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
                <text class="coupon-product">
                  {{
                    item.storeVisit?.orderId
                      ? item.storeVisit.storeName || '已选门店'
                      : '待选门店 · 随时选店激活'
                  }}
                </text>
                <text class="coupon-meta">{{ fmtDate(item.expireAt) }} 前有效</text>
              </view>
              <view class="coupon-right">
                <text class="coupon-status" :class="item.status.toLowerCase()">{{
                  item.status === 'ISSUED' && !item.storeVisit?.orderId
                    ? '待选门店'
                    : STORE_STATUS_TEXT[item.status] || item.status
                }}</text>
                <view
                  v-if="item.status === 'ISSUED'"
                  :class="item.storeVisit?.orderId ? 'store-present-btn' : 'redeem-btn'"
                >
                  <text
                    :class="item.storeVisit?.orderId ? 'store-present-text' : 'redeem-btn-text'"
                  >
                    {{ item.storeVisit?.orderId ? '出示券码' : '去选店使用' }}
                  </text>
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
  background-color: $mc-bg;
  padding: 20rpx 32rpx 60rpx;
  box-sizing: border-box;
}

.empty-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  background: $mc-paper;
  border-radius: 24rpx;
  padding: 80rpx 40rpx;
  margin-top: 40rpx;
}
.empty-title {
  font-size: 32rpx;
  font-weight: 700;
  color: $mc-ink;
}
.empty-sub {
  font-size: 24rpx;
  color: $mc-mute;
}
.hint-text {
  padding: 48rpx 0;
  text-align: center;
  font-size: 24rpx;
  color: $mc-mute;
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
  color: $mc-ink;
}
.sec-sub {
  font-size: 24rpx;
  color: $mc-ink-2;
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
  background: $mc-paper;
  border-radius: 24rpx;
  padding: 24rpx;
}
.coupon-card.dimmed {
  opacity: 0.72;
}

/* 商城抵扣券：白卡 + 紫字面额块 */
.mall-coupon:active {
  opacity: 0.85;
}
.mall-coupon-badge {
  width: 120rpx;
  height: 120rpx;
  border-radius: 16rpx;
  background: $mc-lilac-tint;
  border: 1rpx solid rgba(110, 71, 176, 0.28);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
  flex-shrink: 0;
}
.mall-coupon-val {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: $mc-purple;
}
.mall-coupon-min {
  font-size: 22rpx;
  color: $mc-ink-2;
}

/* 到店券：lilac 徽标 + 出示入口（品牌紫链接态） */
.store-coupon:active {
  opacity: 0.85;
}
.store-coupon-badge {
  width: 120rpx;
  height: 120rpx;
  border-radius: 16rpx;
  background: $mc-lilac;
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
  color: $mc-purple;
  letter-spacing: 2rpx;
}
.store-present-btn {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  background: $mc-lilac;
  border: 1rpx solid rgba(210, 194, 232, 0.8);
}
.store-present-text {
  font-size: 24rpx;
  font-weight: 600;
  color: $mc-purple-deep;
}
.coupon-cover {
  width: 120rpx;
  height: 120rpx;
  border-radius: 16rpx;
  background: $mc-surface-soft;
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
  color: $mc-ink;
}
.coupon-product {
  font-size: 24rpx;
  color: $mc-ink-2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.coupon-meta {
  font-size: 24rpx;
  color: $mc-ink-2;
}
.coupon-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12rpx;
  flex-shrink: 0;
}
.coupon-status {
  font-size: 24rpx;
}
.coupon-status.issued {
  color: $mc-ink-2;
}
.coupon-status.redeemed {
  color: $mc-success;
}
.coupon-status.expired {
  color: $mc-mute;
}
.redeem-btn {
  padding: 10rpx 28rpx;
  background: $mc-cta;
  border-radius: 999rpx;
}
.redeem-btn-text {
  font-size: 24rpx;
  font-weight: 600;
  color: $mc-paper;
}

/* 待领取条（券发放反馈 C2）：白卡 + 数量红点徽标，内联展开逐个领取 */
.pending-block {
  background: $mc-paper;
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
  min-width: 40rpx;
  height: 40rpx;
  border-radius: 999rpx;
  background: $mc-danger;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 8rpx;
  flex-shrink: 0;
}
.pending-badge-text {
  font-size: 22rpx;
  font-weight: 700;
  color: $mc-paper;
}
.pending-title {
  font-size: 28rpx;
  font-weight: 700;
  color: $mc-ink;
}
.pending-sub {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: $mc-ink-2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pending-toggle {
  font-size: 24rpx;
  color: $mc-purple;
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
  background: $mc-lilac-tint;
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
  color: $mc-ink;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pending-row-kind {
  font-size: 22rpx;
  color: $mc-purple;
  background: $mc-lilac;
  border-radius: 999rpx;
  padding: 3rpx 14rpx;
  flex-shrink: 0;
}
.pending-row-meta {
  font-size: 24rpx;
  color: $mc-ink-2;
}
.pending-claim-btn {
  padding: 10rpx 28rpx;
  background: $mc-cta;
  border-radius: 999rpx;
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
  font-size: 24rpx;
  font-weight: 600;
  color: $mc-paper;
}

.primary-btn {
  margin-top: 16rpx;
  padding: 20rpx 80rpx;
  background: $mc-cta;
  border-radius: 999rpx;
}
.primary-btn-text {
  font-size: 28rpx;
  font-weight: 600;
  color: $mc-paper;
}
</style>
