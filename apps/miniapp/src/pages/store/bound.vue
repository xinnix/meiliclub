<script setup lang="ts">
import type { ChannelBindingResult, ChannelStore } from '@/api/channel'
import type { MyCoupon } from '@/api/mall'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { channelApi } from '@/api/channel'
import { mallApi } from '@/api/mall'
import { skinApi } from '@/api/skin'
import AppNavBar from '@/components/AppNavBar.vue'
import { dismissBeauticianGuide, isBeauticianGuideSuppressed } from '@/components/beautician-guide'
import BeauticianGuideCard from '@/components/BeauticianGuideCard.vue'
import McQrCode from '@/components/McQrCode.vue'
import StorePicker from '@/components/StorePicker.vue'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
    usingComponents: {
      'contact-plugin-cell': 'plugin://contactPlugin/cell',
    },
  },
})

/**
 * 我的门店（演示 s-bound / 方案 §四、§六）。
 * 门店卡（导航/电话）→ 美容师卡三态（触点归一 B4，已抽 BeauticianGuideCard 组件）：
 * 有美容师显卡（avatar/职务 + 企微保持联系，加好友关系已由活码线建立，不再引导）/
 * 无美容师有启用中活码显「加门店美容师」按钮（长按识别）/ 都无不渲染
 * → B2 挂点①：绑店无美容师且活码启用时顶部高亮引导（可关闭，7 天频控）
 * → 换一家门店（12 个月 2 次）→ 我的到店券（票样式，点开出示券码 QR）。
 */
const bindingView = ref<ChannelBindingResult | null>(null)
const coupons = ref<MyCoupon[]>([])
const hasReport = ref(false)
const loading = ref(true)
const notLoggedIn = ref(false)
const loadError = ref('')

const binding = computed(() => bindingView.value?.binding ?? null)
const store = computed(() => binding.value?.store ?? null)
const staff = computed(() => binding.value?.storeStaff ?? null)
const remainingRebinds = computed(() => bindingView.value?.remainingRebinds ?? 0)

/** 门店活码启用态（后端 getMine 不过滤活码状态；对齐区域码匹配口径：仅 ACTIVE 可引导加好友） */
const liveCodeActive = computed(() => store.value?.liveCode?.status === 'ACTIVE')

/**
 * B2 挂点①：绑店无美容师且活码启用 → 顶部高亮引导卡（组件 highlight 形态）。
 * 频控：关闭记 beautician_guide_dismissed=yyyymmdd，7 天内不再高亮（降级普通卡），
 * 跨第 7 天自动恢复；每次进页（loadAll）重读 storage。
 */
const guideSuppressed = ref(false)
const highlightGuideActive = computed(
  () => !!store.value && !staff.value && liveCodeActive.value && !guideSuppressed.value,
)

function onGuideDismiss() {
  guideSuppressed.value = true
  dismissBeauticianGuide()
}

/** 换绑选店（复用选店列表） */
const mode = ref<'view' | 'rebind'>('view')
const rebindSelectedId = ref('')
const rebindSelectedStore = ref<ChannelStore | null>(null)
const rebinding = ref(false)

/** 券码出示态 */
const presenting = ref<MyCoupon | null>(null)
const pendingCouponId = ref('')

const STATUS_TEXT: Record<string, string> = {
  ISSUED: '待使用',
  REDEEMED: '已核销',
  EXPIRED: '已过期',
}

const canConfirmRebind = computed(
  () =>
    !!rebindSelectedStore.value &&
    rebindSelectedStore.value.id !== store.value?.id &&
    !rebinding.value,
)

/** 换绑入口剩余次数文案 */
const rebindMeta = computed(() =>
  remainingRebinds.value > 0
    ? `12 个月内还可换 ${remainingRebinds.value} 次`
    : '换绑次数已用完（12 个月 2 次）',
)

function toast(title: string) {
  uni.showToast({ title, icon: 'none' })
}

function fmtDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`
}

function couponStoreName(coupon: MyCoupon): string {
  return coupon.storeVisit?.storeName || store.value?.name || '门店'
}

function isIssued(coupon: MyCoupon): boolean {
  return coupon.status === 'ISSUED'
}

function statusText(coupon: MyCoupon): string {
  return STATUS_TEXT[coupon.status] || coupon.status
}

function isUnauthorized(error: any): boolean {
  return error?.statusCode === 401 || String(error?.message || '').includes('Unauthorized')
}

function sortCoupons(list: MyCoupon[]): MyCoupon[] {
  const rank = (c: MyCoupon) => (c.status === 'ISSUED' ? 0 : c.status === 'REDEEMED' ? 1 : 2)
  return [...list].sort(
    (a, b) => rank(a) - rank(b) || new Date(a.expireAt).getTime() - new Date(b.expireAt).getTime(),
  )
}

async function loadBinding() {
  const res = await channelApi.getBinding()
  bindingView.value = res.data
}

async function loadCoupons() {
  const res = await mallApi.myCoupons()
  coupons.value = sortCoupons((res.data || []).filter((c) => c.kind === 'STORE_VISIT'))
}

async function loadReportFlag() {
  const res = await skinApi.listReports()
  hasReport.value = (res.data || []).length > 0
}

async function loadAll() {
  if (!uni.getStorageSync('token')) {
    notLoggedIn.value = true
    loading.value = false
    return
  }
  loading.value = true
  loadError.value = ''
  guideSuppressed.value = isBeauticianGuideSuppressed()
  const [bindResult, couponResult, reportResult] = await Promise.allSettled([
    loadBinding(),
    loadCoupons(),
    loadReportFlag(),
  ])
  const rejected = [bindResult, couponResult, reportResult].find(
    (r): r is PromiseRejectedResult => r.status === 'rejected',
  )
  if (rejected && isUnauthorized(rejected.reason)) {
    notLoggedIn.value = true
  } else if (bindResult.status === 'rejected') {
    loadError.value = bindResult.reason?.message || '门店信息加载失败'
  } else {
    // 券/报告失败不阻塞门店卡（pill 与券区降级为空）
    if (couponResult.status === 'rejected') coupons.value = []
    if (reportResult.status === 'rejected') hasReport.value = false
  }
  loading.value = false

  if (pendingCouponId.value) {
    const target = pendingCouponId.value
    pendingCouponId.value = ''
    openCouponById(target)
  }
}

onLoad((options) => {
  pendingCouponId.value = String((options as Record<string, string> | undefined)?.couponId || '')
})

onShow(() => {
  void loadAll()
})

function goLogin() {
  const redirect = encodeURIComponent('/pages/store/bound')
  uni.navigateTo({ url: `/pages/login?redirect=${redirect}` })
}

function goClaim() {
  uni.navigateTo({ url: '/pages/store/claim' })
}

// ─── 门店卡：导航 / 电话 ───────────────────────────────────────

function openNavigation() {
  const s = store.value
  if (!s) return
  if (s.latitude == null || s.longitude == null) {
    toast('门店暂未配置位置信息')
    return
  }
  uni.openLocation({
    latitude: s.latitude,
    longitude: s.longitude,
    name: s.name,
    address: s.address || '',
    scale: 18,
  })
}

function callStore() {
  const phone = store.value?.phone
  if (!phone) {
    toast('门店暂未配置联系电话')
    return
  }
  uni.makePhoneCall({ phoneNumber: phone })
}

// ─── 换绑 ────────────────────────────────────────────────────

function startRebind() {
  if (remainingRebinds.value <= 0) {
    toast('12 个月内最多换绑 2 次，如需再次更换请联系客服')
    return
  }
  rebindSelectedId.value = store.value?.id || ''
  rebindSelectedStore.value = null
  mode.value = 'rebind'
}

function cancelRebind() {
  mode.value = 'view'
  rebindSelectedId.value = ''
  rebindSelectedStore.value = null
}

function onRebindStoreSelect(s: ChannelStore) {
  rebindSelectedId.value = s.id
  rebindSelectedStore.value = s
}

function onRebindStoresLoaded(list: ChannelStore[]) {
  // 当前门店不在结果里（被搜索过滤/已停用）：清掉预选，默认第一家
  if (rebindSelectedId.value && list.some((s) => s.id === rebindSelectedId.value)) return
  if (rebindSelectedStore.value) return
  rebindSelectedId.value = list[0]?.id || ''
  rebindSelectedStore.value = list[0] ?? null
}

async function confirmRebind() {
  if (!canConfirmRebind.value || !rebindSelectedStore.value) return
  rebinding.value = true
  try {
    const res = await channelApi.rebind(rebindSelectedStore.value.id)
    bindingView.value = res.data
    mode.value = 'view'
    rebindSelectedStore.value = null
    rebindSelectedId.value = ''
    toast('已换绑门店')
  } catch (error: any) {
    toast(error?.message || '换绑失败，请稍后重试')
    if (String(error?.errorCode || '').includes('REBIND')) {
      // 次数/状态类错误：以服务端为准刷新
      void loadBinding().catch(() => undefined)
    }
  } finally {
    rebinding.value = false
  }
}

// ─── 券码出示 ─────────────────────────────────────────────────

function openCouponById(couponId: string) {
  const coupon = coupons.value.find((c) => c.id === couponId)
  if (!coupon) return
  if (!isIssued(coupon)) {
    toast('该到店券已核销或已过期')
    return
  }
  presenting.value = coupon
}

function openPresent(coupon: MyCoupon) {
  if (!isIssued(coupon)) {
    toast('该到店券已核销或已过期')
    return
  }
  presenting.value = coupon
}

function closePresent() {
  presenting.value = null
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">{{
      mode === 'rebind' ? '换一家门店' : '我的门店与专属美容师'
    }}</text>

    <!-- 登录门槛 -->
    <view v-if="notLoggedIn && !loading" class="state-card glass-card">
      <view class="state-dot lime" />
      <text class="state-title">登录后查看我的门店</text>
      <text class="state-sub">绑定门店后可查看到店券与专属美容师</text>
      <view class="primary-btn" @tap="goLogin">
        <text class="primary-btn-text">去登录</text>
      </view>
    </view>

    <!-- 换绑选店 -->
    <template v-else-if="mode === 'rebind'">
      <view class="rebind-content">
        <view class="rebind-head">
          <text class="rebind-back" @tap="cancelRebind">‹ 返回</text>
        </view>
        <view class="rebind-hint glass-card">
          <text class="rebind-hint-text"
            >换绑只影响之后的到店服务与订单，已添加的美容师不受影响。</text
          >
          <text class="rebind-hint-count">{{ rebindMeta }}</text>
        </view>
        <StorePicker
          :selected-id="rebindSelectedId"
          :disabled="rebinding"
          @select="onRebindStoreSelect"
          @loaded="onRebindStoresLoaded"
        />
      </view>
      <view class="action-bar">
        <view class="primary-btn" :class="{ disabled: !canConfirmRebind }" @tap="confirmRebind">
          <text class="primary-btn-text">{{ rebinding ? '换绑中…' : '确认换绑' }}</text>
        </view>
      </view>
    </template>

    <!-- 主视图 -->
    <template v-else>
      <view v-if="loading && !bindingView" class="state-card glass-card">
        <text class="state-sub">正在加载我的门店…</text>
      </view>

      <view v-else-if="loadError" class="state-card glass-card">
        <text class="state-title">加载失败</text>
        <text class="state-sub">{{ loadError }}</text>
        <view class="primary-btn" @tap="loadAll">
          <text class="primary-btn-text">重试</text>
        </view>
      </view>

      <!-- 未绑定门店：整页引导去选店 -->
      <view v-else-if="!binding || !store" class="state-card glass-card">
        <view class="state-dot lime" />
        <text class="state-title">还没有绑定门店</text>
        <text class="state-sub">领取到店券后，这里会展示你的专属门店与美容师</text>
        <view class="primary-btn" @tap="goClaim">
          <text class="primary-btn-text">去领券选门店</text>
        </view>
      </view>

      <template v-else>
        <view class="content">
          <!-- 门店卡（合并区块上半：门店信息 + 导航/电话） -->
          <view class="store-card glass-card">
            <view class="store-hero">
              <view class="bound-badge">
                <view class="pip" />
                <text class="bound-badge-text">已为你绑定</text>
              </view>
            </view>
            <text class="store-name">{{ store.name }}</text>
            <text class="store-addr">{{ store.address || '地址待完善' }}</text>
            <view class="ghost-row">
              <view class="ghost-btn" @tap="openNavigation">
                <text class="ghost-btn-text">导航到店</text>
              </view>
              <view class="ghost-btn" @tap="callStore">
                <text class="ghost-btn-text">联系门店</text>
              </view>
            </view>
          </view>

          <!-- 合并区块下半：专属美容师（B2 挂点①高亮引导 / 三态卡） -->
          <view class="sec-head">
            <text class="sec-title">专属美容师</text>
            <text class="sec-sub">{{ staff ? '到店有人接待' : '绑定后到店有人接待' }}</text>
          </view>

          <!-- B2 挂点①：绑店无美容师且活码启用 → 顶部高亮引导（关闭 7 天内降级普通卡） -->
          <BeauticianGuideCard
            v-if="highlightGuideActive"
            :live-code="store.liveCode"
            highlight
            @close="onGuideDismiss"
          />

          <!-- 美容师卡（已加企微显卡 / 待加企微引导个人码 / 无美容师引导门店活码） -->
          <BeauticianGuideCard
            v-if="!highlightGuideActive"
            :staff="staff"
            :live-code="store.liveCode"
            :staff-wecom-added="binding.staffWecomAdded !== false"
            :staff-delivery="binding.staffDelivery ?? null"
            :has-report="hasReport"
          />

          <!-- 换绑入口 -->
          <view class="rebind-row" :class="{ disabled: remainingRebinds <= 0 }" @tap="startRebind">
            <text class="rebind-label">换一家门店</text>
            <view class="rebind-right">
              <text class="rebind-meta">{{ rebindMeta }}</text>
              <view class="arrow" />
            </view>
          </view>

          <!-- 我的到店券 -->
          <view class="sec-head">
            <text class="sec-title">我的到店券</text>
            <text v-if="coupons.length" class="sec-sub">共 {{ coupons.length }} 张</text>
          </view>

          <view v-if="coupons.length === 0" class="coupon-empty glass-card">
            <text class="state-sub">还没有到店券</text>
            <text class="coupon-empty-link" @tap="goClaim">领取到店体验券 ›</text>
          </view>

          <view v-else class="coupon-list">
            <view
              v-for="coupon in coupons"
              :key="coupon.id"
              class="coupon-ticket"
              :class="{ dimmed: !isIssued(coupon) }"
              @tap="openPresent(coupon)"
            >
              <view class="coupon-main">
                <text class="coupon-name">{{ coupon.couponName }}</text>
                <text class="coupon-store">{{ couponStoreName(coupon) }}</text>
                <text class="coupon-expire">{{ fmtDate(coupon.expireAt) }} 前有效</text>
              </view>
              <view class="coupon-perf" />
              <view class="coupon-side">
                <text class="coupon-status" :class="coupon.status.toLowerCase()">{{
                  statusText(coupon)
                }}</text>
                <text v-if="isIssued(coupon)" class="present-link">出示券码 ›</text>
              </view>
            </view>
          </view>
        </view>
      </template>
    </template>

    <!-- 券码出示态 -->
    <view v-if="presenting" class="sheet-mask" @tap="closePresent">
      <view class="sheet glass-card" @tap.stop>
        <text class="sheet-title">到店出示券码</text>
        <text class="sheet-coupon-name">{{ presenting.couponName }}</text>
        <McQrCode
          v-if="presenting.storeVisit?.code"
          :data="presenting.storeVisit.code"
          :size="220"
        />
        <text v-else class="sheet-warn">券码暂不可用，请到店联系门店或客服</text>
        <text class="sheet-store">{{ couponStoreName(presenting) }}</text>
        <text class="sheet-expire">有效期至 {{ fmtDate(presenting.expireAt) }}</text>
        <text class="sheet-hint">请向门店美容师出示此二维码</text>
        <view class="sheet-close" @tap="closePresent">
          <text class="sheet-close-text">关闭</text>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding-bottom: calc(env(safe-area-inset-bottom) + 200rpx);
  box-sizing: border-box;
}

.content {
  padding: 24rpx 32rpx 0;
}

/* 门店卡（合并区块上半）：玻璃卡 + lime 语义点缀（与我的页门店合并卡同语言） */
.store-card {
  padding: 32rpx;
  margin-bottom: 28rpx;
  background: linear-gradient(160deg, #f7f9ec 0%, #ffffff 62%);
  border-color: rgba(183, 200, 90, 0.45);
}

.store-hero {
  display: flex;
  align-items: center;
  margin-bottom: 16rpx;
}

.bound-badge {
  display: inline-flex;
  align-items: center;
  gap: 10rpx;
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: #e8edc8;
  border: 1rpx solid rgba(163, 178, 82, 0.45);
}

.pip {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #b7c85a;
  box-shadow: 0 0 16rpx rgba(183, 200, 90, 0.75);
}

.bound-badge-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #4d5817;
  letter-spacing: 1rpx;
}

.store-name {
  display: block;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 38rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.35;
}

.store-addr {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #8a8a92;
}

.ghost-row {
  display: flex;
  gap: 16rpx;
  margin-top: 28rpx;
}

/* 次级按钮：白底 lilac 描边（演示 btn-sec） */
.ghost-btn {
  flex: 1;
  height: 76rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.85);
  border: 1rpx solid #d2c2e8;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.7;
  }
}

.ghost-btn-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #57368e;
}

/* 区块标题：衬线 + 品牌紫点缀（与我的页 group-title 同语言） */
.sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 4rpx 4rpx 16rpx;
}

.sec-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 32rpx;
  font-weight: 700;
  color: #2a2a2e;
  letter-spacing: 1rpx;
}

.sec-sub {
  font-size: 22rpx;
  color: #8a8a92;
}

/* 换绑入口 */
.rebind-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.4);
  border-radius: 32rpx;
  padding: 30rpx 28rpx;
  margin-bottom: 32rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.8;
  }

  &.disabled {
    opacity: 0.45;
  }
}

.rebind-label {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.rebind-right {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}

.rebind-meta {
  font-size: 22rpx;
  color: #8a8a92;
}

.arrow {
  width: 14rpx;
  height: 14rpx;
  border-top: 3rpx solid $mc-mute-light;
  border-right: 3rpx solid $mc-mute-light;
  transform: rotate(45deg);
  flex-shrink: 0;
}

/* 到店券 */
.coupon-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.coupon-ticket {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 28rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 32rpx;
  box-shadow: 0 10rpx 28rpx rgba(79, 61, 120, 0.05);
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }

  &.dimmed {
    opacity: 0.6;
  }
}

.coupon-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.coupon-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.coupon-store {
  font-size: 22rpx;
  color: #5c5c64;
}

.coupon-expire {
  font-size: 22rpx;
  color: #8a8a92;
}

.coupon-perf {
  width: 0;
  height: 96rpx;
  border-left: 2rpx dashed rgba(110, 71, 176, 0.3);
  flex-shrink: 0;
}

.coupon-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10rpx;
  flex-shrink: 0;
}

.coupon-status {
  font-size: 22rpx;
  color: #8a8a92;

  &.issued {
    color: #6e47b0;
    font-weight: 600;
  }

  &.redeemed {
    color: $mc-success;
  }

  &.expired {
    color: #8a8a92;
  }
}

.present-link {
  font-size: 22rpx;
  font-weight: 600;
  color: #57368e;
}

.coupon-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  padding: 48rpx;
}

.coupon-empty-link {
  font-size: 26rpx;
  font-weight: 600;
  color: #6e47b0;
}

/* 通用状态卡 */
.state-card {
  margin: 80rpx 32rpx 0;
  padding: 56rpx 40rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20rpx;
}

.state-dot {
  width: 16rpx;
  height: 16rpx;
  border-radius: 50%;

  &.lime {
    background: #b7c85a;
    box-shadow: 0 0 20rpx rgba(183, 200, 90, 0.75);
  }
}

.state-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 38rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.state-sub {
  font-size: 24rpx;
  color: #8a8a92;
  text-align: center;
  line-height: 1.6;
}

/* 换绑视图 */
.rebind-content {
  padding: 24rpx 32rpx 200rpx;
}

.rebind-head {
  padding-bottom: 8rpx;
}

.rebind-back {
  font-size: 24rpx;
  color: #6e47b0;

  &:active {
    opacity: 0.6;
  }
}

.rebind-hint {
  padding: 28rpx;
  margin: 12rpx 0 28rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.rebind-hint-text {
  font-size: 24rpx;
  line-height: 1.6;
  color: #5c5c64;
}

.rebind-hint-count {
  font-size: 22rpx;
  color: #57368e;
}

/* 底部操作栏 */
.action-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 20rpx 32rpx;
  padding-bottom: calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(246, 245, 248, 0.96);
  backdrop-filter: blur(10px);
}

.primary-btn {
  height: 92rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }

  &.disabled {
    opacity: 0.4;
  }

  .state-card & {
    align-self: stretch;
    margin-top: 8rpx;
  }
}

.primary-btn-text {
  color: #ffffff;
  font-size: 32rpx;
  font-weight: 600;
  letter-spacing: 2rpx;
}

/* 券码出示态：遮罩 + 玻璃 sheet */
.sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 900;
  background: rgba(42, 42, 46, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 48rpx 40rpx;
}

.sheet {
  width: 100%;
  max-width: 620rpx;
  padding: 48rpx 40rpx 36rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
}

.sheet-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 38rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.sheet-coupon-name {
  font-size: 26rpx;
  font-weight: 600;
  color: #57368e;
  margin-bottom: 8rpx;
}

.sheet-warn {
  padding: 80rpx 24rpx;
  font-size: 24rpx;
  color: #8a8a92;
  text-align: center;
}

.sheet-store {
  font-size: 26rpx;
  color: #2a2a2e;
  margin-top: 8rpx;
}

.sheet-expire {
  font-size: 22rpx;
  color: #8a8a92;
}

.sheet-hint {
  font-size: 22rpx;
  color: #8a8a92;
}

.sheet-close {
  margin-top: 16rpx;
  align-self: stretch;
  height: 80rpx;
  border-radius: 999rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    opacity: 0.7;
  }
}

.sheet-close-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #57368e;
}
</style>
