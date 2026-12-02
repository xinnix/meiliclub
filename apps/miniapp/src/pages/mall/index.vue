<script setup lang="ts">
import type { MallProduct } from '@/api/mall'
import { onLoad, onPullDownRefresh, onShareAppMessage, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { cartApi } from '@/api/cart'
import { formatPrice, productApi } from '@/api/mall'
import { buildSharePath, savePendingRef, warmMyCode } from '@/utils/referral'

definePage({
  style: {
    enablePullDownRefresh: true,
    backgroundColor: '#FBF7F4',
    navigationStyle: 'custom',
  },
})

const products = ref<MallProduct[]>([])
const loading = ref(true)
/** 商品加载失败标记：失败显示可重试错误行，而不是让失败伪装成「暂无商品」 */
const productsError = ref(false)
const cartCount = ref(0)

onLoad((options: any) => {
  // 推荐归因：推荐有礼页的分享卡片落在本页，捕获推荐码（登录后静默绑定）
  if (options?.ref) savePendingRef(String(options.ref), 'SHARE_MALL')
  warmMyCode()
})

onShow(async () => {
  await Promise.all([loadProducts(), loadCartCount()])
})

// 分享给好友：商城落地 + 我的推荐码
onShareAppMessage(async () => {
  const path = await buildSharePath('/pages/mall/index')
  return { title: '罗丽芬美丽俱乐部 · 精选好物', path }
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
    productsError.value = false
  } catch (error) {
    console.error('加载商品失败:', error)
    productsError.value = true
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
      <!-- 购物车栏（列表上方，文档流内；右下角始终只属于 meiliclub AI） -->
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

      <view v-if="loading && products.length === 0" class="py-20 text-center">
        <text class="text-sm text-on-surface-variant"> 加载中... </text>
      </view>

      <view v-else-if="productsError" class="section-error" @tap="loadProducts">
        <text class="section-error-text">商品加载失败</text>
        <text class="section-error-retry">点击重试 ›</text>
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
            <text class="block text-base text-on-surface font-bold leading-5 line-clamp-2">
              {{ product.name }}
            </text>
            <text
              v-if="product.shortDescription"
              class="line-clamp-1 mt-1 block text-xs text-on-surface-variant"
            >
              {{ product.shortDescription }}
            </text>
            <view class="mt-2 flex items-baseline gap-2">
              <text class="text-lg text-primary font-bold">
                ¥{{ formatPrice(product.priceFen) }}
              </text>
              <text
                v-if="product.originalPriceFen"
                class="text-xs text-on-surface-variant line-through"
              >
                ¥{{ formatPrice(product.originalPriceFen) }}
              </text>
              <text v-if="product.stock === 0" class="sold-out-tag"> 已售罄 </text>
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
}

.product-card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(43, 34, 38, 0.08);
}

/* 售罄标签（库存 0；null = 不限不显示） */
.sold-out-tag {
  flex-shrink: 0;
  font-size: 20rpx;
  font-weight: 600;
  color: #8e4553;
  background: rgba(196, 115, 126, 0.12);
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
}

.cart-bar {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 12rpx;
  padding: 20rpx 24rpx;
  background: #fff;
  border-radius: 20rpx;
  box-shadow: 0 4rpx 16rpx rgba(43, 34, 38, 0.06);

  &:active {
    opacity: 0.85;
  }
}
.cart-bar-icon {
  width: 40rpx;
  height: 40rpx;
  color: #c4737e;
  flex-shrink: 0;
}
.cart-bar-title {
  font-size: 28rpx;
  color: #2c2118;
  font-weight: 600;
}
.cart-bar-count {
  font-size: 22rpx;
  color: #8e4553;
  background: #f2d5d8;
  border-radius: 999rpx;
  padding: 2rpx 14rpx;
}
.cart-bar-action {
  margin-left: auto;
  font-size: 24rpx;
  color: #8e4553;
  font-weight: 600;
}

/* 错误恢复行：与首页 section-error 同款（白卡 + 发丝线 + 樱粉重试 CTA） */
.section-error {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  margin: 40rpx 32rpx 0;
  padding: 24rpx;
  background: #ffffff;
  border: 2rpx solid rgba(43, 34, 38, 0.08);
  border-radius: 24rpx;

  &:active {
    opacity: 0.6;
  }
}

.section-error-text {
  font-size: 24rpx;
  color: #6d5c5e;
}

.section-error-retry {
  font-size: 24rpx;
  font-weight: 600;
  color: #8e4553;
}
</style>
