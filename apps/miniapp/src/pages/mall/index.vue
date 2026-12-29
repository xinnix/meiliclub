<script setup lang="ts">
import type { MallProduct, MallProductCategory } from '@/api/mall'
import { onLoad, onShareAppMessage, onShow } from '@dcloudio/uni-app'
import { computed, nextTick, ref } from 'vue'
import { cartApi } from '@/api/cart'
import { formatPrice, productApi } from '@/api/mall'
import { buildMallCategoryGroups } from '@/utils/mall-category'
import { buildSharePath, savePendingRef, tryBindPending, warmMyCode } from '@/utils/referral'

definePage({
  style: {
    // 分类页整页不滚动（左右两栏各自滚动），下拉刷新由右栏 scroll-view 的 refresher 接管
    backgroundColor: '#F6F5F8',
    navigationStyle: 'custom',
  },
})

/** 「全部」哨兵：与分类展示文案解耦，避免后台把分类写成「全部」时误判 */
const ALL_CATEGORY = '__ALL__'

const products = ref<MallProduct[]>([])
const loading = ref(true)
/** 商品加载失败标记：失败显示可重试错误行，而不是让失败伪装成「暂无商品」 */
const productsError = ref(false)
/** 后端公开分类列表；null = 接口异常/未返回，分类栏回退旧文本聚合逻辑 */
const remoteCategories = ref<MallProductCategory[] | null>(null)
const cartCount = ref(0)
/** 右栏下拉刷新中（scroll-view refresher 的受控状态） */
const refreshing = ref(false)
/** 当前选中分类 key（新分类=categoryId；旧文本兜底=分类名；哨兵=全部） */
const activeCategory = ref(ALL_CATEGORY)
/** 右栏 scroll-view 的受控滚动位置：切分类时归零 */
const paneScrollTop = ref(0)
let paneScrollTopNow = 0

/** 分类栏数据：优先后端分类列表按 categoryId 分组，接口异常回退按 category 文本聚合 */
const categories = computed(() => buildMallCategoryGroups(products.value, remoteCategories.value))

const filteredProducts = computed(() => {
  if (activeCategory.value === ALL_CATEGORY) return products.value
  return categories.value.find((group) => group.key === activeCategory.value)?.items ?? []
})

/** 右栏标题文案（哨兵值「全部」的展示名） */
const activeCategoryLabel = computed(() => {
  if (activeCategory.value === ALL_CATEGORY) return '全部'
  return categories.value.find((group) => group.key === activeCategory.value)?.name ?? '全部'
})

onLoad((options: any) => {
  // 推荐归因：推荐有礼页的分享卡片落在本页，捕获推荐码（已登录时立即静默绑定）
  if (options?.ref) {
    savePendingRef(String(options.ref), 'SHARE_MALL')
    if (uni.getStorageSync('token')) {
      void tryBindPending()
    }
  }
  warmMyCode()
})

onShow(async () => {
  await Promise.all([loadProducts(), loadCategories(), loadCartCount()])
})

// 分享给好友：商城落地 + 我的推荐码
onShareAppMessage(async () => {
  const path = await buildSharePath('/pages/mall/index')
  return { title: '罗丽芬美丽俱乐部 · 精选好物', path }
})

async function loadProducts() {
  loading.value = true
  try {
    const res = await productApi.listActive()
    products.value = res.data || []
    productsError.value = false
    // 数据刷新后当前分类可能已不存在，回落到「全部」
    if (
      activeCategory.value !== ALL_CATEGORY &&
      !categories.value.some((group) => group.key === activeCategory.value)
    ) {
      activeCategory.value = ALL_CATEGORY
    }
  } catch (error) {
    console.error('加载商品失败:', error)
    productsError.value = true
    uni.showToast({ title: '商品加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

/** 拉取公开分类列表（按后端 sort 顺序）；失败时保持 null 触发旧文本聚合兜底 */
async function loadCategories() {
  try {
    const res = await productApi.listCategories()
    remoteCategories.value = Array.isArray(res.data) ? res.data : []
  } catch (error) {
    console.warn('加载商品分类失败，回退按商品文本分类:', error)
    remoteCategories.value = null
  }
  if (
    activeCategory.value !== ALL_CATEGORY &&
    !categories.value.some((group) => group.key === activeCategory.value)
  ) {
    activeCategory.value = ALL_CATEGORY
  }
}

/** 右栏下拉刷新（替代整页 onPullDownRefresh：页面本身不滚动） */
async function onRefresh() {
  refreshing.value = true
  try {
    await Promise.all([loadProducts(), loadCategories()])
  } finally {
    refreshing.value = false
  }
}

function onPaneScroll(e: any) {
  paneScrollTopNow = e.detail.scrollTop
}

/** 切分类：右栏回到顶部（两个 tick 写入不同值，确保 scroll-top 属性变化能驱动滚动） */
async function selectCategory(key: string) {
  if (key === activeCategory.value) return
  activeCategory.value = key
  if (paneScrollTopNow > 0) {
    paneScrollTop.value = paneScrollTopNow
    await nextTick()
    paneScrollTop.value = 0
  }
}

/** 购物车角标：未登录静默跳过（浮动入口点击时再走登录守卫） */
async function loadCartCount() {
  if (!uni.getStorageSync('token')) return
  try {
    const res = await cartApi.list()
    cartCount.value = (res.data || []).length
  } catch {
    // 静默失败：角标只是辅助信号
  }
}

function goToCart() {
  if (!uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  uni.navigateTo({ url: '/pages/cart/index' })
}

function goToDetail(product: MallProduct) {
  uni.navigateTo({ url: `/pages/product/detail?slug=${product.slug}` })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <!-- 购物车栏（列表上方，文档流内；右下角始终只属于 meiliclub AI） -->
    <view class="cart-wrap">
      <view class="cart-bar" @tap="goToCart">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="cart-bar-icon"
        >
          <circle cx="9" cy="21" r="1" />
          <circle cx="20" cy="21" r="1" />
          <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
        </svg>
        <text class="cart-bar-title">购物车</text>
        <text v-if="cartCount > 0" class="cart-bar-count">{{ cartCount }} 件</text>
        <text class="cart-bar-action">{{ cartCount > 0 ? '去结算 ›' : '去看看 ›' }}</text>
      </view>
    </view>

    <!-- 左分类、右商品，两栏各自滚动 -->
    <view class="mall-body">
      <scroll-view class="cat-rail" scroll-y :show-scrollbar="false">
        <view class="cat-list">
          <view
            class="cat-item"
            :class="{ 'cat-item--active': activeCategory === ALL_CATEGORY }"
            @tap="selectCategory(ALL_CATEGORY)"
          >
            <text class="cat-name">全部</text>
          </view>
          <view
            v-for="group in categories"
            :key="group.key"
            class="cat-item"
            :class="{ 'cat-item--active': activeCategory === group.key }"
            @tap="selectCategory(group.key)"
          >
            <text class="cat-name">{{ group.name }}</text>
          </view>
        </view>
      </scroll-view>

      <scroll-view
        class="goods-pane"
        scroll-y
        :show-scrollbar="false"
        :scroll-top="paneScrollTop"
        :refresher-enabled="true"
        :refresher-triggered="refreshing"
        refresher-background="#F6F5F8"
        @refresherrefresh="onRefresh"
        @scroll="onPaneScroll"
      >
        <view class="goods-inner">
          <view v-if="loading && products.length === 0" class="pane-state">
            <text class="pane-state-text">加载中...</text>
          </view>

          <view v-else-if="productsError" class="pane-state pane-state--tap" @tap="loadProducts()">
            <text class="pane-state-text">商品加载失败</text>
            <text class="pane-state-retry">点击重试 ›</text>
          </view>

          <view v-else-if="filteredProducts.length === 0" class="pane-state">
            <text class="pane-state-text">暂无商品</text>
          </view>

          <view v-else class="goods-list">
            <view class="pane-head">
              <text class="pane-title">{{ activeCategoryLabel }}</text>
              <text class="pane-count">{{ filteredProducts.length }} 件</text>
            </view>
            <view
              v-for="product in filteredProducts"
              :key="product.id"
              class="goods-card"
              @tap="goToDetail(product)"
            >
              <image
                class="goods-cover"
                :src="product.coverImage || '/static/logo-mark.png'"
                mode="aspectFill"
              />
              <view class="goods-info">
                <text class="goods-name">{{ product.name }}</text>
                <text v-if="product.shortDescription" class="goods-desc">
                  {{ product.shortDescription }}
                </text>
                <view class="goods-foot">
                  <text class="goods-price">¥{{ formatPrice(product.priceFen) }}</text>
                  <text v-if="product.originalPriceFen" class="goods-price-original">
                    ¥{{ formatPrice(product.originalPriceFen) }}
                  </text>
                  <text v-if="product.displayOnly" class="display-only-tag">仅展示</text>
                  <text v-else-if="product.stock === 0" class="sold-out-tag">已售罄</text>
                </view>
              </view>
            </view>
          </view>
        </view>
      </scroll-view>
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

/* 购物车栏（列表上方，文档流内；右下角始终只属于 meiliclub AI） */
.cart-wrap {
  flex-shrink: 0;
  padding: 0 32rpx;
}

.cart-bar {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 12rpx;
  padding: 20rpx 24rpx;
  background: #fff;
  border-radius: 20rpx;
  box-shadow: 0 4rpx 16rpx rgba(42, 42, 46, 0.06);

  &:active {
    opacity: 0.85;
  }
}
.cart-bar-icon {
  width: 40rpx;
  height: 40rpx;
  color: $mc-purple;
  flex-shrink: 0;
}
.cart-bar-title {
  font-size: 28rpx;
  color: $mc-ink;
  font-weight: 600;
}
.cart-bar-count {
  font-size: 22rpx;
  color: $mc-purple;
  background: $mc-lilac;
  border-radius: 999rpx;
  padding: 2rpx 14rpx;
}
.cart-bar-action {
  margin-left: auto;
  font-size: 24rpx;
  color: $mc-purple;
  font-weight: 600;
}

/* 左右分栏：左分类、右商品，各自滚动 */
.mall-body {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 0 32rpx 0 24rpx;
  margin-top: 8rpx;
}

.cat-rail {
  width: 168rpx;
  height: 100%;
  flex-shrink: 0;
}

.cat-list {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 8rpx 8rpx 40rpx 0;
}

.cat-item {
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

.cat-name {
  font-size: 25rpx;
  line-height: 1.35;
  color: #5c5c64;
  text-align: center;
  word-break: break-all;
}

.cat-item--active {
  background: #ffffff;
  box-shadow: 0 4rpx 16rpx rgba(42, 42, 46, 0.05);

  .cat-name {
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

.goods-pane {
  flex: 1;
  min-width: 0;
  height: 100%;
}

.goods-inner {
  /* 底部留白避开常驻问小芬 dock（130rpx 悬浮 + ~92rpx 高） */
  padding: 8rpx 0 calc(env(safe-area-inset-bottom) + 240rpx) 16rpx;
}

.pane-head {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  padding: 8rpx 4rpx 16rpx;
}
.pane-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
}
.pane-count {
  font-size: 22rpx;
  color: #8a8a92;
}

.goods-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.goods-card {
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

.goods-cover {
  width: 160rpx;
  height: 160rpx;
  flex-shrink: 0;
  border-radius: 14rpx;
  background: $mc-surface-soft;
}

.goods-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 2rpx 0;
}

.goods-name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  font-size: 28rpx;
  font-weight: 700;
  line-height: 1.35;
  color: #2a2a2e;
}

.goods-desc {
  margin-top: 6rpx;
  font-size: 22rpx;
  line-height: 1.4;
  color: #8a8a92;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.goods-foot {
  margin-top: auto;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 12rpx;
}

.goods-price {
  font-size: 30rpx;
  font-weight: 700;
  color: $mc-purple;
}

.goods-price-original {
  font-size: 22rpx;
  color: $mc-mute-light;
  text-decoration: line-through;
}

/* 售罄标签（库存 0；null = 不限不显示） */
.sold-out-tag {
  flex-shrink: 0;
  font-size: 20rpx;
  font-weight: 600;
  color: #6e47b0;
  background: rgba(110, 71, 176, 0.12);
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
}

.display-only-tag {
  flex-shrink: 0;
  font-size: 20rpx;
  font-weight: 600;
  color: #b26a00;
  background: rgba(178, 106, 0, 0.12);
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
}

/* 右栏状态位：加载中 / 失败重试 / 暂无商品 */
.pane-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  padding: 160rpx 0;
}

.pane-state--tap {
  &:active {
    opacity: 0.6;
  }
}

.pane-state-text {
  font-size: 24rpx;
  color: #8a8a92;
}

.pane-state-retry {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
}
</style>
