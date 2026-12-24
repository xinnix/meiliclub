<script setup lang="ts">
/**
 * 服务聚合页（tabBar「服务」）：顶部搜索 + 快捷入口（测肤/门店/订单/顾问/档案/动态/咨询）
 * + 左右分栏服务目录（一级分类竖排 / 二级分类 chips + 服务卡片）。
 * 未登录态个人入口统一先跳登录页（同 points/index.vue requireLogin 习惯）；在线咨询公开直达。
 */
import type { ServiceCatalogResult } from '@/api/service'
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { channelApi } from '@/api/channel'
import { serviceApi } from '@/api/service'
import AppNavBar from '@/components/AppNavBar.vue'
import {
  filterCardsByCategory,
  formatPriceFen,
  groupCardsByCategory,
  hasOriginalPrice,
} from '@/utils/service-catalog'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

/** 绑定门店名（有绑定 → 我的门店进 bound，未绑定 → claim） */
const bindingStoreName = ref('')

const catalog = ref<ServiceCatalogResult>({ categories: [], items: [] })
const loading = ref(false)
const loadError = ref('')
const keyword = ref('')
const activeLevel1Id = ref('')
const activeLevel2Id = ref('')

let searchTimer: ReturnType<typeof setTimeout> | null = null
let requestSeq = 0

const level1List = computed(() => catalog.value.categories)
const activeLevel1 = computed(
  () => level1List.value.find((c) => c.id === activeLevel1Id.value) ?? null,
)
const level2List = computed(() => activeLevel1.value?.children ?? [])
const searching = computed(() => !!keyword.value.trim())

/** 分组卡片：搜索态跨分类按二级分组；否则展示当前选中二级分类 */
const visibleGroups = computed(() => {
  if (searching.value) return groupCardsByCategory(catalog.value.items)
  if (!activeLevel2Id.value) return []
  const items = filterCardsByCategory(catalog.value.items, activeLevel2Id.value)
  if (!items.length) return []
  const name = level2List.value.find((c) => c.id === activeLevel2Id.value)?.name || '服务项目'
  return [{ categoryId: activeLevel2Id.value, categoryName: name, items }]
})

function ensureSelection() {
  const cats = catalog.value.categories
  if (!cats.length) {
    activeLevel1Id.value = ''
    activeLevel2Id.value = ''
    return
  }
  let level1 = cats.find((c) => c.id === activeLevel1Id.value)
  if (!level1) {
    level1 = cats[0]
    activeLevel1Id.value = level1.id
  }
  if (!level1.children.some((c) => c.id === activeLevel2Id.value)) {
    activeLevel2Id.value = level1.children[0]?.id || ''
  }
}

async function loadCatalog() {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const q = keyword.value.trim()
    const res = await serviceApi.getCatalog(q ? { q } : undefined)
    if (seq !== requestSeq) return
    catalog.value = res.data || { categories: [], items: [] }
    ensureSelection()
  } catch (error: any) {
    if (seq !== requestSeq) return
    loadError.value = error?.message || '服务目录加载失败，请稍后重试'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void loadCatalog()
  }, 300)
}

function clearSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  keyword.value = ''
  void loadCatalog()
}

function selectLevel1(id: string) {
  if (activeLevel1Id.value === id) return
  activeLevel1Id.value = id
  const level1 = level1List.value.find((c) => c.id === id)
  activeLevel2Id.value = level1?.children[0]?.id || ''
}

function selectLevel2(id: string) {
  activeLevel2Id.value = id
}

function goDetail(card: { id: string }) {
  uni.navigateTo({ url: `/pages/service/detail?id=${encodeURIComponent(card.id)}` })
}

onShow(() => {
  void loadCatalog()
  if (!uni.getStorageSync('token')) {
    bindingStoreName.value = ''
    return
  }
  channelApi
    .getBinding()
    .then((res) => {
      bindingStoreName.value = res.data?.binding?.store?.name || ''
    })
    .catch(() => {
      bindingStoreName.value = ''
    })
})

function requireLogin(): boolean {
  if (uni.getStorageSync('token')) return true
  uni.navigateTo({ url: '/pages/login' })
  return false
}

function goSkin() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/skin/index' })
}

function goMyStore() {
  if (!requireLogin()) return
  uni.navigateTo({ url: bindingStoreName.value ? '/pages/store/bound' : '/pages/store/claim' })
}

function goStaff() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/staff/index' })
}

function goOrders() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/order/list' })
}

function goServiceProfile() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/service-profile/index' })
}

function goServiceFeed() {
  if (!requireLogin()) return
  uni.navigateTo({ url: '/pages/service-feed/index' })
}

/** 在线咨询：公开入口（登录门槛由客服入口自身处理） */
function goConsult() {
  uni.navigateTo({ url: '/pages/service/index' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">服务中心</text>

    <!-- 搜索框：按服务名/描述搜索 -->
    <view class="search">
      <view class="search-icon" />
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜索服务名称或功效"
        placeholder-class="search-placeholder"
        confirm-type="search"
        @input="onSearchInput"
        @confirm="loadCatalog"
      />
      <text v-if="keyword" class="search-clear" @tap="clearSearch">×</text>
    </view>

    <!-- 快捷入口：原 6 入口 + 在线咨询，保持不断链 -->
    <scroll-view class="quick-row" scroll-x :show-scrollbar="false">
      <view class="quick-inner">
        <view class="quick-item" @tap="goSkin">
          <view class="quick-icon"><text class="quick-glyph">✦</text></view>
          <text class="quick-label">AI 测肤</text>
        </view>
        <view class="quick-item" @tap="goMyStore">
          <view class="quick-icon"><text class="quick-glyph">⌂</text></view>
          <text class="quick-label">我的门店</text>
        </view>
        <view class="quick-item" @tap="goOrders">
          <view class="quick-icon"><text class="quick-glyph">▤</text></view>
          <text class="quick-label">我的订单</text>
        </view>
        <view class="quick-item" @tap="goStaff">
          <view class="quick-icon"><text class="quick-glyph">☺</text></view>
          <text class="quick-label">专属顾问</text>
        </view>
        <view class="quick-item" @tap="goServiceProfile">
          <view class="quick-icon"><text class="quick-glyph">❐</text></view>
          <text class="quick-label">服务档案</text>
        </view>
        <view class="quick-item" @tap="goServiceFeed">
          <view class="quick-icon"><text class="quick-glyph">◔</text></view>
          <text class="quick-label">服务动态</text>
        </view>
        <view class="quick-item" @tap="goConsult">
          <view class="quick-icon primary"><text class="quick-glyph">✉</text></view>
          <text class="quick-label">在线咨询</text>
        </view>
      </view>
    </scroll-view>

    <!-- 服务目录：左右分栏 -->
    <view class="catalog">
      <view v-if="loading && level1List.length === 0" class="state-box">
        <text class="state-text">正在加载服务目录…</text>
      </view>

      <view v-else-if="loadError && level1List.length === 0" class="state-box">
        <text class="state-text">{{ loadError }}</text>
        <text class="state-link" @tap="loadCatalog">重试</text>
      </view>

      <view v-else-if="!loading && level1List.length === 0" class="state-box">
        <text class="state-text">服务目录整理中，敬请期待</text>
        <text class="state-sub">更多到店护理项目即将上线</text>
      </view>

      <template v-else>
        <!-- 左侧一级分类 -->
        <view class="rail">
          <view
            v-for="level1 in level1List"
            :key="level1.id"
            class="rail-item"
            :class="{ on: level1.id === activeLevel1Id && !searching }"
            @tap="selectLevel1(level1.id)"
          >
            <text class="rail-text">{{ level1.name }}</text>
          </view>
        </view>

        <!-- 右侧：二级 chips + 服务卡片 -->
        <view class="panel">
          <template v-if="searching">
            <view v-if="visibleGroups.length === 0 && !loading" class="state-box inner">
              <text class="state-text">没有找到「{{ keyword.trim() }}」相关服务</text>
              <text class="state-link" @tap="clearSearch">清空搜索</text>
            </view>
          </template>

          <template v-else>
            <scroll-view v-if="level2List.length" class="chips" scroll-x :show-scrollbar="false">
              <view class="chips-inner">
                <view
                  v-for="level2 in level2List"
                  :key="level2.id"
                  class="chip"
                  :class="{ on: level2.id === activeLevel2Id }"
                  @tap="selectLevel2(level2.id)"
                >
                  <text class="chip-text">{{ level2.name }}({{ level2.serviceCount }})</text>
                </view>
              </view>
            </scroll-view>
            <view v-else class="state-box inner">
              <text class="state-text">该分类暂未配置二级服务</text>
            </view>
          </template>

          <scroll-view v-if="visibleGroups.length" class="groups" scroll-y :show-scrollbar="false">
            <view v-for="group in visibleGroups" :key="group.categoryId || group.categoryName">
              <view class="group-head">
                <text class="group-title">{{ group.categoryName }}</text>
                <text class="group-count">{{ group.items.length }} 项</text>
              </view>

              <view
                v-for="card in group.items"
                :key="card.id"
                class="service-card"
                @tap="goDetail(card)"
              >
                <image
                  v-if="card.coverImage"
                  class="card-cover"
                  :src="card.coverImage"
                  mode="aspectFill"
                />
                <view v-else class="card-cover placeholder">
                  <text class="placeholder-text">美丽俱乐部</text>
                </view>
                <view class="card-main">
                  <text class="card-title">{{ card.name }}</text>
                  <view class="card-price-row">
                    <text class="card-price">{{ formatPriceFen(card.priceFen) }}</text>
                    <text
                      v-if="hasOriginalPrice(card.priceFen, card.originalPriceFen)"
                      class="card-origin"
                      >{{ formatPriceFen(card.originalPriceFen ?? 0) }}</text
                    >
                  </view>
                  <text v-if="card.durationMin" class="card-meta"
                    >约 {{ card.durationMin }} 分钟</text
                  >
                </view>
              </view>
            </view>
          </scroll-view>

          <view v-else-if="!searching && activeLevel2Id && !loading" class="state-box inner">
            <text class="state-text">该分类暂无服务</text>
            <text class="state-sub">可切换其他分类看看</text>
          </view>
        </view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  /* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
  padding-bottom: calc(env(safe-area-inset-bottom) + 240rpx);
}

/* 搜索框：白底 + 发丝线，88rpx 热区 */
.search {
  display: flex;
  align-items: center;
  gap: 16rpx;
  height: 80rpx;
  padding: 0 24rpx;
  margin: 20rpx 32rpx 0;
  background: #ffffff;
  border: 1rpx solid #e6e6ec;
  border-radius: 999rpx;
}

.search-icon {
  width: 24rpx;
  height: 24rpx;
  border: 3rpx solid #8a8a92;
  border-radius: 50%;
  position: relative;
  flex-shrink: 0;

  &::after {
    content: '';
    position: absolute;
    right: -9rpx;
    bottom: -5rpx;
    width: 11rpx;
    height: 3rpx;
    background: #8a8a92;
    transform: rotate(45deg);
  }
}

.search-input {
  flex: 1;
  min-width: 0;
  font-size: 26rpx;
  color: #2a2a2e;
}

.search-placeholder {
  color: #8a8a92;
}

.search-clear {
  font-size: 34rpx;
  line-height: 1;
  color: #8a8a92;
  padding: 8rpx;

  &:active {
    opacity: 0.6;
  }
}

/* 快捷入口：横向图标行 */
.quick-row {
  margin-top: 24rpx;
  width: 100%;
  white-space: nowrap;
}

.quick-inner {
  display: inline-flex;
  gap: 12rpx;
  padding: 0 32rpx;
}

.quick-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10rpx;
  width: 116rpx;
  padding: 16rpx 4rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.7;
  }
}

.quick-icon {
  width: 76rpx;
  height: 76rpx;
  border-radius: 28rpx;
  background: #efe8f7;
  border: 1rpx solid #d9c9ee;
  display: flex;
  align-items: center;
  justify-content: center;

  &.primary {
    background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
    border-color: transparent;
  }
}

.quick-glyph {
  font-size: 34rpx;
  color: #6e47b0;
  line-height: 1;

  .quick-icon.primary & {
    color: #ffffff;
  }
}

.quick-label {
  font-size: 22rpx;
  color: #3c3c44;
  white-space: nowrap;
}

/* 服务目录：左右分栏 */
.catalog {
  display: flex;
  margin: 20rpx 24rpx 0;
  background: #ffffff;
  border-radius: 32rpx;
  overflow: hidden;
  border: 1rpx solid #ece7f4;
  box-shadow: 0 12rpx 32rpx rgba(79, 61, 120, 0.06);
  min-height: 760rpx;
}

.rail {
  width: 176rpx;
  flex-shrink: 0;
  background: #f8f5fc;
  display: flex;
  flex-direction: column;
  padding: 12rpx 0;
}

.rail-item {
  position: relative;
  padding: 30rpx 12rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s ease;

  &.on {
    background: #ffffff;

    &::before {
      content: '';
      position: absolute;
      left: 0;
      top: 22rpx;
      bottom: 22rpx;
      width: 8rpx;
      border-radius: 0 8rpx 8rpx 0;
      background: #6e47b0;
    }

    .rail-text {
      color: #6e47b0;
      font-weight: 700;
    }
  }
}

.rail-text {
  font-size: 26rpx;
  color: #5c5c64;
  text-align: center;
  line-height: 1.35;
}

.panel {
  flex: 1;
  min-width: 0;
  padding: 20rpx 20rpx 12rpx;
  display: flex;
  flex-direction: column;
}

.chips {
  width: 100%;
  white-space: nowrap;
  margin-bottom: 16rpx;
}

.chips-inner {
  display: inline-flex;
  gap: 14rpx;
}

.chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: #f3eff9;
  border: 1rpx solid transparent;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.8;
  }

  &.on {
    background: #6e47b0;
    border-color: #6e47b0;

    .chip-text {
      color: #ffffff;
      font-weight: 600;
    }
  }
}

.chip-text {
  font-size: 24rpx;
  color: #5c5c64;
  white-space: nowrap;
}

.groups {
  flex: 1;
  min-height: 0;
  max-height: 920rpx;
}

.group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 12rpx 4rpx 14rpx;
}

.group-title {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.group-count {
  font-size: 22rpx;
  color: #8a8a92;
}

.service-card {
  display: flex;
  gap: 18rpx;
  padding: 16rpx;
  margin-bottom: 16rpx;
  background: #fbf9fe;
  border: 1rpx solid #efe9f7;
  border-radius: 24rpx;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.card-cover {
  width: 156rpx;
  height: 156rpx;
  border-radius: 20rpx;
  flex-shrink: 0;
  background: #f0ebf7;

  &.placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(135deg, #efe8f7 0%, #f7f3fc 100%);
  }
}

.placeholder-text {
  font-size: 20rpx;
  color: #a692c4;
  text-align: center;
  padding: 0 12rpx;
}

.card-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  justify-content: center;
}

.card-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
  line-height: 1.35;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.card-price-row {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
}

.card-price {
  font-size: 32rpx;
  font-weight: 700;
  color: #e03a3a;
}

.card-origin {
  font-size: 22rpx;
  color: #9a9aa2;
  text-decoration: line-through;
}

.card-meta {
  font-size: 22rpx;
  color: #8a8a92;
}

.state-box {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14rpx;
  padding: 72rpx 32rpx;
  width: 100%;

  &.inner {
    padding: 56rpx 20rpx;
  }
}

.state-text {
  font-size: 26rpx;
  color: #5c5c64;
  text-align: center;
}

.state-sub {
  font-size: 22rpx;
  color: #8a8a92;
  text-align: center;
}

.state-link {
  font-size: 26rpx;
  font-weight: 600;
  color: #6e47b0;
}
</style>
