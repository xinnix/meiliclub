<script setup lang="ts">
/**
 * 服务聚合页（tabBar「服务」）：顶部搜索 + 左右分栏服务目录
 * （左侧一级分类 rail / 右侧二级分类 chips + 服务卡片），两栏各自滚动。
 */
import type { ServiceCatalogResult } from '@/api/service'
import { onShow } from '@dcloudio/uni-app'
import { computed, nextTick, ref } from 'vue'
import { serviceApi } from '@/api/service'
import AppNavBar from '@/components/AppNavBar.vue'
import {
  formatPriceFen,
  hasOriginalPrice,
  resolveCatalogSelection,
  resolveVisibleGroups,
} from '@/utils/service-catalog'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const catalog = ref<ServiceCatalogResult>({ categories: [], items: [] })
const loading = ref(false)
const loadError = ref('')
const keyword = ref('')
const activeLevel1Id = ref('')
const activeLevel2Id = ref('')
/** 右栏下拉刷新中（scroll-view refresher 的受控状态） */
const refreshing = ref(false)
/** 右栏 scroll-view 的受控滚动位置：切分类 / 搜索时归零 */
const paneScrollTop = ref(0)
let paneScrollTopNow = 0

let searchTimer: ReturnType<typeof setTimeout> | null = null
let requestSeq = 0

const level1List = computed(() => catalog.value.categories)
const activeLevel1 = computed(
  () => level1List.value.find((c) => c.id === activeLevel1Id.value) ?? null,
)
const level2List = computed(() => activeLevel1.value?.children ?? [])
const searching = computed(() => !!keyword.value.trim())

/** 分组卡片：搜索态跨分类按二级分组；否则展示当前选中二级分类 */
const visibleGroups = computed(() =>
  resolveVisibleGroups(
    level1List.value,
    catalog.value.items,
    searching.value,
    activeLevel2Id.value,
  ),
)

function ensureSelection() {
  const next = resolveCatalogSelection(
    catalog.value.categories,
    activeLevel1Id.value,
    activeLevel2Id.value,
  )
  activeLevel1Id.value = next.level1Id
  activeLevel2Id.value = next.level2Id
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

/** 右栏下拉刷新（页面本身不滚动，由右栏 scroll-view 的 refresher 接管） */
async function onRefresh() {
  refreshing.value = true
  try {
    await loadCatalog()
  } finally {
    refreshing.value = false
  }
}

function onPaneScroll(e: any) {
  paneScrollTopNow = e.detail.scrollTop
}

/** 右栏回到顶部（两个 tick 写入不同值，确保 scroll-top 属性变化能驱动滚动） */
async function resetPaneScroll() {
  if (paneScrollTopNow <= 0) return
  paneScrollTop.value = paneScrollTopNow
  await nextTick()
  paneScrollTop.value = 0
  paneScrollTopNow = 0
}

function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void resetPaneScroll()
    void loadCatalog()
  }, 300)
}

function clearSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  keyword.value = ''
  void resetPaneScroll()
  void loadCatalog()
}

function selectLevel1(id: string) {
  if (activeLevel1Id.value === id) return
  activeLevel1Id.value = id
  const level1 = level1List.value.find((c) => c.id === id)
  activeLevel2Id.value = level1?.children[0]?.id || ''
  void resetPaneScroll()
}

function selectLevel2(id: string) {
  if (activeLevel2Id.value === id) return
  activeLevel2Id.value = id
  void resetPaneScroll()
}

function goDetail(card: { id: string }) {
  uni.navigateTo({ url: `/pages/service/detail?id=${encodeURIComponent(card.id)}` })
}

onShow(() => {
  void loadCatalog()
})
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">服务中心</text>

    <!-- 搜索框：按服务名/功效搜索 -->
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

    <!-- 服务目录：左一级分类、右二级分类 + 服务卡片，两栏各自滚动 -->
    <view class="catalog-body">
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
        <scroll-view class="rail" scroll-y :show-scrollbar="false">
          <view class="rail-list">
            <view
              v-for="level1 in level1List"
              :key="level1.id"
              class="rail-item"
              :class="{ 'rail-item--active': level1.id === activeLevel1Id && !searching }"
              @tap="selectLevel1(level1.id)"
            >
              <text class="rail-name">{{ level1.name }}</text>
            </view>
          </view>
        </scroll-view>

        <!-- 右侧：二级 chips（吸顶）+ 服务卡片 -->
        <scroll-view
          class="panel"
          scroll-y
          :show-scrollbar="false"
          :scroll-top="paneScrollTop"
          :refresher-enabled="true"
          :refresher-triggered="refreshing"
          refresher-background="#F6F5F8"
          @refresherrefresh="onRefresh"
          @scroll="onPaneScroll"
        >
          <view class="panel-inner">
            <view v-if="!searching && level2List.length" class="chips-bar">
              <scroll-view class="chips" scroll-x :show-scrollbar="false">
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
            </view>

            <!-- 搜索态无结果 -->
            <view
              v-if="searching && visibleGroups.length === 0 && !loading"
              class="state-box inner"
            >
              <text class="state-text">没有找到「{{ keyword.trim() }}」相关服务</text>
              <text class="state-link" @tap="clearSearch">清空搜索</text>
            </view>

            <!-- 未配置二级分类 -->
            <view v-else-if="!searching && !level2List.length" class="state-box inner">
              <text class="state-text">该分类暂未配置二级服务</text>
            </view>

            <!-- 服务分组卡片 -->
            <template v-else-if="visibleGroups.length">
              <view
                v-for="group in visibleGroups"
                :key="group.categoryId || group.categoryName"
                class="group"
              >
                <view class="group-head">
                  <text class="group-title">{{ group.categoryName }}</text>
                  <text class="group-count">{{ group.items.length }} 项</text>
                </view>

                <view class="group-list">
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
                      <text v-if="card.durationMin" class="card-desc"
                        >约 {{ card.durationMin }} 分钟</text
                      >
                      <view class="card-foot">
                        <text class="card-price">{{ formatPriceFen(card.priceFen) }}</text>
                        <text
                          v-if="hasOriginalPrice(card.priceFen, card.originalPriceFen)"
                          class="card-origin"
                          >{{ formatPriceFen(card.originalPriceFen ?? 0) }}</text
                        >
                      </view>
                    </view>
                  </view>
                </view>
              </view>
            </template>

            <view v-else-if="!searching && activeLevel2Id && !loading" class="state-box inner">
              <text class="state-text">该分类暂无服务</text>
              <text class="state-sub">可切换其他分类看看</text>
            </view>

            <view v-else-if="loading" class="state-box inner">
              <text class="state-text">正在加载服务目录…</text>
            </view>
          </view>
        </scroll-view>
      </template>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  display: flex;
  flex-direction: column;
  /* H5 端减去底部 tabBar；小程序端 --window-bottom 为 0 */
  height: calc(100vh - var(--window-bottom, 0px));
  overflow: hidden;
  background-color: #f6f5f8;
}

/* 搜索框：白底 + 发丝线，88rpx 热区 */
.search {
  display: flex;
  align-items: center;
  gap: 16rpx;
  flex-shrink: 0;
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

/* 左右分栏：左分类、右服务，各自滚动 */
.catalog-body {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 0 32rpx 0 24rpx;
  margin-top: 16rpx;
}

.rail {
  width: 168rpx;
  height: 100%;
  flex-shrink: 0;
}

.rail-list {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 8rpx 8rpx 40rpx 0;
}

.rail-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 96rpx;
  padding: 16rpx 10rpx;
  border-radius: 16rpx;
  box-sizing: border-box;

  &:active {
    opacity: 0.7;
  }
}

.rail-name {
  font-size: 25rpx;
  line-height: 1.35;
  color: #5c5c64;
  text-align: center;
  word-break: break-all;
}

.rail-item--active {
  background: #ffffff;
  box-shadow: 0 4rpx 16rpx rgba(42, 42, 46, 0.05);

  .rail-name {
    color: #6e47b0;
    font-weight: 700;
  }

  /* 选中：左侧品牌紫指示条 */
  &::before {
    content: '';
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    width: 6rpx;
    height: 36rpx;
    border-radius: 999rpx;
    background: #6e47b0;
  }
}

.panel {
  flex: 1;
  min-width: 0;
  height: 100%;
}

.panel-inner {
  /* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
  padding: 8rpx 0 calc(env(safe-area-inset-bottom) + 240rpx) 16rpx;
}

/* 二级分类 chips：右栏顶部吸顶 */
.chips-bar {
  position: sticky;
  top: 0;
  z-index: 2;
  background: #f6f5f8;
  padding-bottom: 14rpx;
}

.chips {
  width: 100%;
  white-space: nowrap;
}

.chips-inner {
  display: inline-flex;
  gap: 12rpx;
  padding: 4rpx 4rpx 2rpx 0;
}

.chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid rgba(42, 42, 46, 0.08);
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

.group {
  margin-bottom: 24rpx;

  &:last-child {
    margin-bottom: 0;
  }
}

.group-head {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  padding: 8rpx 4rpx 16rpx;
}

.group-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.group-count {
  font-size: 24rpx;
  color: #5c5c64;
}

.group-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.service-card {
  display: flex;
  gap: 18rpx;
  padding: 18rpx;
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(42, 42, 46, 0.08);
  border-radius: 20rpx;

  &:active {
    opacity: 0.85;
  }
}

.card-cover {
  width: 160rpx;
  height: 160rpx;
  flex-shrink: 0;
  border-radius: 14rpx;
  background: $mc-surface-soft;

  &.placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(135deg, $mc-lilac 0%, $mc-lilac-tint 100%);
  }
}

.placeholder-text {
  font-size: 24rpx;
  color: $mc-purple-light;
  text-align: center;
  padding: 0 12rpx;
}

.card-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 2rpx 0;
}

.card-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  font-size: 28rpx;
  font-weight: 700;
  line-height: 1.35;
  color: #2a2a2e;
}

.card-desc {
  margin-top: 6rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #5c5c64;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.card-foot {
  margin-top: auto;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 12rpx;
}

.card-price {
  font-size: 30rpx;
  font-weight: 700;
  color: $mc-purple;
}

.card-origin {
  font-size: 24rpx;
  color: $mc-mute-light;
  text-decoration: line-through;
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
  box-sizing: border-box;

  &.inner {
    padding: 160rpx 20rpx;
  }
}

.state-text {
  font-size: 26rpx;
  color: #5c5c64;
  text-align: center;
}

.state-sub {
  font-size: 24rpx;
  color: #5c5c64;
  text-align: center;
}

.state-link {
  font-size: 26rpx;
  font-weight: 600;
  color: #6e47b0;
}
</style>
