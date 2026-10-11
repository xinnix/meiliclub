<script setup lang="ts">
import type { MallProduct } from '@/api/mall'
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { cartApi } from '@/api/cart'
import { formatPrice, productApi } from '@/api/mall'

definePage({
  style: {
    enablePullDownRefresh: true,
    backgroundColor: '#FBF7F4',
    navigationStyle: 'custom',
  },
})

const products = ref<MallProduct[]>([])
const loading = ref(true)
const cartCount = ref(0)

onShow(async () => {
  await Promise.all([loadProducts(), loadCartCount()])
})

onPullDownRefresh(async () => {
  await loadProducts()
  uni.stopPullDownRefresh()
})

async function loadProducts() {
  loading.value = true
  try {
    const res = await productApi.listActive()
    products.value = res.data || []
  } catch (error) {
    console.error('加载商品失败:', error)
    uni.showToast({ title: '商品加载失败', icon: 'none' })
  } finally {
    loading.value = false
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
    <view class="px-4 pb-8">
      <!-- 浮动购物车入口（带数量角标） -->
      <view class="cart-fab" @tap="goToCart">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="cart-fab-icon"
        >
          <circle cx="9" cy="21" r="1" />
          <circle cx="20" cy="21" r="1" />
          <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
        </svg>
        <view v-if="cartCount > 0" class="cart-badge">
          <text>{{ cartCount > 99 ? '99+' : cartCount }}</text>
        </view>
      </view>

      <view v-if="loading && products.length === 0" class="py-20 text-center">
        <text class="text-sm text-on-surface-variant"> 加载中... </text>
      </view>

      <view v-else-if="products.length === 0" class="py-20 text-center">
        <text class="text-sm text-on-surface-variant"> 暂无商品 </text>
      </view>

      <view v-else class="grid grid-cols-2 gap-3 pt-3">
        <view
          v-for="product in products"
          :key="product.id"
          class="product-card overflow-hidden rounded-xl shadow-sm"
          @tap="goToDetail(product)"
        >
          <image
            class="h-320rpx w-full"
            :src="product.coverImage || '/static/logo-mark.png'"
            mode="aspectFill"
          />
          <view class="p-3">
            <text class="block text-base text-on-surface font-bold leading-5">
              {{ product.name }}
            </text>
            <text
              v-if="product.shortDescription"
              class="line-clamp-1 mt-1 block text-xs text-on-surface-variant"
            >
              {{ product.shortDescription }}
            </text>
            <view class="mt-2 flex items-baseline gap-2">
              <text class="text-lg text-primary font-extrabold">
                ¥{{ formatPrice(product.priceFen) }}
              </text>
              <text
                v-if="product.originalPriceFen"
                class="text-xs text-on-surface-variant line-through"
              >
                ¥{{ formatPrice(product.originalPriceFen) }}
              </text>
            </view>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #fbf7f4;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.product-card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(43, 34, 38, 0.08);
}

.cart-fab {
  position: fixed;
  right: 32rpx;
  bottom: calc(180rpx + env(safe-area-inset-bottom));
  width: 104rpx;
  height: 104rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.98);
  border: 1rpx solid rgba(43, 34, 38, 0.08);
  box-shadow: 0 8rpx 32rpx rgba(43, 34, 38, 0.12);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 40;

  &:active {
    transform: scale(0.95);
  }
}

.cart-fab-icon {
  width: 44rpx;
  height: 44rpx;
  color: #c4737e;
}

.cart-badge {
  position: absolute;
  top: -6rpx;
  right: -6rpx;
  min-width: 36rpx;
  height: 36rpx;
  padding: 0 8rpx;
  border-radius: 999rpx;
  background: #c4737e;
  display: flex;
  align-items: center;
  justify-content: center;

  text {
    font-size: 20rpx;
    color: #fff;
    font-weight: bold;
  }
}
</style>
