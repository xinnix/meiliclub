<script setup lang="ts">
import type { MallProduct } from '@/api/mall'
import { onLoad, onShareAppMessage, onShareTimeline } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { cartApi } from '@/api/cart'
import { formatPrice, productApi } from '@/api/mall'
import { serviceDeskApi } from '@/api/serviceDesk'
import { getMyCodeSync, savePendingRef, tryBindPending, warmMyCode } from '@/utils/referral'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const product = ref<MallProduct | null>(null)
const loading = ref(true)
// 失败终态：区分「不存在或已下架」（后端明确 404）与「加载失败，点击重试」（网络/其他错误）
const errorMsg = ref('商品不存在或已下架')
const retryable = ref(false)
const currentSlug = ref('')

/** 售罄：库存为 0（null/缺省 = 不限库存）。后端下单仍有硬校验，此处只做展示与轻拦截 */
const soldOut = computed(() => product.value?.stock === 0)
/** 门店产品仅展示不售卖：保留价格展示，隐藏加购/立即购买，仅提示到店咨询购买 */
const displayOnly = computed(() => product.value?.displayOnly === true)

async function loadProduct(slug: string) {
  loading.value = true
  try {
    const res = await productApi.getBySlug(slug)
    product.value = res.data
    // 行为埋点（best-effort，匿名可上报）：意图流「小程序抓意图」入口
    serviceDeskApi.track('behavior.product_viewed', { slug }).catch(() => undefined)
  } catch (error: any) {
    console.error('加载商品失败:', error)
    if (error?.statusCode === 401 || String(error?.message || '').includes('Unauthorized')) {
      errorMsg.value = '登录后即可查看商品'
      retryable.value = false
    } else if (error?.statusCode === 404) {
      errorMsg.value = '商品不存在或已下架'
      retryable.value = false
    } else {
      errorMsg.value = '商品加载失败，点击重试'
      retryable.value = true
    }
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

function retryLoad() {
  if (retryable.value && currentSlug.value) loadProduct(currentSlug.value)
}

function goHome() {
  uni.reLaunch({ url: '/pages/index' })
}

onLoad((options: any) => {
  // 推荐归因：分享卡片带来的推荐码先存本地，已登录时立即静默绑定（防已登录未下单漏绑）
  if (options?.ref) {
    savePendingRef(String(options.ref), 'SHARE_PRODUCT')
    if (uni.getStorageSync('token')) {
      void tryBindPending()
    }
  }
  // 登录用户预热我的推荐码缓存（分享回调须同步返回，只能读缓存）
  warmMyCode()
  // #ifdef MP-WEIXIN
  uni.showShareMenu({
    withShareTicket: false,
    menus: ['shareAppMessage', 'shareTimeline'],
  })
  // #endif
  if (!options?.slug) {
    uni.showToast({ title: '参数缺失', icon: 'none' })
    return
  }
  currentSlug.value = options.slug
  loadProduct(options.slug)
})

// 分享给好友：同步返回，携带商品主图与我的推荐码（好友完成首单双方得积分）
onShareAppMessage(() => {
  const base = currentSlug.value
    ? `/pages/product/detail?slug=${currentSlug.value}`
    : '/pages/mall/index'
  const title = product.value?.name
    ? `${product.value.name} · 罗丽芬美丽俱乐部`
    : '罗丽芬美丽俱乐部'
  const myCode = getMyCodeSync()
  const path = myCode ? `${base}${base.includes('?') ? '&' : '?'}ref=${myCode}` : base
  const imageUrl = product.value?.coverImage || undefined
  return { title, path, ...(imageUrl ? { imageUrl } : {}) }
})

// 分享到朋友圈：同步返回 query（slug + ref）与商品主图
onShareTimeline(() => {
  const title = product.value?.name
    ? `${product.value.name} · 罗丽芬美丽俱乐部`
    : '罗丽芬美丽俱乐部'
  const myCode = getMyCodeSync()
  const params: string[] = []
  if (currentSlug.value) params.push(`slug=${currentSlug.value}`)
  if (myCode) params.push(`ref=${myCode}`)
  const imageUrl = product.value?.coverImage || undefined
  return { title, query: params.join('&'), ...(imageUrl ? { imageUrl } : {}) }
})

/** 登录守卫：未登录跳登录页（登录后返回本页） */
function requireLogin(): boolean {
  if (!uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login' })
    return false
  }
  return true
}

function buyNow() {
  if (!product.value || !requireLogin()) return
  if (displayOnly.value) {
    uni.showToast({ title: '门店产品仅展示，请到店咨询购买', icon: 'none' })
    return
  }
  if (soldOut.value) {
    uni.showToast({ title: '商品已售罄', icon: 'none' })
    return
  }
  uni.navigateTo({ url: `/pages/order/confirm/index?slug=${product.value.slug}` })
}

async function addToCart() {
  if (!product.value || !requireLogin()) return
  if (displayOnly.value) {
    uni.showToast({ title: '门店产品仅展示，请到店咨询购买', icon: 'none' })
    return
  }
  if (soldOut.value) {
    uni.showToast({ title: '商品已售罄', icon: 'none' })
    return
  }
  try {
    await cartApi.add({ productId: product.value.id })
    uni.showToast({ title: '已加入购物车', icon: 'success' })
  } catch (error: any) {
    uni.showToast({ title: error?.message || '加入购物车失败', icon: 'none' })
  }
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <view v-if="loading" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 加载中... </text>
    </view>

    <template v-else-if="product">
      <image
        class="h-560rpx w-full"
        :src="product.coverImage || '/static/logo-mark.png'"
        mode="aspectFill"
      />

      <view class="px-4 py-4">
        <view class="flex items-baseline gap-3">
          <text class="text-lg text-primary font-bold"> ¥{{ formatPrice(product.priceFen) }} </text>
          <text
            v-if="product.originalPriceFen"
            class="text-sm text-on-surface-variant line-through"
          >
            ¥{{ formatPrice(product.originalPriceFen) }}
          </text>
          <text v-if="soldOut" class="sold-out-tag"> 已售罄 </text>
        </view>

        <text class="mt-2 block text-lg text-on-surface font-semibold">
          {{ product.name }}
        </text>
        <text v-if="product.shortDescription" class="mt-2 block text-sm text-on-surface-variant">
          {{ product.shortDescription }}
        </text>

        <view v-if="product.description" class="desc-card mt-4 rounded-xl p-4">
          <text class="block whitespace-pre-wrap text-sm text-on-surface leading-6">
            {{ product.description }}
          </text>
        </view>
      </view>

      <!-- 门店产品仅展示：保留价格展示与分享入口，隐藏加购/立即购买，替换为到店购买提示 -->
      <view v-if="displayOnly" class="bottom-bar">
        <button class="share-btn" open-type="share">
          <text class="share-btn-icon">↗</text>
          <text class="share-btn-text">分享</text>
        </button>
        <view class="display-only-pill">
          <text class="display-only-text"> 门店产品 · 仅展示，请到店咨询购买 </text>
        </view>
      </view>

      <!-- 底部购买栏：分享 + 加购 + 立即购买（问AI 由常驻悬浮球承接）；售罄置灰 -->
      <view v-else class="bottom-bar">
        <button class="share-btn" open-type="share">
          <text class="share-btn-icon">↗</text>
          <text class="share-btn-text">分享</text>
        </button>
        <view class="cart-btn" :class="{ 'btn-disabled': soldOut }" @tap="addToCart">
          <text class="cart-btn-text"> 加入购物车 </text>
        </view>
        <view class="buy-btn" :class="{ 'btn-disabled': soldOut }" @tap="buyNow">
          <text class="buy-btn-text"> {{ soldOut ? '已售罄' : '立即购买' }} </text>
        </view>
      </view>
    </template>

    <view v-else class="py-20 text-center">
      <text class="block text-sm text-on-surface-variant" @tap="retryLoad">{{ errorMsg }}</text>
      <view class="home-cta" @tap="goHome">
        <text class="home-cta-text"> 回到首页 › </text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  padding-bottom: 140rpx;
  background-color: #f6f5f8;
}

.desc-card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(42, 42, 46, 0.08);
}

.bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 20rpx 28rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.98);
  border-top: 1rpx solid rgba(42, 42, 46, 0.08);
}

/* 轻量页内分享按钮：去除微信 button 原生边框，与加购/立即购买在 375px 屏宽下和谐对齐 */
.share-btn {
  flex-shrink: 0;
  width: 100rpx;
  height: 88rpx;
  margin: 0;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: 20rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
  line-height: 1;

  &::after {
    border: none;
  }

  &:active {
    background: $mc-lilac-tint;
  }
}

.share-btn-icon {
  font-size: 32rpx;
  font-weight: 700;
  color: $mc-purple;
  line-height: 1;
}

.share-btn-text {
  font-size: 24rpx;
  font-weight: 600;
  color: $mc-ink-2;
  line-height: 1.4;
}

.cart-btn {
  height: 88rpx;
  flex: 1;
  background: transparent;
  border: 2rpx solid $mc-purple;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    transform: scale(0.98);
    opacity: 0.85;
  }
}

.cart-btn-text {
  font-size: 30rpx;
  font-weight: 700;
  color: $mc-purple;
}

.buy-btn {
  height: 88rpx;
  flex: 1;
  background: $mc-cta;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8rpx 32rpx rgba(110, 71, 176, 0.25);

  &:active {
    transform: scale(0.98);
  }
}

.buy-btn-text {
  font-size: 30rpx;
  font-weight: 700;
  color: $mc-paper;
}

/* 售罄态：标签 + 按钮置灰 */
.sold-out-tag {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e47b0;
  background: rgba(110, 71, 176, 0.12);
  padding: 4rpx 16rpx;
  border-radius: 8rpx;
}

.btn-disabled {
  opacity: 0.4;
  pointer-events: none;
}

/* 门店产品仅展示提示胶囊（与左侧分享按钮和谐共存） */
.display-only-pill {
  flex: 1;
  height: 88rpx;
  border-radius: 44rpx;
  background: rgba(250, 140, 22, 0.1);
  border: 1rpx solid rgba(250, 140, 22, 0.25);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 24rpx;
}

.display-only-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #b26a00;
}

/* 失败终态：回到首页轻动作 */
.home-cta {
  display: inline-flex;
  align-items: center;
  margin-top: 32rpx;
  padding: 20rpx 56rpx;
  background: rgba(110, 71, 176, 0.1);
  border-radius: 999rpx;

  &:active {
    opacity: 0.6;
  }
}

.home-cta-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #6e47b0;
}
</style>
