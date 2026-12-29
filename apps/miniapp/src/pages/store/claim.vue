<script setup lang="ts">
import type { ChannelCouponTemplate, ChannelStore, CouponForSelectStoreResult } from '@/api/channel'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { channelApi } from '@/api/channel'
import AppNavBar from '@/components/AppNavBar.vue'
import StorePicker from '@/components/StorePicker.vue'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

/**
 * 领到店券 + 选店（支持两种模式）：
 * 1. 新领模式（无 couponId）：选可领券模板 + 选店 → POST /channel/coupons/claim
 * 2. 已入包到店券选店激活模式（带 ?couponId=）：展示券摘要与原固化有效期，默认预选已绑门店（标「已绑门店」）
 *    → POST /channel/coupons/:couponId/select-store → 跳 /pages/store/bound?couponId=
 */
const itemId = ref('')
const couponId = ref('')
const isActivateMode = computed(() => Boolean(couponId.value))
const isLoggedIn = ref(false)
/** 是否命中了映射到到店项目的预选券（用于报告入口提示文案） */
const matchedItem = ref(false)

const templates = ref<ChannelCouponTemplate[]>([])
const templatesLoading = ref(false)
const templatesError = ref('')
const selectedTemplateId = ref('')

/** 已入包到店券上下文 */
const couponDetail = ref<CouponForSelectStoreResult | null>(null)
const couponLoading = ref(false)
const couponError = ref('')

const selectedStore = ref<ChannelStore | null>(null)
const latestStores = ref<ChannelStore[]>([])
/** 已有绑定的门店：进入页面时优先选中（若在适用范围内） */
const bindingStoreId = ref('')
const bindingStoreName = ref('')

const claiming = ref(false)

const pickedTemplate = computed(
  () => templates.value.find((t) => t.id === selectedTemplateId.value) ?? null,
)

const effectiveServiceItemId = computed(() => {
  if (isActivateMode.value) return couponDetail.value?.template.serviceItemId || ''
  return itemId.value
})

const effectiveAllowedStoreIds = computed(() => {
  if (!isActivateMode.value) return []
  const tpl = couponDetail.value?.template
  if (!tpl || tpl.storeScopeType !== 'SELECTED') return []
  return tpl.storeScopeIds || []
})

const couponAlreadyBound = computed(() => Boolean(couponDetail.value?.coupon.fulfillOrderId))

const pageQuery = computed(() => {
  if (couponId.value) return `?couponId=${encodeURIComponent(couponId.value)}`
  if (itemId.value) return `?itemId=${encodeURIComponent(itemId.value)}`
  return ''
})
const loginUrl = computed(
  () => `/pages/login?redirect=${encodeURIComponent(`/pages/store/claim${pageQuery.value}`)}`,
)

function fmtDate(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 后端未提供「券样式」字段：按名称归类小样券（体验装/试用装同义），其余按服务券展示 */
function isSampleTicket(template: ChannelCouponTemplate): boolean {
  const text = `${template.name} ${template.product?.name ?? ''}`
  return /小样|体验装|试用装|旅行装|sample/i.test(text)
}

/** 分 → 券面价值（整元不补小数，对齐演示「¥398」） */
function fmtValue(fen: number): string {
  if (fen <= 0) return '免费'
  return fen % 100 === 0 ? `¥${fen / 100}` : `¥${(fen / 100).toFixed(2)}`
}

function toast(title: string) {
  uni.showToast({ title, icon: 'none' })
}

function selectTemplate(template: ChannelCouponTemplate) {
  if (claiming.value) return
  selectedTemplateId.value = template.id
}

/** 默认选中：报告入口优先服务券，否则第一张；已选且仍在列表里则保持 */
function autoSelectTemplate() {
  if (templates.value.length === 0) {
    selectedTemplateId.value = ''
    return
  }
  if (templates.value.some((t) => t.id === selectedTemplateId.value)) return
  const preferred = itemId.value ? templates.value.find((t) => !isSampleTicket(t)) : undefined
  selectedTemplateId.value = (preferred ?? templates.value[0]).id
}

async function loadTemplates() {
  if (templates.value.length === 0) templatesLoading.value = true
  templatesError.value = ''
  matchedItem.value = false
  try {
    // 报告入口：先按 serviceItemId 拉预选模板；无匹配（空列表）回落默认可领列表
    const params = itemId.value ? { serviceItemId: itemId.value } : undefined
    const res = await channelApi.listClaimableCouponTemplates(params)
    let list = res.data || []
    if (params && list.length === 0) {
      const fallback = await channelApi.listClaimableCouponTemplates()
      list = fallback.data || []
    } else {
      matchedItem.value = !!params
    }
    templates.value = list
    autoSelectTemplate()
  } catch (error: any) {
    templatesError.value = error?.message || '到店券加载失败，请稍后重试'
  } finally {
    templatesLoading.value = false
  }
}

/** 加载已入包到店券详情（?couponId= 激活模式） */
async function loadCouponDetail() {
  if (!couponId.value) return
  couponLoading.value = true
  couponError.value = ''
  try {
    const res = await channelApi.getCouponForSelectStore(couponId.value)
    couponDetail.value = res.data
  } catch (error: any) {
    couponError.value = error?.message || '到店券信息加载失败，请稍后重试'
  } finally {
    couponLoading.value = false
  }
}

/** 已有绑定时带出门店（失败静默：领取不依赖绑定查询） */
async function loadBinding() {
  try {
    const res = await channelApi.getBinding()
    const store = res.data?.binding?.store
    if (store) {
      bindingStoreId.value = store.id
      bindingStoreName.value = store.name
      if (latestStores.value.length > 0 && !selectedStore.value) {
        const match = latestStores.value.find((s) => s.id === store.id)
        if (match) selectedStore.value = match
      }
    }
  } catch {
    // 静默
  }
}

function onStoresLoaded(stores: ChannelStore[]) {
  latestStores.value = stores
  if (stores.length === 0) {
    selectedStore.value = null
    return
  }
  // 列表会因定位/搜索重建：选中项必须在当前列表里，否则回退到绑定门店或第一家
  const current = selectedStore.value && stores.find((s) => s.id === selectedStore.value!.id)
  if (current) {
    selectedStore.value = current
    return
  }
  const preferred = bindingStoreId.value
    ? stores.find((s) => s.id === bindingStoreId.value)
    : undefined
  selectedStore.value = preferred ?? stores[0]
}

function goBoundCode() {
  uni.redirectTo({ url: `/pages/store/bound?couponId=${couponId.value}` })
}

function onStoreSelect(store: ChannelStore) {
  selectedStore.value = store
}

function goLogin() {
  uni.navigateTo({ url: loginUrl.value })
}

async function onClaim() {
  if (claiming.value) return
  if (isActivateMode.value) {
    if (!couponDetail.value) return
    if (couponAlreadyBound.value) {
      goBoundCode()
      return
    }
    if (!selectedStore.value) {
      toast('请选择体验门店')
      return
    }
    claiming.value = true
    try {
      await channelApi.selectStoreForCoupon(couponId.value, selectedStore.value.id)
      uni.showToast({ title: '已生成核销码', icon: 'success' })
      setTimeout(() => {
        uni.redirectTo({ url: `/pages/store/bound?couponId=${couponId.value}` })
      }, 600)
    } catch (error: any) {
      claiming.value = false
      toast(error?.message || '选店激活失败，请稍后重试')
    }
    return
  }

  if (!pickedTemplate.value) {
    toast('请选择要领取的到店券')
    return
  }
  if (!selectedStore.value) {
    toast('请选择门店')
    return
  }

  claiming.value = true
  try {
    await channelApi.claimCoupon({
      templateId: pickedTemplate.value.id,
      storeId: selectedStore.value.id,
    })
    uni.showToast({ title: '领取成功', icon: 'success' })
    // 成功保持在途态防重复点击，跳转我的门店
    setTimeout(() => {
      uni.redirectTo({ url: '/pages/store/bound' })
    }, 600)
  } catch (error: any) {
    claiming.value = false
    toast(error?.message || '领取失败，请稍后重试')
    if (String(error?.errorCode || '').includes('LIMIT')) void loadTemplates()
  }
}

onLoad((options) => {
  const opts = (options as Record<string, string> | undefined) || {}
  itemId.value = String(opts.itemId || '')
  couponId.value = String(opts.couponId || '')
})

onShow(() => {
  isLoggedIn.value = !!uni.getStorageSync('token')
  if (!isLoggedIn.value) {
    templatesLoading.value = false
    couponLoading.value = false
    return
  }
  void loadBinding()
  if (isActivateMode.value) {
    void loadCouponDetail()
  } else {
    void loadTemplates()
  }
})
</script>

<template>
  <view class="page-root">
    <AppNavBar />

    <!-- 登录门槛：不自动跳转（审核合规），展示可浏览空态 + 主动登录 -->
    <view v-if="!isLoggedIn" class="login-card glass-card">
      <text class="login-title">登录后领取到店券</text>
      <text class="login-sub">领取后可在「我的券包」查看到店券与券码</text>
      <view class="primary-btn" @tap="goLogin">
        <text class="primary-btn-text">去登录</text>
      </view>
    </view>

    <template v-else-if="isActivateMode">
      <view class="content">
        <view class="head">
          <text class="head-title">选择体验门店</text>
          <text class="head-sub">选定门店后生成到店核销码，有效期以领入券包时为准</text>
        </view>

        <view v-if="couponLoading && !couponDetail" class="state-card">
          <text class="state-text">正在加载到店券…</text>
        </view>

        <view v-else-if="couponError" class="state-card">
          <text class="state-text">{{ couponError }}</text>
          <text class="state-link" @tap="loadCouponDetail">重试</text>
        </view>

        <template v-else-if="couponDetail">
          <view class="tickets">
            <view class="ticket service on">
              <view class="ticket-main">
                <view class="ticket-title-row">
                  <text class="ticket-name">{{ couponDetail.template.name }}</text>
                  <text class="ticket-picked">
                    {{ couponAlreadyBound ? '已选门店' : '待选门店' }}
                  </text>
                </view>
                <text class="ticket-sub">
                  {{ fmtDate(couponDetail.coupon.expireAt) }} 前有效 · 选店不重置有效期
                </text>
              </view>
              <view class="perf" />
              <text class="ticket-val">{{ fmtValue(couponDetail.template.displayPriceFen) }}</text>
            </view>
          </view>

          <view v-if="couponAlreadyBound" class="state-card">
            <text class="state-text">该到店券已选定体验门店</text>
            <text class="state-sub">前往「我的门店」即可出示核销码</text>
          </view>

          <template v-else>
            <view v-if="bindingStoreName" class="bound-note">
              <text class="bound-note-text">
                当前专属门店：{{ bindingStoreName }}（适用范围内将自动预选）
              </text>
            </view>

            <StorePicker
              :selected-id="selectedStore?.id || ''"
              :bound-store-id="bindingStoreId"
              :allowed-store-ids="effectiveAllowedStoreIds"
              :disabled="claiming"
              :service-item-id="effectiveServiceItemId"
              @select="onStoreSelect"
              @loaded="onStoresLoaded"
            />

            <text class="footnote">
              选店后会为你生成 0
              元到店单与核销码；核销前如选错门店，可在订单详情取消并退回券包重新选店。
            </text>
          </template>
        </template>
      </view>

      <view v-if="couponDetail" class="action-bar">
        <view
          class="primary-btn"
          :class="{ disabled: (!couponAlreadyBound && !selectedStore) || claiming }"
          @tap="onClaim"
        >
          <text class="primary-btn-text">
            {{
              couponAlreadyBound
                ? '去出示核销码'
                : claiming
                  ? '生成核销码中…'
                  : '确认门店并生成券码'
            }}
          </text>
        </view>
      </view>
    </template>

    <template v-else>
      <view class="content">
        <view class="head">
          <text class="head-title">领取到店体验券</text>
          <text class="head-sub">选一家门店，到店由美容师为你服务</text>
        </view>

        <view v-if="itemId" class="reco-note">
          <text class="reco-text">{{
            matchedItem ? '来自你的肌肤报告 · 已为你匹配服务券' : '到店服务 · 已为你筛选适用门店'
          }}</text>
        </view>

        <!-- 可领券票卡：点选一张领取 -->
        <view v-if="templatesLoading && templates.length === 0" class="state-card">
          <text class="state-text">正在加载到店券…</text>
        </view>

        <view v-else-if="templatesError" class="state-card">
          <text class="state-text">{{ templatesError }}</text>
          <text class="state-link" @tap="loadTemplates">重试</text>
        </view>

        <view v-else-if="templates.length === 0" class="state-card">
          <text class="state-text">暂无可领的到店券</text>
          <text class="state-sub">完成肌肤测评后，这里会出现适合你的到店体验</text>
        </view>

        <template v-else>
          <view class="tickets">
            <view
              v-for="template in templates"
              :key="template.id"
              class="ticket"
              :class="[
                isSampleTicket(template) ? 'sample' : 'service',
                { on: template.id === selectedTemplateId },
              ]"
              @tap="selectTemplate(template)"
            >
              <view class="ticket-main">
                <view class="ticket-title-row">
                  <text class="ticket-name">{{ template.name }}</text>
                  <text v-if="template.id === selectedTemplateId" class="ticket-picked">已选</text>
                </view>
                <text class="ticket-sub"
                  >{{ isSampleTicket(template) ? '到店领取' : '到店体验' }} ·
                  {{ template.validDays }} 天有效</text
                >
              </view>
              <view class="perf" />
              <text class="ticket-val">{{ fmtValue(template.displayPriceFen) }}</text>
            </view>
          </view>

          <view v-if="bindingStoreName" class="bound-note">
            <text class="bound-note-text">当前专属门店：{{ bindingStoreName }}</text>
          </view>

          <StorePicker
            :selected-id="selectedStore?.id || ''"
            :bound-store-id="bindingStoreId"
            :disabled="claiming"
            :service-item-id="itemId"
            @select="onStoreSelect"
            @loaded="onStoresLoaded"
          />

          <text class="footnote"
            >领取后这家门店就是你的「专属门店」，之后的订单与售后由门店协助。</text
          >
        </template>
      </view>

      <view v-if="templates.length > 0" class="action-bar">
        <view
          class="primary-btn"
          :class="{ disabled: !pickedTemplate || !selectedStore || claiming }"
          @tap="onClaim"
        >
          <text class="primary-btn-text">{{ claiming ? '领取中…' : '领取并绑定门店' }}</text>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding-bottom: 200rpx;
  box-sizing: border-box;
}

.content {
  padding: 12rpx 32rpx 0;
}

.head {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 12rpx 4rpx 24rpx;
}

.head-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 44rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.head-sub {
  font-size: 24rpx;
  color: #8a8a92;
}

.reco-note {
  margin-bottom: 20rpx;
  padding: 18rpx 24rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.6);
  border-radius: 16rpx;
}

.reco-text {
  font-size: 24rpx;
  color: #57368e;
}

/* 券票卡：服务券 lilac 底 / 小样券 lime-soft 底 + 虚线打孔 */
.tickets {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  margin-bottom: 24rpx;
}

.ticket {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 30rpx 28rpx;
  border-radius: 32rpx;
  border: 1rpx solid transparent;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }

  &.service {
    background: #efe8f7;
    border-color: rgba(210, 194, 232, 0.6);
  }

  &.sample {
    background: #e8edc8;
    border-color: rgba(163, 178, 82, 0.5);
  }

  &.on {
    border-color: #6e47b0;
    box-shadow: 0 0 0 2rpx rgba(110, 71, 176, 0.25);
  }
}

.ticket-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.ticket-title-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.ticket-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #2a2a2e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ticket-picked {
  flex-shrink: 0;
  font-size: 18rpx;
  font-weight: 600;
  color: #6e47b0;
  background: rgba(255, 255, 255, 0.85);
  border: 1rpx solid rgba(210, 194, 232, 0.9);
  border-radius: 999rpx;
  padding: 2rpx 12rpx;
  letter-spacing: 1rpx;
}

.ticket-sub {
  font-size: 22rpx;
  color: #5c5c64;
}

.perf {
  width: 0;
  height: 84rpx;
  border-left: 2rpx dashed rgba(110, 71, 176, 0.35);
  flex-shrink: 0;

  .ticket.sample & {
    border-left-color: rgba(107, 122, 42, 0.35);
  }
}

.ticket-val {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 40rpx;
  font-weight: 700;
  color: #6e47b0;
  white-space: nowrap;

  .ticket.sample & {
    color: #4d5817;
  }
}

.bound-note {
  margin: 4rpx 4rpx 16rpx;
}

.bound-note-text {
  font-size: 22rpx;
  color: #8a8a92;
}

.footnote {
  display: block;
  padding: 28rpx 24rpx 16rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #8a8a92;
  text-align: center;
}

.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  padding: 56rpx 40rpx;
  margin-bottom: 24rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 32rpx;
}

.state-text {
  font-size: 28rpx;
  color: #2a2a2e;
}

.state-sub {
  font-size: 24rpx;
  color: #8a8a92;
  text-align: center;
}

.state-link {
  font-size: 26rpx;
  font-weight: 600;
  color: #6e47b0;
}

/* 登录门槛 */
.login-card {
  margin: 120rpx 32rpx 0;
  padding: 64rpx 40rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20rpx;
}

.login-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 40rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.login-sub {
  font-size: 24rpx;
  color: #8a8a92;
  text-align: center;
  margin-bottom: 12rpx;
}

/* 底部操作栏：黑 pill CTA（全站唯一主按钮语言） */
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

  .login-card & {
    align-self: stretch;
  }
}

.primary-btn-text {
  color: #ffffff;
  font-size: 32rpx;
  font-weight: 600;
  letter-spacing: 2rpx;
}
</style>
