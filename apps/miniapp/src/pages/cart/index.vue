<script setup lang="ts">
import type { CartItem } from '@/api/cart'
import { onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { cartApi } from '@/api/cart'
import { formatPrice } from '@/api/mall'
import {
  getCartItemStatusLabel,
  getSelectableCartItems,
  isCartItemDisplayOnly,
  isCartItemSelectable,
  isCartItemSoldOut,
  isCartItemUnavailable,
} from '@/utils/cart-availability'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const items = ref<CartItem[]>([])
const checkedIds = ref<Set<string>>(new Set())
const loading = ref(true)
// 审核合规：未登录不再自动跳转登录页，展示可浏览空态，由用户主动选择登录
const notLoggedIn = ref(false)

// 可结算行（未下架且未售罄；旧后端无 stock 时按不限处理）
const availableItems = computed(() => getSelectableCartItems(items.value))
const allChecked = computed(
  () =>
    availableItems.value.length > 0 &&
    availableItems.value.every((i) => checkedIds.value.has(i.id)),
)
const checkedItems = computed(() => items.value.filter((i) => checkedIds.value.has(i.id)))
const checkedSelectableItems = computed(() => getSelectableCartItems(checkedItems.value))
const totalCount = computed(() => checkedSelectableItems.value.reduce((s, i) => s + i.quantity, 0))
const totalFen = computed(() =>
  checkedSelectableItems.value.reduce((s, i) => s + (i.product?.priceFen ?? 0) * i.quantity, 0),
)

onShow(async () => {
  // 审核合规：未登录不强制跳转，展示引导空态，用户可随时返回或主动登录
  if (!uni.getStorageSync('token')) {
    notLoggedIn.value = true
    loading.value = false
    return
  }
  notLoggedIn.value = false
  await load()
})

function goToLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

async function load() {
  loading.value = true
  try {
    const res = await cartApi.list()
    items.value = res.data || []
    // 勾选态收敛到现存可用项（默认全选可用项）
    checkedIds.value = new Set(availableItems.value.map((i) => i.id))
  } catch (error: any) {
    uni.showToast({ title: error?.message || '购物车加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

function toggleCheck(id: string) {
  const next = new Set(checkedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  checkedIds.value = next
}

function toggleAll() {
  checkedIds.value = allChecked.value ? new Set() : new Set(availableItems.value.map((i) => i.id))
}

async function changeQuantity(item: CartItem, delta: number) {
  if (!isCartItemSelectable(item)) return
  const next = item.quantity + delta
  if (next < 1 || next > 99) return
  const prev = item.quantity
  item.quantity = next // 乐观更新
  try {
    await cartApi.updateQuantity(item.id, next)
  } catch (error: any) {
    item.quantity = prev // 失败回滚
    uni.showToast({ title: error?.message || '修改数量失败', icon: 'none' })
  }
}

async function removeItem(item: CartItem) {
  try {
    await cartApi.remove(item.id)
    items.value = items.value.filter((i) => i.id !== item.id)
    checkedIds.value.delete(item.id)
  } catch (error: any) {
    uni.showToast({ title: error?.message || '删除失败', icon: 'none' })
  }
}

function goCheckout() {
  const blockedChecked = checkedItems.value.filter((i) => !isCartItemSelectable(i))
  if (blockedChecked.some(isCartItemSoldOut)) {
    uni.showToast({ title: '已售罄商品请先移除', icon: 'none' })
    return
  }
  if (blockedChecked.some(isCartItemDisplayOnly)) {
    uni.showToast({ title: '仅展示商品不可购买，请先移除', icon: 'none' })
    return
  }
  if (blockedChecked.length) {
    uni.showToast({ title: '已下架商品请先移除', icon: 'none' })
    return
  }
  if (!checkedSelectableItems.value.length) {
    if (!availableItems.value.length && items.value.some(isCartItemSoldOut)) {
      uni.showToast({ title: '已售罄商品请先移除', icon: 'none' })
    } else if (!availableItems.value.length && items.value.some(isCartItemDisplayOnly)) {
      uni.showToast({ title: '仅展示商品不可购买，请先移除', icon: 'none' })
    } else if (!availableItems.value.length && items.value.length) {
      uni.showToast({ title: '已下架商品请先移除', icon: 'none' })
    } else {
      uni.showToast({ title: '请先选择商品', icon: 'none' })
    }
    return
  }
  const ids = checkedSelectableItems.value.map((i) => i.id).join(',')
  uni.navigateTo({ url: `/pages/order/confirm/index?cart=1&ids=${ids}` })
}

function goMall() {
  uni.switchTab({ url: '/pages/mall/index' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">购物车</text>

    <view v-if="notLoggedIn" class="py-24 text-center">
      <text class="block text-sm text-on-surface-variant"> 登录后查看购物车 </text>
      <view class="login-cta" @tap="goToLogin">
        <text class="login-cta-text"> 去登录 </text>
      </view>
    </view>

    <view v-else-if="loading" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 加载中... </text>
    </view>

    <view v-else-if="items.length === 0" class="py-24 text-center">
      <text class="block text-sm text-on-surface-variant">购物车还是空的</text>
      <view class="mt-4" @tap="goMall">
        <text class="text-sm text-primary font-bold">去逛逛 ›</text>
      </view>
    </view>

    <template v-else>
      <view class="px-4 pb-40 pt-3">
        <view
          v-for="item in items"
          :key="item.id"
          class="card mb-3 flex items-center gap-3 rounded-xl p-3"
          :class="{ 'opacity-50': isCartItemUnavailable(item) }"
        >
          <view
            class="check-circle shrink-0"
            :class="{ checked: checkedIds.has(item.id) && isCartItemSelectable(item) }"
            @tap="isCartItemSelectable(item) && toggleCheck(item.id)"
          />
          <image
            class="h-160rpx w-160rpx shrink-0 rounded-lg"
            :src="item.product?.coverImage || '/static/logo-mark.png'"
            mode="aspectFill"
          />
          <view class="min-w-0 flex-1">
            <text class="block truncate text-sm text-on-surface font-bold">
              {{ item.product?.name || '商品已删除' }}
            </text>
            <text
              v-if="getCartItemStatusLabel(item)"
              class="mt-1 block text-xs text-on-surface-variant"
            >
              {{ getCartItemStatusLabel(item) }}
            </text>
            <view class="mt-2 flex items-center justify-between">
              <text class="text-base text-primary font-bold">
                ¥{{ formatPrice(item.product?.priceFen ?? 0) }}
              </text>
              <view v-if="isCartItemSelectable(item)" class="flex items-center gap-2">
                <view class="stepper-btn" @tap="changeQuantity(item, -1)">
                  <text>−</text>
                </view>
                <text class="min-w-32rpx text-center text-sm text-on-surface">
                  {{ item.quantity }}
                </text>
                <view class="stepper-btn" @tap="changeQuantity(item, 1)">
                  <text>+</text>
                </view>
              </view>
            </view>
          </view>
          <view class="shrink-0 self-start p-1" @tap="removeItem(item)">
            <text class="text-xs text-on-surface-variant">删除</text>
          </view>
        </view>
      </view>

      <!-- 底部结算栏 -->
      <view class="checkout-bar">
        <view class="flex items-center gap-2" @tap="toggleAll">
          <view class="check-circle" :class="{ checked: allChecked }" />
          <text class="text-xs text-on-surface-variant">全选</text>
        </view>
        <view class="flex items-center gap-3">
          <view class="text-right">
            <text class="block text-xs text-on-surface-variant">合计</text>
            <text class="text-lg text-primary font-bold">¥{{ formatPrice(totalFen) }}</text>
          </view>
          <view class="checkout-btn" :class="{ disabled: totalCount === 0 }" @tap="goCheckout">
            <text>结算({{ totalCount }})</text>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
}

.card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(42, 42, 46, 0.08);
}

.check-circle {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  border: 3rpx solid rgba(42, 42, 46, 0.25);
  box-sizing: border-box;

  &.checked {
    border-color: #6e47b0;
    background: #6e47b0;
    position: relative;

    &::after {
      content: '';
      position: absolute;
      left: 10rpx;
      top: 5rpx;
      width: 10rpx;
      height: 16rpx;
      border-right: 3rpx solid #fff;
      border-bottom: 3rpx solid #fff;
      transform: rotate(45deg);
    }
  }
}

.stepper-btn {
  width: 48rpx;
  height: 48rpx;
  border-radius: 8rpx;
  border: 1rpx solid rgba(42, 42, 46, 0.12);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28rpx;
  color: #2a2a2e;

  &:active {
    opacity: 0.6;
  }
}

.checkout-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.98);
  border-top: 1rpx solid rgba(42, 42, 46, 0.08);
}

.checkout-btn {
  padding: 18rpx 44rpx;
  border-radius: 999rpx;
  background: #1c1c22;
  color: #fff;
  font-size: 28rpx;
  font-weight: bold;

  &.disabled {
    opacity: 0.45;
  }

  &:active {
    opacity: 0.85;
  }
}

/* 登录引导按钮 */
.login-cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-top: 32rpx;
  padding: 20rpx 80rpx;
  background: #1c1c22;
  border-radius: 44rpx;

  &:active {
    opacity: 0.85;
  }
}

.login-cta-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}
</style>
