<script setup lang="ts">
/**
 * 服务详情页（P1）：路由 ?id=<SkinServiceItem.id>。
 * 顶部轮播 → 价格/标题 → 绑定门店或最近适用门店 → 适用门店区块 → 服务详情 → 底部操作栏。
 * 主按钮走现有免费领券到店流程（pages/store/claim?itemId=）；P3 付费购买再替换。
 */
import type { ChannelBinding } from '@/api/channel'
import type { ServiceDetail } from '@/api/service'
import { onLoad, onShareAppMessage } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { channelApi } from '@/api/channel'
import { serviceApi } from '@/api/service'
import AppNavBar from '@/components/AppNavBar.vue'
import { formatDistanceLine, formatPriceFen, hasOriginalPrice } from '@/utils/service-catalog'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

interface StoreCardView {
  id: string
  name: string
  city: string | null
  address: string | null
  phone: string | null
  image: string | null
  distanceMeters: number | null
}

const id = ref('')
const detail = ref<ServiceDetail | null>(null)
const loading = ref(true)
const loadError = ref('')
const boundStore = ref<ChannelBinding['store'] | null>(null)
const currentSwiper = ref(0)
const showAllStores = ref(false)

let coords: { lat: number; lng: number } | null = null
let requestSeq = 0

// 小程序端用 gcj02 对齐门店坐标；H5 无地图 SDK 无法做坐标系转换（gcj02 会 fail），降级 wgs84
let locationType: 'gcj02' | 'wgs84' = 'gcj02'
// #ifdef H5
locationType = 'wgs84'
// #endif

const gallery = computed(() => {
  const d = detail.value
  if (!d) return []
  const list = (d.images || []).filter(Boolean)
  if (list.length) return list
  return d.coverImage ? [d.coverImage] : []
})

/** 绑定门店：补全 city/image/distance（匹配详情适用门店里的同店） */
const boundStoreView = computed<StoreCardView | null>(() => {
  const b = boundStore.value
  if (!b) return null
  const matched = detail.value?.stores.find((s) => s.id === b.id)
  return {
    id: b.id,
    name: b.name,
    city: matched?.city ?? null,
    address: b.address,
    phone: b.phone,
    image: matched?.image ?? null,
    distanceMeters: matched?.distanceMeters ?? null,
  }
})

const primaryStore = computed<StoreCardView | null>(
  () => boundStoreView.value ?? detail.value?.stores?.[0] ?? null,
)
const primaryDistanceText = computed(() => formatDistanceLine(primaryStore.value?.distanceMeters))
const visibleStores = computed<StoreCardView[]>(() => {
  const stores = detail.value?.stores ?? []
  return showAllStores.value ? stores : stores.slice(0, 1)
})
const hasMoreStores = computed(() => (detail.value?.stores.length ?? 0) > 1)

async function loadDetail() {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const res = await serviceApi.getDetail(
      id.value,
      coords ? { lat: coords.lat, lng: coords.lng } : undefined,
    )
    if (seq !== requestSeq) return
    detail.value = res.data
  } catch (error: any) {
    if (seq !== requestSeq) return
    loadError.value = error?.message || '服务详情加载失败，请稍后重试'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

async function loadBinding() {
  if (!uni.getStorageSync('token')) return
  try {
    const res = await channelApi.getBinding()
    boundStore.value = res.data?.binding?.store ?? null
  } catch {
    // 静默：未绑定或未登录时回落到适用门店
  }
}

function locate() {
  uni.getLocation({
    type: locationType,
    success: (res) => {
      coords = { lat: res.latitude, lng: res.longitude }
      void loadDetail()
    },
    fail: () => {
      // 拒绝授权/无定位：不传坐标，服务端保持配置顺序、distanceMeters 为 null
    },
  })
}

function onSwiperChange(e: any) {
  currentSwiper.value = Number(e?.detail?.current ?? 0)
}

function onStoreTap(store: StoreCardView) {
  if (!store.phone) {
    uni.showToast({ title: '门店暂未预留电话', icon: 'none' })
    return
  }
  uni.makePhoneCall({ phoneNumber: store.phone })
}

function goConsult() {
  uni.navigateTo({ url: '/pages/service/index' })
}

/** P3 之前接现有免费领券到店流程（领券页按 itemId 限制适用门店） */
function goClaim() {
  if (!id.value) return
  uni.navigateTo({ url: `/pages/store/claim?itemId=${encodeURIComponent(id.value)}` })
}

onLoad((options) => {
  id.value = String((options as Record<string, string> | undefined)?.id || '')
  if (!id.value) {
    loading.value = false
    loadError.value = '缺少服务项目参数'
    return
  }
  void loadBinding()
  void loadDetail()
  locate()
})

onShareAppMessage(() => ({
  title: detail.value ? `${detail.value.name} - 美丽俱乐部` : '美丽俱乐部服务',
  path: `/pages/service/detail?id=${encodeURIComponent(id.value)}`,
  imageUrl: detail.value?.coverImage || detail.value?.images?.[0] || '',
}))
</script>

<template>
  <view class="page-root">
    <AppNavBar />

    <view v-if="loading && !detail" class="state-box">
      <text class="state-text">正在加载服务详情…</text>
    </view>

    <view v-else-if="loadError && !detail" class="state-box">
      <text class="state-text">{{ loadError }}</text>
      <text class="state-link" @tap="loadDetail">重试</text>
    </view>

    <template v-else-if="detail">
      <!-- 顶部大图轮播 -->
      <view class="gallery-wrap">
        <swiper v-if="gallery.length" class="gallery" circular @change="onSwiperChange">
          <swiper-item v-for="(img, index) in gallery" :key="index">
            <image class="gallery-img" :src="img" mode="aspectFill" />
          </swiper-item>
        </swiper>
        <view v-else class="gallery placeholder">
          <text class="gallery-placeholder-text">美丽俱乐部 · 到店护理</text>
        </view>
        <view v-if="gallery.length > 1" class="gallery-badge">
          <text class="gallery-badge-text">{{ currentSwiper + 1 }}/{{ gallery.length }}</text>
        </view>
      </view>

      <view class="content">
        <!-- 价格 + 标题 -->
        <view class="intro-card">
          <view class="price-row">
            <text class="price-now">{{ formatPriceFen(detail.priceFen) }}</text>
            <text
              v-if="hasOriginalPrice(detail.priceFen, detail.originalPriceFen)"
              class="price-origin"
              >{{ formatPriceFen(detail.originalPriceFen ?? 0) }}</text
            >
          </view>
          <text class="service-title">{{ detail.name }}</text>
          <view class="meta-row">
            <text v-if="detail.durationMin" class="meta-pill"
              >约 {{ detail.durationMin }} 分钟</text
            >
            <text v-if="detail.categoryName" class="meta-pill">{{ detail.categoryName }}</text>
          </view>
          <view v-if="detail.concerns.length" class="concern-row">
            <text v-for="concern in detail.concerns" :key="concern" class="concern-tag">{{
              concern
            }}</text>
          </view>
        </view>

        <!-- 门店卡：绑定门店优先，否则最近适用门店 -->
        <view class="section-card">
          <view class="section-head">
            <text class="section-title">{{ boundStoreView ? '我的门店' : '最近适用门店' }}</text>
          </view>
          <view v-if="primaryStore" class="store-card">
            <image
              v-if="primaryStore.image"
              class="store-thumb"
              :src="primaryStore.image"
              mode="aspectFill"
            />
            <view v-else class="store-thumb placeholder">
              <text class="store-thumb-text">门店</text>
            </view>
            <view class="store-main">
              <text class="store-name">{{ primaryStore.name }}</text>
              <text class="store-addr">{{
                [primaryStore.city, primaryStore.address].filter(Boolean).join(' · ') ||
                '地址待完善'
              }}</text>
              <text v-if="primaryDistanceText" class="store-distance">{{
                primaryDistanceText
              }}</text>
            </view>
            <view v-if="primaryStore.phone" class="call-btn" @tap="onStoreTap(primaryStore)">
              <text class="call-btn-text">拨号</text>
            </view>
          </view>
          <view v-else class="empty-line">
            <text class="empty-text">暂未配置适用门店，可咨询在线客服了解可到店门店</text>
          </view>
        </view>

        <!-- 适用门店区块 -->
        <view class="section-card">
          <view class="section-head">
            <text class="section-title">适用门店</text>
            <text v-if="hasMoreStores" class="section-more" @tap="showAllStores = !showAllStores">
              {{ showAllStores ? '收起' : '查看更多 >' }}
            </text>
          </view>

          <view v-if="detail.stores.length === 0" class="empty-line">
            <text class="empty-text">暂未配置适用门店</text>
          </view>

          <view v-else class="store-list">
            <view
              v-for="store in visibleStores"
              :key="store.id"
              class="store-row"
              @tap="onStoreTap(store)"
            >
              <image
                v-if="store.image"
                class="store-row-thumb"
                :src="store.image"
                mode="aspectFill"
              />
              <view v-else class="store-row-thumb placeholder">
                <text class="store-thumb-text">门店</text>
              </view>
              <view class="store-main">
                <text class="store-name">{{ store.name }}</text>
                <text class="store-addr">{{
                  [store.city, store.address].filter(Boolean).join(' · ') || '地址待完善'
                }}</text>
                <text v-if="formatDistanceLine(store.distanceMeters)" class="store-distance">{{
                  formatDistanceLine(store.distanceMeters)
                }}</text>
              </view>
              <text v-if="store.phone" class="call-link">拨号</text>
            </view>
          </view>
        </view>

        <!-- 服务详情/描述 -->
        <view class="section-card">
          <view class="section-head">
            <text class="section-title">服务详情</text>
          </view>
          <text class="desc-text">{{ detail.description || '暂无服务介绍' }}</text>
          <view v-if="detail.durationMin" class="info-line">
            <text class="info-label">服务时长</text>
            <text class="info-value">{{ detail.durationMin }} 分钟</text>
          </view>
          <view v-if="detail.categoryName" class="info-line">
            <text class="info-label">服务分类</text>
            <text class="info-value">{{ detail.categoryName }}</text>
          </view>
        </view>
      </view>

      <!-- 底部操作栏 -->
      <view class="action-bar">
        <view class="bar-icon-btn" @tap="goConsult">
          <text class="bar-icon">✉</text>
          <text class="bar-icon-text">客服</text>
        </view>
        <!-- #ifdef MP-WEIXIN -->
        <button class="bar-share-btn" open-type="share">
          <text class="bar-icon">↗</text>
          <text class="bar-icon-text">分享</text>
        </button>
        <!-- #endif -->
        <!-- #ifndef MP-WEIXIN -->
        <view class="bar-icon-btn">
          <text class="bar-icon">↗</text>
          <text class="bar-icon-text">分享</text>
        </view>
        <!-- #endif -->
        <view class="primary-btn" @tap="goClaim">
          <text class="primary-btn-text">立即领券</text>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: $mc-bg;
  padding-bottom: calc(env(safe-area-inset-bottom) + 200rpx);
  box-sizing: border-box;
}

.gallery-wrap {
  position: relative;
  margin: 16rpx 24rpx 0;
  border-radius: 32rpx;
  overflow: hidden;
  background: $mc-lilac;
}

.gallery {
  width: 100%;
  height: 460rpx;
}

.gallery-img {
  width: 100%;
  height: 100%;
}

.gallery.placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, $mc-lilac 0%, $mc-lilac-tint 100%);
}

.gallery-placeholder-text {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  color: $mc-purple-light;
}

.gallery-badge {
  position: absolute;
  right: 20rpx;
  bottom: 20rpx;
  padding: 4rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(28, 28, 34, 0.55);
}

.gallery-badge-text {
  font-size: 22rpx;
  color: $mc-paper;
}

.content {
  padding: 20rpx 24rpx 0;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.intro-card,
.section-card {
  background: $mc-paper;
  border: 1rpx solid $mc-rule;
  border-radius: 32rpx;
  padding: 28rpx;
}

.price-row {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
}

.price-now {
  font-size: 46rpx;
  font-weight: 700;
  color: $mc-purple;
}

.price-origin {
  font-size: 26rpx;
  color: $mc-mute-light;
  text-decoration: line-through;
}

.service-title {
  display: block;
  margin-top: 12rpx;
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 38rpx;
  font-weight: 700;
  color: $mc-ink;
  line-height: 1.35;
}

.meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 16rpx;
}

.meta-pill {
  padding: 6rpx 20rpx;
  border-radius: 999rpx;
  background: $mc-lilac;
  font-size: 22rpx;
  color: $mc-purple-deep;
}

.concern-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 14rpx;
}

.concern-tag {
  padding: 5rpx 18rpx;
  border-radius: 999rpx;
  background: $mc-lilac;
  font-size: 22rpx;
  color: $mc-purple-deep;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20rpx;
}

.section-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 30rpx;
  font-weight: 700;
  color: $mc-ink;
}

.section-more {
  font-size: 24rpx;
  color: $mc-purple;
  font-weight: 600;
}

.store-card {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.store-row {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 18rpx 0;

  & + .store-row {
    border-top: 1rpx solid $mc-rule;
  }
}

.store-thumb {
  width: 128rpx;
  height: 128rpx;
  border-radius: 20rpx;
  flex-shrink: 0;
  background: $mc-lilac;

  &.placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(135deg, $mc-lilac 0%, $mc-lilac-tint 100%);
  }
}

.store-row-thumb {
  width: 104rpx;
  height: 104rpx;
  border-radius: 16rpx;
  flex-shrink: 0;
  background: $mc-lilac;

  &.placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(135deg, $mc-lilac 0%, $mc-lilac-tint 100%);
  }
}

.store-thumb-text {
  font-size: 24rpx;
  color: $mc-purple-light;
}

.store-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.store-name {
  font-size: 28rpx;
  font-weight: 600;
  color: $mc-ink;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.store-addr {
  font-size: 24rpx;
  color: $mc-ink-2;
  line-height: 1.5;
}

.store-distance {
  font-size: 24rpx;
  color: $mc-purple;
}

.call-btn {
  flex-shrink: 0;
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  border: 1rpx solid $mc-lilac-line;
  background: $mc-lilac-tint;
}

.call-btn-text {
  font-size: 24rpx;
  font-weight: 600;
  color: $mc-purple;
}

.call-link {
  flex-shrink: 0;
  font-size: 24rpx;
  font-weight: 600;
  color: $mc-purple;
}

.empty-line {
  padding: 12rpx 0;
}

.empty-text {
  font-size: 24rpx;
  color: $mc-mute;
  line-height: 1.5;
}

.desc-text {
  display: block;
  font-size: 26rpx;
  color: $mc-ink-2;
  line-height: 1.7;
  white-space: pre-wrap;
}

.info-line {
  display: flex;
  justify-content: space-between;
  padding: 18rpx 0 0;
  margin-top: 18rpx;
  border-top: 1rpx solid $mc-rule;
}

.info-label {
  font-size: 24rpx;
  color: $mc-mute;
}

.info-value {
  font-size: 24rpx;
  color: $mc-ink;
  font-weight: 500;
}

.state-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
  padding: 180rpx 48rpx;
}

.state-text {
  font-size: 28rpx;
  color: $mc-ink-2;
  text-align: center;
}

.state-link {
  font-size: 26rpx;
  font-weight: 600;
  color: $mc-purple;
}

/* 底部操作栏 */
.action-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 24rpx;
  padding-bottom: calc(18rpx + env(safe-area-inset-bottom));
  background: rgba(246, 245, 248, 0.96);
  backdrop-filter: blur(10px);
  border-top: 1rpx solid $mc-rule;
  z-index: 10;
}

.bar-icon-btn,
.bar-share-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
  width: 112rpx;
  height: 92rpx;
  padding: 0;
  margin: 0;
  background: $mc-paper;
  border: 1rpx solid $mc-rule;
  border-radius: 24rpx;
  line-height: 1.2;

  &::after {
    border: none;
  }
}

.bar-icon {
  font-size: 30rpx;
  color: $mc-purple;
  line-height: 1;
}

.bar-icon-text {
  font-size: 24rpx;
  color: $mc-ink-2;
}

.primary-btn {
  flex: 1;
  height: 92rpx;
  border-radius: 999rpx;
  background: $mc-cta;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.primary-btn-text {
  color: $mc-paper;
  font-size: 32rpx;
  font-weight: 600;
  letter-spacing: 2rpx;
}
</style>
