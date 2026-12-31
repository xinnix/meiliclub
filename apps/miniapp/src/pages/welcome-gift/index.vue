<script setup lang="ts">
import type {
  WelcomeGiftActiveResult,
  WelcomeGiftClaimedCoupon,
  WelcomeGiftPackItemView,
  WelcomeGiftSkippedItem,
} from '@/api/welcome-gift'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { authApi } from '@/api/auth'
import { welcomeGiftApi } from '@/api/welcome-gift'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const packIdParam = ref('')
const sourceParam = ref('DIRECT')

const loading = ref(true)
const errorMsg = ref('')
const isLoggedIn = ref(false)
const data = ref<WelcomeGiftActiveResult | null>(null)
const claiming = ref(false)
/** 从未登录点一键领取跳去登录，返回本页后自动续接领取 */
const autoClaimPending = ref(false)
/** H5 端无微信一键获取手机号时的手填手机号兜底弹窗 */
const showManualPhoneModal = ref(false)
const manualPhoneInput = ref('')
const bindingPhone = ref(false)

/** 领取成功后本地记录当次结果（含跳过提示），兼容已领重进态 */
const claimedCoupons = computed<WelcomeGiftClaimedCoupon[]>(() => data.value?.claim?.coupons ?? [])
const skippedItems = computed<WelcomeGiftSkippedItem[]>(() => data.value?.claim?.skipped ?? [])
const pack = computed(() => data.value?.pack ?? null)
const claimStatus = computed(() => data.value?.claimStatus ?? null)
const isClaimed = computed(() => claimStatus.value === 'CLAIMED')
const needsPhone = computed(() => isLoggedIn.value && claimStatus.value === 'PHONE_REQUIRED')
const isIneligible = computed(() => isLoggedIn.value && claimStatus.value === 'INELIGIBLE')

const totalCouponCount = computed(() =>
  (pack.value?.items ?? []).reduce((sum, item) => sum + (item.quantity || 1), 0),
)

const KIND_TAG: Record<string, string> = {
  MALL_DISCOUNT: '商城抵扣券',
  STORE_VISIT: '到店体验券',
  REDEEM: '免费兑换卡',
}

function fmtYuan(fen: number): string {
  if (fen <= 0) return '0'
  return fen % 100 === 0 ? `${fen / 100}` : (fen / 100).toFixed(2)
}

function fmtDate(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
}

function itemFaceText(item: WelcomeGiftPackItemView): string {
  const t = item.template
  if (t.kind === 'MALL_DISCOUNT') {
    return t.discountFen > 0 ? `¥${fmtYuan(t.discountFen)}` : '优惠'
  }
  if (t.kind === 'STORE_VISIT') {
    return t.displayPriceFen > 0 ? `¥${fmtYuan(t.displayPriceFen)}` : '到店礼'
  }
  return '0元兑'
}

function itemThresholdText(item: WelcomeGiftPackItemView): string {
  const t = item.template
  if (t.kind === 'MALL_DISCOUNT') {
    return t.minOrderFen > 0 ? `满 ¥${fmtYuan(t.minOrderFen)} 可用` : '无门槛使用'
  }
  if (t.kind === 'STORE_VISIT') return '到店体验'
  return '实物免兑'
}

function itemValidityText(item: WelcomeGiftPackItemView): string {
  const t = item.template
  if (t.validityType === 'FIXED_RANGE' && t.validStartAt && t.validEndAt) {
    return `${fmtDate(t.validStartAt)} - ${fmtDate(t.validEndAt)}`
  }
  return `领取后 ${t.validDays} 天内有效`
}

function claimedFaceText(c: WelcomeGiftClaimedCoupon): string {
  if (c.kind === 'MALL_DISCOUNT') return c.discountFen > 0 ? `¥${fmtYuan(c.discountFen)}` : '优惠'
  if (c.kind === 'STORE_VISIT')
    return c.displayPriceFen > 0 ? `¥${fmtYuan(c.displayPriceFen)}` : '到店礼'
  return '0元兑'
}

function claimedActionText(c: WelcomeGiftClaimedCoupon): string {
  if (c.status !== 'ISSUED') return c.status === 'REDEEMED' ? '已使用' : '已过期'
  if (c.kind === 'STORE_VISIT') {
    return c.storeVisitOrderId ? '出示券码' : '选门店去体验'
  }
  if (c.kind === 'REDEEM') return '去兑换'
  return '去使用'
}

async function fetchActive(silent = false) {
  if (!silent) loading.value = true
  errorMsg.value = ''
  try {
    const res = await welcomeGiftApi.getActive(packIdParam.value || undefined, {
      showLoading: false,
    })
    data.value = res.data
  } catch (err: any) {
    errorMsg.value = err?.message || '新人礼加载失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

async function executeClaim() {
  if (!pack.value || claiming.value) return
  claiming.value = true
  try {
    const res = await welcomeGiftApi.claim(pack.value.id, sourceParam.value || 'DIRECT')
    const claimed = res.data
    // 立即更新为已领态并展示本次到账券与跳过提示
    data.value = {
      pack: pack.value,
      claimStatus: 'CLAIMED',
      claim: {
        id: claimed.claimId,
        claimedAt: new Date().toISOString(),
        source: sourceParam.value || 'DIRECT',
        coupons: claimed.coupons,
        skipped: claimed.skipped,
      },
      boundStoreId: data.value?.boundStoreId ?? null,
    }
    uni.showToast({
      title: claimed.skipped.length > 0 ? '已领取可用礼券' : '新人礼已放入券包',
      icon: 'success',
    })
  } catch (err: any) {
    const code = String(err?.errorCode || '')
    if (code === 'WELCOME_GIFT_PHONE_REQUIRED') {
      await fetchActive(true)
      uni.showToast({ title: '请先绑定手机号后再领取', icon: 'none' })
      return
    }
    if (code === 'WELCOME_GIFT_ALREADY_CLAIMED') {
      await fetchActive(true)
      return
    }
    uni.showToast({ title: err?.message || '领取失败，请稍后再试', icon: 'none' })
  } finally {
    claiming.value = false
  }
}

function handleClaimTap() {
  if (!pack.value || claiming.value) return
  if (!isLoggedIn.value) {
    autoClaimPending.value = true
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  if (needsPhone.value) {
    // 非小程序端打开手填手机号弹窗
    showManualPhoneModal.value = true
    return
  }
  if (isIneligible.value) {
    uni.showToast({ title: '当前账号暂不符合本活动领取条件', icon: 'none' })
    return
  }
  void executeClaim()
}

/** 微信小程序一键授权手机号并自动领取 */
async function onGetPhoneNumber(e: any) {
  const code = e?.detail?.code
  if (!code) {
    uni.showToast({ title: '未授权手机号，暂无法领取', icon: 'none' })
    return
  }
  bindingPhone.value = true
  try {
    await authApi.bindPhone(code)
    await fetchActive(true)
    if (claimStatus.value === 'ELIGIBLE') {
      await executeClaim()
    } else if (claimStatus.value === 'INELIGIBLE') {
      uni.showToast({ title: '该手机号已领取过本新人礼', icon: 'none' })
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || '手机号绑定失败', icon: 'none' })
  } finally {
    bindingPhone.value = false
  }
}

async function submitManualPhone() {
  const phone = manualPhoneInput.value.trim()
  if (!/^1\d{10}$/.test(phone)) {
    uni.showToast({ title: '请输入 11 位有效手机号', icon: 'none' })
    return
  }
  bindingPhone.value = true
  try {
    await authApi.bindManualPhone(phone)
    showManualPhoneModal.value = false
    manualPhoneInput.value = ''
    await fetchActive(true)
    if (claimStatus.value === 'ELIGIBLE') {
      await executeClaim()
    } else if (claimStatus.value === 'INELIGIBLE') {
      uni.showToast({ title: '该手机号已领取过本新人礼', icon: 'none' })
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || '绑定手机号失败', icon: 'none' })
  } finally {
    bindingPhone.value = false
  }
}

function useCoupon(c: WelcomeGiftClaimedCoupon) {
  if (c.status !== 'ISSUED') {
    uni.showToast({ title: c.status === 'REDEEMED' ? '该券已使用' : '该券已过期', icon: 'none' })
    return
  }
  if (c.kind === 'STORE_VISIT') {
    if (c.storeVisitOrderId) {
      uni.navigateTo({ url: `/pages/store/bound?couponId=${c.id}` })
    } else {
      uni.navigateTo({ url: `/pages/store/claim?couponId=${c.id}` })
    }
    return
  }
  if (c.kind === 'REDEEM') {
    uni.navigateTo({ url: `/pages/coupon/redeem?token=${c.token}` })
    return
  }
  // MALL_DISCOUNT：优先跳指定单品详情，否则进商城
  if (c.firstProductSlug) {
    uni.navigateTo({ url: `/pages/product/detail?slug=${encodeURIComponent(c.firstProductSlug)}` })
  } else {
    uni.switchTab({
      url: '/pages/mall/index',
      fail: () => uni.navigateTo({ url: '/pages/mall/index' }),
    })
  }
}

function goMyCoupons() {
  uni.navigateTo({ url: '/pages/coupons/index' })
}

function goHome() {
  uni.switchTab({
    url: '/pages/index',
    fail: () => uni.reLaunch({ url: '/pages/index' }),
  })
}

onLoad((options: any) => {
  packIdParam.value = String(options?.packId || '')
  sourceParam.value = String(options?.source || 'DIRECT').toUpperCase()
})

onShow(async () => {
  const token = uni.getStorageSync('token')
  isLoggedIn.value = !!token
  await fetchActive()
  if (autoClaimPending.value && isLoggedIn.value) {
    autoClaimPending.value = false
    if (claimStatus.value === 'ELIGIBLE') {
      void executeClaim()
    }
  }
})
</script>

<template>
  <view class="page-root">
    <AppNavBar />

    <view v-if="loading" class="state-box">
      <text class="state-text">正在加载新人礼…</text>
    </view>

    <view v-else-if="errorMsg" class="state-box">
      <text class="state-text">{{ errorMsg }}</text>
      <view class="retry-btn" @tap="fetchActive()">
        <text class="retry-btn-text">重新加载</text>
      </view>
    </view>

    <view v-else-if="!pack" class="state-box">
      <text class="empty-title">当前暂无可领新人礼</text>
      <text class="empty-sub">去商城或门店看看更多会员权益吧</text>
      <view class="retry-btn" @tap="goHome">
        <text class="retry-btn-text">返回首页</text>
      </view>
    </view>

    <template v-else>
      <!-- 顶部主视觉 -->
      <view class="hero-card">
        <image v-if="pack.coverImage" class="hero-cover" :src="pack.coverImage" mode="aspectFill" />
        <view class="hero-body">
          <view class="hero-badge">
            <text class="hero-badge-text">
              {{ isClaimed ? '已收入券包' : `新人专享 · ${totalCouponCount} 张礼券` }}
            </text>
          </view>
          <text class="hero-title">{{ pack.title }}</text>
          <text v-if="pack.subtitle" class="hero-sub">{{ pack.subtitle }}</text>
        </view>
      </view>

      <!-- 跳过子券温和提示（若有） -->
      <view v-if="isClaimed && skippedItems.length > 0" class="skip-banner">
        <text class="skip-banner-title">部分子券暂不可领，其余可用礼券已为你发放：</text>
        <text v-for="s in skippedItems" :key="s.couponTemplateId" class="skip-banner-item">
          · {{ s.templateName }}（{{ s.reason }}）
        </text>
      </view>

      <!-- 已领取状态：展示到账券清单 + 每张券直接去使用按钮 -->
      <template v-if="isClaimed">
        <view class="sec-head">
          <text class="sec-title">已到账礼券</text>
          <text class="sec-link" @tap="goMyCoupons">查看全部券包 ›</text>
        </view>

        <view class="coupon-list">
          <view
            v-for="c in claimedCoupons"
            :key="c.id"
            class="ticket-card"
            :class="{
              'ticket-card--store': c.kind === 'STORE_VISIT',
              'ticket-card--dim': c.status !== 'ISSUED',
            }"
          >
            <view class="ticket-left">
              <text class="ticket-face">{{ claimedFaceText(c) }}</text>
              <text class="ticket-tag">{{ KIND_TAG[c.kind] || '优惠券' }}</text>
            </view>
            <view class="ticket-dash" />
            <view class="ticket-mid">
              <text class="ticket-name">{{ c.couponName }}</text>
              <text class="ticket-scope">{{
                c.applyScopeSummary || c.productName || '全场适用'
              }}</text>
              <text class="ticket-expire">{{ fmtDate(c.expireAt) }} 前有效</text>
            </view>
            <view
              class="ticket-cta"
              :class="{ 'ticket-cta--disabled': c.status !== 'ISSUED' }"
              @tap="useCoupon(c)"
            >
              <text class="ticket-cta-text">{{ claimedActionText(c) }}</text>
            </view>
          </view>
        </view>
      </template>

      <!-- 未领取状态：预览全部礼包子券 -->
      <template v-else>
        <view class="sec-head">
          <text class="sec-title">礼包内含礼券</text>
          <text class="sec-sub">一键全部放入「我的券包」</text>
        </view>

        <view class="coupon-list">
          <view
            v-for="item in pack.items"
            :key="item.id"
            class="ticket-card"
            :class="{
              'ticket-card--store': item.template.kind === 'STORE_VISIT',
              'ticket-card--dim': !item.available,
            }"
          >
            <view class="ticket-left">
              <text class="ticket-face">{{ itemFaceText(item) }}</text>
              <text class="ticket-tag">{{ itemThresholdText(item) }}</text>
            </view>
            <view class="ticket-dash" />
            <view class="ticket-mid">
              <view class="ticket-name-row">
                <text class="ticket-name">{{ item.template.name }}</text>
                <text v-if="item.quantity > 1" class="ticket-qty">×{{ item.quantity }}</text>
              </view>
              <text class="ticket-scope">
                {{ item.template.applyScopeSummary || item.template.productName || '全场适用' }}
              </text>
              <text class="ticket-expire">{{ itemValidityText(item) }}</text>
            </view>
            <view class="ticket-kind-pill">
              <text class="ticket-kind-pill-text">
                {{ item.available ? KIND_TAG[item.template.kind] || '礼券' : '暂不可领' }}
              </text>
            </view>
          </view>
        </view>

        <view class="tips-box">
          <text class="tips-text">
            · 商城抵扣券下单时自动匹配，面额达到商品价可 0 元免费兑换；
          </text>
          <text class="tips-text">
            · 到店体验券先领入券包，有效期自领取时起算，随时选定适用门店即可出示核销码。
          </text>
        </view>
      </template>

      <!-- 底部操作栏 -->
      <view class="bottom-bar">
        <template v-if="isClaimed">
          <view class="cta-btn" @tap="goMyCoupons">
            <text class="cta-btn-text">前往我的券包</text>
          </view>
        </template>

        <template v-else-if="isIneligible">
          <view class="cta-btn cta-btn--disabled">
            <text class="cta-btn-text">暂不符合本新人礼领取条件</text>
          </view>
        </template>

        <template v-else-if="needsPhone">
          <!-- #ifdef MP-WEIXIN -->
          <button
            class="cta-btn cta-btn--native"
            open-type="getPhoneNumber"
            :disabled="bindingPhone || claiming"
            @getphonenumber="onGetPhoneNumber"
          >
            <text class="cta-btn-text">
              {{ bindingPhone || claiming ? '领取中…' : '授权手机号并一键领取' }}
            </text>
          </button>
          <!-- #endif -->
          <!-- #ifndef MP-WEIXIN -->
          <view
            class="cta-btn"
            :class="{ 'cta-btn--disabled': bindingPhone }"
            @tap="handleClaimTap"
          >
            <text class="cta-btn-text">绑定手机号并一键领取</text>
          </view>
          <!-- #endif -->
        </template>

        <template v-else>
          <view class="cta-btn" :class="{ 'cta-btn--disabled': claiming }" @tap="handleClaimTap">
            <text class="cta-btn-text">
              {{ claiming ? '领取中…' : isLoggedIn ? '一键全部领取' : '登录并一键领取' }}
            </text>
          </view>
        </template>
      </view>
    </template>

    <!-- H5 手填手机号兜底弹窗 -->
    <view v-if="showManualPhoneModal" class="modal-mask" @tap="showManualPhoneModal = false">
      <view class="modal-card" @tap.stop>
        <text class="modal-title">绑定手机号领取新人礼</text>
        <text class="modal-sub">该新人礼开启了手机号防刷校验，绑定后将立即为你发券</text>
        <input
          v-model="manualPhoneInput"
          class="modal-input"
          type="number"
          maxlength="11"
          placeholder="请输入 11 位手机号"
        />
        <view class="modal-actions">
          <view class="modal-btn-cancel" @tap="showManualPhoneModal = false">
            <text class="modal-btn-cancel-text">取消</text>
          </view>
          <view class="modal-btn-ok" @tap="submitManualPhone">
            <text class="modal-btn-ok-text">{{ bindingPhone ? '绑定中…' : '确认并领取' }}</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 16rpx 32rpx 200rpx;
  box-sizing: border-box;
}

.state-box {
  margin-top: 100rpx;
  padding: 64rpx 40rpx;
  background: #ffffff;
  border-radius: 28rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
}

.state-text {
  font-size: 26rpx;
  color: #5c5c64;
}

.empty-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 34rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.empty-sub {
  font-size: 24rpx;
  color: #8a8a92;
}

.retry-btn {
  margin-top: 12rpx;
  padding: 16rpx 48rpx;
  background: #1c1c22;
  border-radius: 999rpx;
}

.retry-btn-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #ffffff;
}

.hero-card {
  margin-top: 12rpx;
  background: linear-gradient(155deg, #efe8f7 0%, #ffffff 100%);
  border: 1rpx solid rgba(110, 71, 176, 0.18);
  border-radius: 32rpx;
  overflow: hidden;
  box-shadow: 0 10rpx 28rpx rgba(110, 71, 176, 0.08);
}

.hero-cover {
  width: 100%;
  height: 300rpx;
  display: block;
}

.hero-body {
  padding: 32rpx 32rpx 36rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.hero-badge {
  align-self: flex-start;
  background: #ffffff;
  border: 1rpx solid rgba(110, 71, 176, 0.25);
  border-radius: 999rpx;
  padding: 6rpx 20rpx;
}

.hero-badge-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
}

.hero-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 42rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.3;
}

.hero-sub {
  font-size: 25rpx;
  color: #5c5c64;
  line-height: 1.5;
}

.skip-banner {
  margin-top: 20rpx;
  padding: 20rpx 24rpx;
  border-radius: 20rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(110, 71, 176, 0.22);
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.skip-banner-title {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}

.skip-banner-item {
  font-size: 24rpx;
  color: #5c5c64;
}

.sec-head {
  margin-top: 32rpx;
  margin-bottom: 16rpx;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.sec-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.sec-sub {
  font-size: 24rpx;
  color: #5c5c64;
}

.sec-link {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}

.coupon-list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.ticket-card {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 26rpx 22rpx;
  background: #ffffff;
  border: 1rpx solid rgba(42, 42, 46, 0.08);
  border-radius: 24rpx;

  &.ticket-card--store {
    background: #efe8f7;
    border-color: rgba(110, 71, 176, 0.24);
  }

  &.ticket-card--dim {
    opacity: 0.6;
  }
}

.ticket-left {
  width: 148rpx;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
}

.ticket-face {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 38rpx;
  font-weight: 700;
  color: #6e47b0;
}

.ticket-tag {
  font-size: 22rpx;
  color: #5c5c64;
  text-align: center;
}

.ticket-dash {
  width: 0;
  height: 92rpx;
  border-left: 2rpx dashed rgba(110, 71, 176, 0.28);
  flex-shrink: 0;
}

.ticket-mid {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.ticket-name-row {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.ticket-name {
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ticket-qty {
  font-size: 24rpx;
  font-weight: 700;
  color: #6e47b0;
  flex-shrink: 0;
}

.ticket-scope {
  font-size: 24rpx;
  color: #5c5c64;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ticket-expire {
  font-size: 24rpx;
  color: #5c5c64;
}

.ticket-kind-pill {
  flex-shrink: 0;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: rgba(110, 71, 176, 0.1);
}

.ticket-kind-pill-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #6e47b0;
}

.ticket-cta {
  flex-shrink: 0;
  padding: 12rpx 22rpx;
  border-radius: 999rpx;
  background: #1c1c22;

  &:active {
    opacity: 0.85;
  }

  &.ticket-cta--disabled {
    background: #8a8a92;
  }
}

.ticket-cta-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
}

.tips-box {
  margin-top: 28rpx;
  padding: 20rpx 24rpx;
  border-radius: 20rpx;
  background: rgba(255, 255, 255, 0.72);
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.tips-text {
  font-size: 24rpx;
  line-height: 1.6;
  color: #5c5c64;
}

.bottom-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(246, 245, 248, 0.96);
  border-top: 1rpx solid rgba(42, 42, 46, 0.06);
}

.cta-btn {
  height: 92rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    opacity: 0.85;
  }

  &.cta-btn--disabled {
    opacity: 0.45;
  }

  &.cta-btn--native {
    border: none;
    margin: 0;
    padding: 0;
    line-height: 1;
    &::after {
      border: none;
    }
  }
}

.cta-btn-text {
  font-size: 30rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 2rpx;
}

.modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(28, 28, 34, 0.55);
  z-index: 10001;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 40rpx;
}

.modal-card {
  width: 100%;
  max-width: 600rpx;
  background: #ffffff;
  border-radius: 28rpx;
  padding: 36rpx 32rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.modal-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.modal-sub {
  font-size: 24rpx;
  color: #5c5c64;
  line-height: 1.5;
}

.modal-input {
  height: 84rpx;
  padding: 0 24rpx;
  background: #f6f5f8;
  border-radius: 16rpx;
  font-size: 28rpx;
  color: #2a2a2e;
}

.modal-actions {
  margin-top: 8rpx;
  display: flex;
  gap: 16rpx;
}

.modal-btn-cancel,
.modal-btn-ok {
  flex: 1;
  height: 80rpx;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.modal-btn-cancel {
  background: #f6f5f8;
}

.modal-btn-cancel-text {
  font-size: 26rpx;
  color: #5c5c64;
}

.modal-btn-ok {
  background: #1c1c22;
}

.modal-btn-ok-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #ffffff;
}
</style>
