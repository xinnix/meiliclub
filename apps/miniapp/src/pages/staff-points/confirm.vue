<script setup lang="ts">
import type { StaffGift, StaffPointsSummary } from '@/api/staff-points'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { ref } from 'vue'
import { staffGiftList, staffPointsSummary, staffRedeem } from '@/api/staff-points'
import { getStaffSession } from '@/utils/staff-session'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

/**
 * 员工兑换确认（D5-B）：纯积分兑换（员工钱包无支付环节），选礼品 →
 * 填收货信息（员工无地址簿，随单提交落地址快照）→ 确认下单。
 * 余额校验在服务端事务内（扣减即校验），本页余额仅做前置提示。
 */

const giftId = ref('')
const gift = ref<StaffGift | null>(null)
const summary = ref<StaffPointsSummary | null>(null)
const loading = ref(true)
const submitting = ref(false)
const errorMsg = ref('')

const address = ref({
  receiver: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  detail: '',
})

onLoad((options: any) => {
  if (options?.id) giftId.value = options.id
})

onShow(async () => {
  if (!getStaffSession()) {
    uni.showToast({ title: '请从员工端重新进入', icon: 'none' })
    setTimeout(() => uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/index' }) }), 800)
    return
  }
  loading.value = true
  errorMsg.value = ''
  try {
    const [giftList, pointsSummary] = await Promise.all([staffGiftList(), staffPointsSummary()])
    gift.value = (giftList || []).find((g) => g.id === giftId.value) || null
    summary.value = pointsSummary
    if (!gift.value) errorMsg.value = '礼品不存在或已下架'
  } catch (error: any) {
    errorMsg.value = error?.message || '加载失败'
  } finally {
    loading.value = false
  }
})

function validateAddress(): string {
  if (!address.value.receiver.trim()) return '请填写收货人'
  if (!/^1\d{10}$/.test(address.value.phone.trim())) return '请填写正确的 11 位手机号'
  if (!address.value.province.trim() || !address.value.city.trim()) return '请填写省市'
  if (!address.value.detail.trim()) return '请填写详细地址'
  return ''
}

async function submitRedeem() {
  if (!gift.value || submitting.value) return
  const invalid = validateAddress()
  if (invalid) {
    uni.showToast({ title: invalid, icon: 'none' })
    return
  }
  if (summary.value?.hasAccount && summary.value.balance < gift.value.pointsPrice) {
    uni.showToast({ title: '积分余额不足', icon: 'none' })
    return
  }
  submitting.value = true
  try {
    await staffRedeem({
      giftId: gift.value.id,
      address: {
        receiver: address.value.receiver.trim(),
        phone: address.value.phone.trim(),
        province: address.value.province.trim(),
        city: address.value.city.trim(),
        district: address.value.district.trim(),
        detail: address.value.detail.trim(),
      },
    })
    uni.showToast({ title: '兑换成功', icon: 'success' })
    setTimeout(() => {
      // 兑换即 PAID（无支付环节）；去我的兑换看物流
      uni.redirectTo({ url: '/pages/staff-points/orders' })
    }, 800)
  } catch (error: any) {
    uni.showToast({ title: error?.message || '兑换失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">兑换确认</text>
    <view v-if="loading" class="loading-text">加载中...</view>
    <view v-else-if="errorMsg" class="empty-text">{{ errorMsg }}</view>
    <template v-else-if="gift">
      <!-- 礼品摘要 -->
      <view class="gift-card">
        <image
          class="gift-cover"
          :src="gift.coverImage || '/static/default-gift.png'"
          mode="aspectFill"
        />
        <view class="gift-info">
          <text class="gift-name">{{ gift.name }}</text>
          <text class="gift-desc">{{ gift.description || '暂无描述' }}</text>
          <text class="gift-price">{{ gift.pointsPrice }} 积分</text>
          <text v-if="summary?.hasAccount" class="gift-balance">
            当前余额 {{ summary.balance }}
          </text>
        </view>
      </view>

      <!-- 收货信息（员工随单提交，落快照） -->
      <view class="section-card">
        <text class="section-title">收货信息</text>
        <view class="form-row">
          <text class="form-label">收货人</text>
          <input v-model="address.receiver" class="form-input" placeholder="收货人姓名" />
        </view>
        <view class="form-row">
          <text class="form-label">手机号</text>
          <input
            v-model="address.phone"
            class="form-input"
            type="number"
            :maxlength="11"
            placeholder="11 位手机号"
          />
        </view>
        <view class="form-row">
          <text class="form-label">省市</text>
          <view class="form-region">
            <input v-model="address.province" class="form-input is-region" placeholder="省" />
            <input v-model="address.city" class="form-input is-region" placeholder="市" />
            <input
              v-model="address.district"
              class="form-input is-region"
              placeholder="区（选填）"
            />
          </view>
        </view>
        <view class="form-row">
          <text class="form-label">详细地址</text>
          <input v-model="address.detail" class="form-input" placeholder="街道、门牌号" />
        </view>
      </view>

      <!-- 提交 -->
      <view class="footer-bar">
        <button class="redeem-btn" :disabled="submitting || gift.stock <= 0" @tap="submitRedeem">
          {{ gift.stock <= 0 ? '已售罄' : `确认兑换（${gift.pointsPrice} 积分）` }}
        </button>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 20rpx 32rpx 180rpx;
  box-sizing: border-box;
}

/* 礼品卡（沿用顾客确认页语言） */
.gift-card {
  display: flex;
  gap: 24rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 24rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
}

.gift-cover {
  width: 200rpx;
  height: 200rpx;
  border-radius: 16rpx;
  flex-shrink: 0;
  background: rgba(210, 194, 232, 0.4);
}

.gift-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  overflow: hidden;
}

.gift-name {
  font-size: 32rpx;
  font-weight: 600;
  color: #2a2a2e;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.gift-desc {
  font-size: 24rpx;
  color: #8a8a92;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.gift-price {
  font-size: 28rpx;
  font-weight: 700;
  color: #6e47b0;
}

.gift-balance {
  font-size: 22rpx;
  color: #8a8a92;
}

/* 表单卡 */
.section-card {
  background: #ffffff;
  border-radius: 24rpx;
  padding: 28rpx 32rpx;
  margin-bottom: 24rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.form-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.form-label {
  width: 140rpx;
  flex-shrink: 0;
  font-size: 26rpx;
  color: #5c5c64;
}

.form-input {
  flex: 1;
  height: 72rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: #f6f5f8;
  font-size: 26rpx;
  color: #2a2a2e;
}

.form-region {
  flex: 1;
  display: flex;
  gap: 12rpx;

  .form-input.is-region {
    min-width: 0;
    padding: 0 12rpx;
  }
}

/* 底部按钮（沿用顾客确认页） */
.footer-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: #f6f5f8;
}

.redeem-btn {
  width: 100%;
  height: 92rpx;
  line-height: 92rpx;
  background: #1c1c22;
  color: #ffffff;
  font-size: 32rpx;
  font-weight: 600;
  border-radius: 46rpx;
  border: none;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;

  &::after {
    border: none;
  }

  &[disabled] {
    background: #e6e6ec;
    color: #ffffff;
  }

  &:active {
    opacity: 0.85;
  }
}

.loading-text,
.empty-text {
  text-align: center;
  padding: 120rpx 0;
  font-size: 26rpx;
  color: #8a8a92;
}
</style>
