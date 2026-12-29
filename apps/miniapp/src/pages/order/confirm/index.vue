<script setup lang="ts">
import type { ChannelBinding } from '@/api/channel'
import type { MallAddress, MallOrder, MallProduct } from '@/api/mall'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { cartApi } from '@/api/cart'
import { channelApi } from '@/api/channel'
import { formatPrice, mallApi, ORDER_STATUS_TEXT, productApi } from '@/api/mall'
// 演示数据：满减券行（A-P4 前 UI 先行），见 src/mock/demo.ts
import { DEMO_COUPON } from '@/mock/demo'
import { clearLoginCancelled, isLoginRecentlyCancelled } from '@/utils/login-guard'
import { clearLastShareRef, getLastShareRef } from '@/utils/referral'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

// create：从商品详情发起下单（单商品）；create-cart：从购物车结算（多商品）；
// pay：KF 卡片/门店收银台码/待支付订单直达（orderNo）
const mode = ref<'create' | 'create-cart' | 'pay'>('create')
const slug = ref('')
const orderNo = ref('')
const fromCartIds = ref<string[]>([])
// 门店收银台扫码进入（scene=o=<orderNo>），领取/加载失败时给出场景化文案
const fromScene = ref(false)

const product = ref<MallProduct | null>(null)
const cartItems = ref<{ cartId: string; product: MallProduct; quantity: number }[]>([])
const order = ref<MallOrder | null>(null)
const addresses = ref<MallAddress[]>([])
const selectedAddress = ref<MallAddress | null>(null)
const quantity = ref(1)
const submitting = ref(false)
const loading = ref(true)
const errorMsg = ref('')
// onShow 首次完整初始化；返回时静默刷新地址（保留已选，新建地址可见）
const inited = ref(false)

const totalFen = computed(() => {
  if (mode.value === 'create-cart') {
    return cartItems.value.reduce((sum, i) => sum + i.product.priceFen * i.quantity, 0)
  }
  if (mode.value === 'create') return (product.value?.priceFen ?? 0) * quantity.value
  return order.value?.totalAmountFen ?? 0
})

/* ---- 渠道绑定顾问条（A-P3 真实绑定）与演示满减券（仅视觉，不进下单 payload） ---- */
const channelBinding = ref<ChannelBinding | null>(null)
const advisorStore = computed(() => channelBinding.value?.store ?? null)
const advisorStaffName = computed(() => channelBinding.value?.storeStaff?.name || '')
// 券行仅当演示开关打开且金额满足门槛时出现；开关只改「实付」展示，
// 提交与支付金额始终走后端原价（G4 券语义拍板前不假装改价）
const couponApplied = ref(true)
const couponVisible = computed(
  () => DEMO_COUPON.enabled && totalFen.value >= DEMO_COUPON.thresholdFen,
)
const payFen = computed(() =>
  couponVisible.value && couponApplied.value
    ? totalFen.value - DEMO_COUPON.discountFen
    : totalFen.value,
)

function toggleCoupon(e: any) {
  couponApplied.value = !!e?.detail?.value
}

onLoad((options: any) => {
  // 收银台小程序码扫码进入：scene 为 URL 编码的 query string（微信文档要求先 decode）
  if (options?.scene) {
    const scene = decodeURIComponent(String(options.scene))
    const matched = scene.match(/(?:^|&)o=([A-Za-z0-9]+)/)
    if (matched) {
      mode.value = 'pay'
      orderNo.value = matched[1]
      fromScene.value = true
    }
  } else if (options?.orderNo) {
    mode.value = 'pay'
    orderNo.value = options.orderNo
  } else if (options?.cart) {
    mode.value = 'create-cart'
    fromCartIds.value = options.ids ? String(options.ids).split(',') : []
  } else if (options?.slug) {
    mode.value = 'create'
    slug.value = options.slug
  }
})

onShow(() => {
  if (!uni.getStorageSync('token')) {
    // 审核合规：下单虽需登录，但用户已取消过登录时不再反复跳转，轻提示后返回上一页
    if (isLoginRecentlyCancelled()) {
      uni.showToast({ title: '登录后即可下单，可在「我的」页登录', icon: 'none' })
      uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/index' }) })
      return
    }
    // 首次未登录先去登录（登录后 navigateBack 回到本页）
    uni.navigateTo({ url: '/pages/login' })
    return
  }
  clearLoginCancelled()
  if (inited.value) {
    refreshAddresses()
    return
  }
  inited.value = true
  init()
})

async function refreshAddresses() {
  if (mode.value === 'pay') return
  try {
    const addressRes = await mallApi.listAddresses()
    addresses.value = addressRes.data || []
    // 已选地址还在则保留；未选或已被删时回落到默认/第一个
    if (!addresses.value.some((a) => a.id === selectedAddress.value?.id)) {
      selectedAddress.value = addresses.value.find((a) => a.isDefault) || addresses.value[0] || null
    }
  } catch {
    // 静默失败，不打扰返回流程
  }
}

async function init() {
  loading.value = true
  errorMsg.value = ''
  // 渠道绑定顾问条（失败静默，不阻塞下单）
  channelApi
    .getBinding()
    .then((r) => {
      channelBinding.value = r.data?.binding ?? null
    })
    .catch(() => {})
  try {
    if (mode.value === 'create') {
      const [productRes, addressRes] = await Promise.all([
        productApi.getBySlug(slug.value),
        mallApi.listAddresses(),
      ])
      product.value = productRes.data
      if (product.value?.displayOnly) {
        errorMsg.value = '门店产品仅展示，暂不支持购买'
      }
      addresses.value = addressRes.data || []
      selectedAddress.value = addresses.value.find((a) => a.isDefault) || addresses.value[0] || null
    } else if (mode.value === 'create-cart') {
      const [cartRes, addressRes] = await Promise.all([cartApi.list(), mallApi.listAddresses()])
      const all = cartRes.data || []
      const picked = fromCartIds.value.length
        ? all.filter((i) => fromCartIds.value.includes(i.id))
        : all
      cartItems.value = picked
        .filter(
          (i) =>
            i.product &&
            i.product.status === 'ACTIVE' &&
            i.product.stock !== 0 &&
            !i.product.displayOnly,
        )
        .map((i) => ({ cartId: i.id, product: i.product!, quantity: i.quantity }))
      if (!cartItems.value.length) {
        errorMsg.value = '所选商品已下架、售罄或仅展示，或购物车为空'
      }
      addresses.value = addressRes.data || []
      selectedAddress.value = addresses.value.find((a) => a.isDefault) || addresses.value[0] || null
    } else {
      // KF 卡片/收银台码落地：无主单先领取（幂等），再查单
      try {
        await mallApi.claimOrder(orderNo.value)
      } catch {
        // 非无主单/已领取时忽略，查单阶段做归属与状态校验
      }
      try {
        const orderRes = await mallApi.getOrder(orderNo.value)
        order.value = orderRes.data
      } catch (error: any) {
        // 扫码场景特化文案：码对应的单多半已被领取/超时关单
        if (fromScene.value) {
          errorMsg.value = '订单已失效，请联系店员重新开单'
        } else {
          throw error
        }
      }
    }
  } catch (error: any) {
    errorMsg.value = error?.message || '订单加载失败'
  } finally {
    loading.value = false
  }
}

function chooseAddress() {
  uni.$once('address:selected', (addr: MallAddress) => {
    selectedAddress.value = addr
  })
  uni.navigateTo({ url: '/pages/address/list?select=1' })
}

function goAddAddress() {
  uni.navigateTo({ url: '/pages/address/edit' })
}

function changeQuantity(delta: number) {
  const next = quantity.value + delta
  if (next >= 1 && next <= 99) quantity.value = next
}

/** 购物车结算模式：数量只调本地提交值（购物车行以支付成功清理为准） */
function changeCartQuantity(index: number, delta: number) {
  const item = cartItems.value[index]
  const next = item.quantity + delta
  if (next >= 1 && next <= 99) item.quantity = next
}

async function payOrder(payOrderNo: string) {
  submitting.value = true
  try {
    const res = await mallApi.prepay(payOrderNo)
    const p = res.data
    await new Promise<void>((resolve, reject) => {
      uni.requestPayment({
        provider: 'weixin',
        timeStamp: p.timeStamp,
        nonceStr: p.nonceStr,
        package: p.package,
        signType: p.signType as any,
        paySign: p.paySign,
        success: () => resolve(),
        fail: (err: any) => reject(err),
      } as any)
    })
    // 支付成功：清理购物车中已购项（best-effort；取消支付则保留，可从订单列表续付）
    if (fromCartIds.value.length) {
      fromCartIds.value.forEach((id) => cartApi.remove(id).catch(() => {}))
    }
    uni.redirectTo({ url: `/pages/order/result?orderNo=${payOrderNo}&status=success` })
  } catch (error: any) {
    if (error?.errMsg?.includes('cancel')) {
      uni.showToast({ title: '已取消支付，可在订单列表继续支付', icon: 'none' })
    } else {
      uni.showToast({ title: error?.message || '支付失败，请稍后重试', icon: 'none' })
    }
  } finally {
    submitting.value = false
  }
}

async function submitOrder() {
  if (submitting.value) return // 防双击重复下单（pay-btn 是 view+@tap，disabled 仅视觉）
  if (mode.value === 'pay') {
    await payOrder(orderNo.value)
    return
  }

  if (mode.value === 'create' && product.value?.displayOnly) {
    uni.showToast({ title: '门店产品仅展示，暂不支持购买', icon: 'none' })
    return
  }

  if (!selectedAddress.value) {
    uni.showToast({ title: '请选择收货地址', icon: 'none' })
    return
  }

  submitting.value = true
  try {
    // 购物车结算（多商品）/ 详情直购（单商品）共用 items 入参；透传分享推荐码供后端空写继承归属
    const items =
      mode.value === 'create-cart'
        ? cartItems.value.map((i) => ({ productId: i.product.id, quantity: i.quantity }))
        : [{ productId: product.value!.id, quantity: quantity.value }]
    const referralCode = getLastShareRef() || undefined
    const res = await mallApi.createOrder({
      items,
      addressId: selectedAddress.value.id,
      ...(referralCode ? { referralCode } : {}),
    })
    clearLastShareRef()
    await payOrder(res.data.orderNo)
  } catch (error: any) {
    uni.showToast({ title: error?.message || '下单失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function goOrders() {
  // order/list 已去 tabBar（非 tab 页）：redirectTo 替换确认页，返回落回购物车/商品页而非确认页
  uni.redirectTo({
    url: '/pages/order/list',
    fail: () => uni.navigateTo({ url: '/pages/order/list' }),
  })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">订单确认</text>
    <view v-if="loading" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 加载中... </text>
    </view>

    <view v-else-if="errorMsg" class="py-20 text-center">
      <text class="block text-sm text-on-surface-variant">{{ errorMsg }}</text>
      <view class="mt-4" @tap="goOrders">
        <text class="text-sm text-primary font-bold"> 查看我的订单 </text>
      </view>
    </view>

    <template v-else>
      <!-- 专属美容师条（advisor-bar：绑定门店后出现） -->
      <view v-if="advisorStore" class="advisor-bar">
        <view class="ava">{{ advisorStaffName.slice(0, 1) || '顾' }}</view>
        <view class="advisor-info">
          <text class="advisor-name">专属美容师 {{ advisorStaffName || '顾问' }}</text>
          <text class="advisor-store">{{ advisorStore.name }} · 售后由她协助</text>
        </view>
      </view>

      <!-- 收货地址（新建订单：立即购买与购物车结算） -->
      <template v-if="mode !== 'pay'">
        <view v-if="selectedAddress" class="card mx-4 mt-4 rounded-xl p-4" @tap="chooseAddress">
          <view class="flex items-start justify-between">
            <view class="flex-1">
              <text class="text-base text-on-surface font-bold">
                {{ selectedAddress.receiver }} {{ selectedAddress.phone }}
              </text>
              <text class="mt-1 block text-sm text-on-surface-variant">
                {{ selectedAddress.province }}{{ selectedAddress.city
                }}{{ selectedAddress.district }}
                {{ selectedAddress.detail }}
              </text>
            </view>
            <text class="text-sm text-primary font-bold">
              {{ addresses.length ? '更换' : '' }} ›
            </text>
          </view>
        </view>
        <view v-else class="card mx-4 mt-4 rounded-xl p-4" @tap="goAddAddress">
          <text class="text-base text-primary font-bold"> + 新增收货地址 </text>
        </view>
      </template>

      <!-- 商品/订单摘要 -->
      <view class="card mx-4 mt-4 rounded-xl p-4">
        <template v-if="mode === 'create' && product">
          <view class="flex gap-3">
            <image
              class="h-140rpx w-140rpx rounded-lg"
              :src="product.coverImage || '/static/logo-mark.png'"
              mode="aspectFill"
            />
            <view class="flex-1">
              <text class="block text-base text-on-surface font-bold">{{ product.name }}</text>
              <text class="mt-1 block text-sm text-primary font-bold">
                ¥{{ formatPrice(product.priceFen) }}
              </text>
            </view>
            <view class="stepper">
              <view class="step-btn" @tap="changeQuantity(-1)">
                <text> − </text>
              </view>
              <text class="step-num">{{ quantity }}</text>
              <view class="step-btn" @tap="changeQuantity(1)">
                <text> + </text>
              </view>
            </view>
          </view>
        </template>

        <!-- 购物车结算：多商品明细行 -->
        <template v-else-if="mode === 'create-cart'">
          <view
            v-for="(item, idx) in cartItems"
            :key="item.cartId"
            class="flex gap-3"
            :class="{ 'mt-3': idx > 0 }"
          >
            <image
              class="h-140rpx w-140rpx rounded-lg"
              :src="item.product.coverImage || '/static/logo-mark.png'"
              mode="aspectFill"
            />
            <view class="flex-1">
              <text class="block text-base text-on-surface font-bold">{{ item.product.name }}</text>
              <text class="mt-1 block text-sm text-primary font-bold">
                ¥{{ formatPrice(item.product.priceFen) }}
              </text>
            </view>
            <view class="stepper">
              <view class="step-btn" @tap="changeCartQuantity(idx, -1)">
                <text> − </text>
              </view>
              <text class="step-num">{{ item.quantity }}</text>
              <view class="step-btn" @tap="changeCartQuantity(idx, 1)">
                <text> + </text>
              </view>
            </view>
          </view>
        </template>

        <template v-else-if="order">
          <view class="flex items-center justify-between">
            <text class="text-base text-on-surface font-bold"> 订单 {{ order.orderNo }} </text>
            <text
              class="text-sm font-bold"
              :class="order.status === 'PENDING' ? 'text-primary' : 'text-on-surface-variant'"
            >
              {{ ORDER_STATUS_TEXT[order.status] }}
            </text>
          </view>
          <!-- 门店收银台单：到店自提卡（无地址快照，地址块自然隐藏） -->
          <view v-if="order.source === 'STORE' && order.store" class="mt-1">
            <text class="block text-sm text-primary font-bold">
              到店自提 · {{ order.store.name }}
            </text>
            <text v-if="order.store.address" class="block text-sm text-on-surface-variant">
              {{ order.store.address }}
            </text>
          </view>
          <!-- 多商品明细；存量单（无 items）回落单商品渲染 -->
          <view v-if="order.items?.length" class="mt-1">
            <view v-for="item in order.items" :key="item.id" class="mt-3 flex gap-3">
              <image
                class="h-140rpx w-140rpx rounded-lg"
                :src="item.product?.coverImage || '/static/logo-mark.png'"
                mode="aspectFill"
              />
              <view class="flex-1">
                <text class="block text-base text-on-surface font-bold">
                  {{ item.product?.name ?? '商品' }}
                </text>
                <text class="mt-1 block text-sm text-on-surface-variant">
                  ¥{{ formatPrice(item.unitPriceFen) }} ×{{ item.quantity }}
                </text>
              </view>
            </view>
          </view>
          <!-- 积分+现金兑换单：礼品 + 现金部分（product 为 null） -->
          <view v-else-if="order.gift" class="mt-3 flex gap-3">
            <image
              class="h-140rpx w-140rpx rounded-lg"
              :src="order.gift.coverImage || '/static/logo-mark.png'"
              mode="aspectFill"
            />
            <view class="flex-1">
              <text class="block text-base text-on-surface font-bold">
                {{ order.gift.name }}
              </text>
              <text class="mt-1 block text-sm text-on-surface-variant">
                积分兑换 · 现金 ¥{{ formatPrice(order.totalAmountFen) }}
              </text>
            </view>
          </view>
          <view v-else-if="order.product" class="mt-3 flex gap-3">
            <image
              class="h-140rpx w-140rpx rounded-lg"
              :src="order.product.coverImage || '/static/logo-mark.png'"
              mode="aspectFill"
            />
            <view class="flex-1">
              <text class="block text-base text-on-surface font-bold">
                {{ order.product.name }}
              </text>
              <text class="mt-1 block text-sm text-on-surface-variant">
                数量 ×{{ order.quantity }}
              </text>
            </view>
          </view>
          <view v-if="order.addressSnapshot" class="address-line mt-3 pt-3">
            <text class="block text-sm text-on-surface-variant">
              收货：{{ order.addressSnapshot.receiver }} {{ order.addressSnapshot.phone }}
            </text>
            <text class="block text-sm text-on-surface-variant">
              {{ order.addressSnapshot.province }}{{ order.addressSnapshot.city
              }}{{ order.addressSnapshot.district }}
              {{ order.addressSnapshot.detail }}
            </text>
          </view>
        </template>
      </view>

      <!-- 优惠券行（演示 coupon orow：G4 拍板前仅展示，不进支付金额） -->
      <view v-if="couponVisible" class="orow-card">
        <view class="orow-main">
          <text class="orow-lab">优惠券</text>
          <text class="orow-sub">{{ DEMO_COUPON.name }} {{ DEMO_COUPON.label }}</text>
        </view>
        <text class="orow-val">−¥{{ formatPrice(DEMO_COUPON.discountFen) }}</text>
        <switch
          class="coupon-switch"
          :checked="couponApplied"
          color="#6e47b0"
          @change="toggleCoupon"
        />
      </view>

      <!-- 实付（演示 pay-row：serif 大数字，券启用时带划线原价） -->
      <view class="card mx-4 mt-4 rounded-xl p-4">
        <view class="pay-row">
          <text class="pay-lab">实付</text>
          <view class="pay-nums">
            <text v-if="couponVisible && couponApplied" class="pay-orig">
              ¥{{ formatPrice(totalFen) }}
            </text>
            <text class="pay-now serif-display">¥{{ formatPrice(payFen) }}</text>
          </view>
        </view>
      </view>

      <!-- 底部支付栏 -->
      <view class="bottom-bar">
        <view class="pay-btn" :class="{ disabled: submitting }" @tap="submitOrder">
          <text class="pay-btn-text">
            {{
              submitting
                ? '处理中...'
                : mode === 'pay'
                  ? `微信支付 ¥${formatPrice(payFen)}`
                  : `提交订单并支付 ¥${formatPrice(payFen)}`
            }}
          </text>
        </view>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  padding-bottom: 160rpx;
  background-color: #f6f5f8;
}

.card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(42, 42, 46, 0.08);
}

.address-line {
  border-top: 1rpx solid rgba(42, 42, 46, 0.08);
}

.stepper {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.step-btn {
  width: 52rpx;
  height: 52rpx;
  border-radius: 16rpx;
  background: rgba(239, 232, 247, 0.7);
  border: 1rpx solid rgba(210, 194, 232, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32rpx;
  color: #6e47b0;
}

.step-num {
  min-width: 48rpx;
  text-align: center;
  font-size: 28rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.98);
  border-top: 1rpx solid rgba(42, 42, 46, 0.08);
}

.pay-btn {
  height: 88rpx;
  background: #1c1c22;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8rpx 32rpx rgba(28, 28, 34, 0.16);

  &:active {
    transform: scale(0.98);
  }

  &.disabled {
    opacity: 0.6;
  }
}

.pay-btn-text {
  font-size: 32rpx;
  font-weight: 700;
  color: #ffffff;
}

/* 专属美容师条（演示 advisor-bar：lilac 底） */
.advisor-bar {
  margin: 24rpx 32rpx 0;
  padding: 24rpx 28rpx;
  border-radius: 32rpx;
  background: #efe8f7;
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.advisor-bar .ava {
  flex: none;
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #e8edc8;
  color: #4d5817;
  font-size: 26rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.advisor-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.advisor-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.advisor-store {
  font-size: 22rpx;
  color: #5c5c64;
}

/* 优惠券行（演示 orow） */
.orow-card {
  margin: 24rpx 32rpx 0;
  padding: 24rpx 28rpx;
  display: flex;
  align-items: center;
  gap: 16rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 32rpx;
}

.orow-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.orow-lab {
  font-size: 26rpx;
  color: #2a2a2e;
  font-weight: 500;
}

.orow-sub {
  font-size: 22rpx;
  color: #8a8a92;
}

.orow-val {
  font-size: 28rpx;
  font-weight: 600;
  color: #6e47b0;
}

.coupon-switch {
  transform: scale(0.8);
  flex: none;
}

/* 实付行（演示 pay-row） */
.pay-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.pay-lab {
  font-size: 26rpx;
  color: #8a8a92;
}

.pay-nums {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
}

.pay-orig {
  font-size: 26rpx;
  color: #8a8a92;
  text-decoration: line-through;
}

.pay-now {
  font-size: 52rpx;
  color: #2a2a2e;
  font-variant-numeric: tabular-nums;
}
</style>
