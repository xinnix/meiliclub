<script setup lang="ts">
import type { AdvisorView } from '@meiliclub/shared'
import type {
  ExternalOrderListResult,
  ExternalOrderRedeemResult,
  ExternalOrderRow,
} from '@/api/external-order'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { advisorApi } from '@/api/advisor'
import { authApi } from '@/api/auth'
import { externalOrderApi } from '@/api/external-order'
import AdvisorCell from '@/components/AdvisorCell.vue'
import AppNavBar from '@/components/AppNavBar.vue'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#FBF7F4',
    // 「联系我」插件组件注册（核销成功卡双模投递；uni-app 中属 style 层级）
    usingComponents: {
      'contact-plugin-cell': 'plugin://contactPlugin/cell',
    },
  },
})

const orderNo = ref('')
const submitting = ref(false)
const redeemResult = ref<ExternalOrderRedeemResult | null>(null)

// 我的核销记录
const records = ref<ExternalOrderRow[]>([])
const page = ref(1)
const totalPages = ref(1)
const loadingRecords = ref(false)

const canSubmit = computed(() => orderNo.value.trim().length >= 6)

const totalPaidYuan = computed(() => {
  if (!redeemResult.value) return '0.00'
  const fen = redeemResult.value.orders.reduce((s, o) => s + o.paidAmountFen, 0)
  return (fen / 100).toFixed(2)
})

onShow(() => {
  reloadRecords()
})

// ─── 带参小程序码渠道归因（包裹卡物料 scene=c=<campaign>）──────
const STORAGE_WX_CHANNEL = 'wx_channel'
const activeChannel = ref('')

onLoad((options: any) => {
  // scene 为 URL 编码的 k=v&k=v；也兼容普通分享链接的 ?channel= 查询参数
  const rawScene = options?.scene ? decodeURIComponent(options.scene) : ''
  const sceneChannel = rawScene.split('&').reduce<string | null>((found, kv) => {
    const [k, v] = kv.split('=')
    return !found && k === 'c' && v ? v : found
  }, null)
  const stored = uni.getStorageSync(STORAGE_WX_CHANNEL)
  activeChannel.value = String(sceneChannel || options?.channel || stored || '')
  if (activeChannel.value) {
    uni.setStorageSync(STORAGE_WX_CHANNEL, activeChannel.value)
  }
})

function reloadRecords() {
  page.value = 1
  records.value = []
  loadRecords()
}

async function loadRecords() {
  if (loadingRecords.value) return
  loadingRecords.value = true
  try {
    const res = (await externalOrderApi.listMine({
      page: page.value,
      limit: 10,
    })) as unknown as ExternalOrderListResult
    records.value = page.value === 1 ? res.rows : [...records.value, ...res.rows]
    totalPages.value = Math.max(1, Math.ceil(res.total / res.limit))
  } catch (error) {
    console.error('加载核销记录失败:', error)
    uni.showToast({ title: '记录加载失败', icon: 'none' })
  } finally {
    loadingRecords.value = false
  }
}

function loadMoreRecords() {
  if (page.value < totalPages.value) {
    page.value += 1
    loadRecords()
  }
}

// ─── 专属顾问加粉引导（advisor-assignment-plan：分配式，非列表首位）────
// 旧实现 `.find(e => e.qrUrl)` 取公开列表首位（sort 全 0 时永远同一个人，且不是「分配」）
const advisorView = ref<AdvisorView | null>(null)
const advisor = computed(() => advisorView.value?.advisor ?? null)

async function loadAdvisor() {
  try {
    const res = await advisorApi.get('REDEEM')
    advisorView.value = res.data ?? null
  } catch {
    // 分配失败则整卡不渲染（不阻断核销主流程）
    advisorView.value = null
  }
}

async function submitRedeem() {
  const no = orderNo.value.trim()
  if (submitting.value || no.length < 6) return
  if (!uni.getStorageSync('token')) {
    uni.showToast({ title: '请先登录', icon: 'none' })
    setTimeout(() => uni.navigateTo({ url: '/pages/login' }), 600)
    return
  }
  submitting.value = true
  try {
    const res = await externalOrderApi.redeem(no, activeChannel.value || undefined)
    redeemResult.value = res.data ?? res
    orderNo.value = ''
    if (!advisor.value) loadAdvisor()
    reloadRecords()
  } catch (error: any) {
    console.error('核销失败:', error)
    const msg = String(error?.message || '')
    if (msg.includes('Unauthorized') || msg.includes('未登录')) {
      uni.showToast({ title: '登录已过期，请重新登录', icon: 'none' })
      setTimeout(() => uni.navigateTo({ url: '/pages/login' }), 600)
      return
    }
    uni.showToast({ title: error?.message || '核销失败，请确认订单号', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function formatPrice(fen: number): string {
  return (fen / 100).toFixed(2)
}

function formatTime(v: string): string {
  return new Date(v).toLocaleString('zh-CN', { hour12: false })
}

// ─── 手机号授权引导（核销成功后补全身份，OneID 归并用）──────
const phoneBound = ref(Boolean(uni.getStorageSync('userInfo')?.phone))

async function onBindPhone(event: any) {
  if (event.detail.errMsg !== 'getPhoneNumber:ok') {
    uni.showToast({ title: '已取消授权', icon: 'none' })
    return
  }
  try {
    const res = await authApi.bindPhone(event.detail.code)
    const phone = res.data?.phoneNumber
    if (phone) {
      phoneBound.value = true
      const userInfo = uni.getStorageSync('userInfo') || {}
      userInfo.phone = phone
      uni.setStorageSync('userInfo', userInfo)
      uni.showToast({ title: '绑定成功', icon: 'success' })
    } else {
      throw new Error('未获取到手机号')
    }
  } catch (error: any) {
    console.error('手机号绑定失败:', error)
    uni.showToast({ title: error?.message || '绑定失败', icon: 'none' })
  }
}

function goPoints() {
  // points/index 非 tabBar 页：switchTab 会静默失败（同 order/result 真机 F.1 坑），且扫码直达时栈仅 1 层，须用 navigateTo 并带兜底
  uni.navigateTo({ url: '/pages/points/index', fail: () => uni.reLaunch({ url: '/pages/index' }) })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar title="导入抖音订单" />

    <!-- 核销入口 -->
    <view class="card redeem-card">
      <text class="card-title">输入抖音订单号，领取积分</text>
      <text class="card-sub"> 打开抖音 App → 我的 → 订单 → 订单详情，复制订单号粘贴到下方 </text>
      <view class="input-row">
        <input
          v-model="orderNo"
          class="order-input"
          type="text"
          placeholder="粘贴抖音订单号"
          placeholder-class="order-input-placeholder"
          :maxlength="64"
        />
      </view>
      <!-- view 按钮跟随项目惯例（原生 button 的 disabled 切换在小程序端不可靠） -->
      <view
        class="submit-btn"
        :class="{ 'btn-disabled': !canSubmit || submitting }"
        @tap="submitRedeem"
      >
        <text>{{ submitting ? '核销中…' : '核销并领取积分' }}</text>
      </view>
    </view>

    <!-- 核销成功结果 -->
    <view v-if="redeemResult" class="card result-card">
      <view class="result-head">
        <text class="result-title">核销成功</text>
        <text class="result-points">+{{ redeemResult.pointsAwarded }} 积分</text>
      </view>
      <text class="result-sub">
        共 {{ redeemResult.matchedCount }} 件商品，实付 ¥{{ totalPaidYuan }}
      </text>
      <text v-if="activeChannel" class="result-channel"> 来源：{{ activeChannel }} </text>
      <view v-for="o in redeemResult.orders" :key="o.externalOrderNo" class="result-item">
        <text class="result-item-name">{{ o.skuName || '商品' }}</text>
        <text class="result-item-points">+{{ o.pointsAwarded }}</text>
      </view>
      <view class="result-actions">
        <view class="ghost-btn" @tap="goPoints">
          <text class="ghost-btn-text">去查看积分</text>
        </view>
      </view>
    </view>

    <!-- 专属顾问加粉引（核销成功后展示；分配式单卡 + 插件/二维码双模投递） -->
    <view v-if="redeemResult && advisor" class="card advisor-card">
      <text class="card-title">您的专属顾问</text>
      <text class="card-sub">一对一服务，有任何问题随时联系 TA</text>
      <view class="advisor-row">
        <image
          class="advisor-avatar"
          :src="advisor.avatar || '/static/default-avatar.png'"
          mode="aspectFill"
        />
        <view class="advisor-info">
          <text class="advisor-name">{{ advisor.name }}</text>
          <text v-if="advisor.title" class="advisor-title">{{ advisor.title }}</text>
        </view>
      </view>
      <AdvisorCell
        :delivery="advisorView?.delivery ?? null"
        :employee-id="advisor.id"
        @fallback="() => {}"
      />
    </view>

    <!-- 手机号授权引导（核销成功后展示一次） -->
    <view v-if="redeemResult && !phoneBound" class="card phone-card">
      <text class="card-title">绑定手机号，会员权益同步</text>
      <text class="card-sub">绑定后您的抖音订单与会员积分将自动关联</text>
      <button class="submit-btn phone-btn" open-type="getPhoneNumber" @getphonenumber="onBindPhone">
        一键绑定手机号
      </button>
    </view>

    <!-- 我的核销记录 -->
    <view class="records-section">
      <text class="section-title">我的核销记录</text>
      <view v-if="records.length === 0" class="records-empty">
        <text class="text-sm text-on-surface-variant">暂无记录，快去核销抖音订单吧</text>
      </view>
      <view v-else>
        <view v-for="r in records" :key="r.id" class="card record-card">
          <view class="record-head">
            <text class="record-no">{{ r.parentExternalOrderNo }}</text>
            <text class="record-points">+{{ r.pointsAwarded }}</text>
          </view>
          <text class="record-sku">{{ r.skuName || '商品' }} ×{{ r.quantity }}</text>
          <view class="record-foot">
            <text class="record-amount">¥{{ formatPrice(r.paidAmountFen) }}</text>
            <text class="record-time">{{ formatTime(r.redeemedAt) }}</text>
          </view>
        </view>
        <view v-if="page < totalPages" class="py-4 text-center" @tap="loadMoreRecords">
          <text class="text-sm text-on-surface-variant">
            {{ loadingRecords ? '加载中...' : '加载更多' }}
          </text>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #fbf7f4;
  padding-bottom: 60rpx;
}

.card {
  margin: 20rpx 24rpx 0;
  padding: 28rpx 28rpx;
  background: #ffffff;
  border: 1rpx solid rgba(43, 34, 38, 0.08);
  border-radius: 20rpx;
}

.card-title {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: #2b2226;
}

.card-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #9a8f92;
}

.input-row {
  margin-top: 24rpx;
}

.order-input {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  box-sizing: border-box;
  padding: 0 24rpx;
  font-size: 28rpx;
  color: #2b2226;
  background: rgba(43, 34, 38, 0.04);
  border-radius: 14rpx;
}

.order-input-placeholder {
  color: #6d5c5e;
}

.submit-btn {
  margin-top: 24rpx;
  width: 100%;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
  background: #8e4553;
  border-radius: 44rpx;

  &:active {
    opacity: 0.85;
  }

  /* phone-btn 为原生 button（open-type 授权要求），需去掉默认边框 */
  &::after {
    border: none;
  }
}

.btn-disabled {
  opacity: 0.45;
}

.phone-btn {
  background: rgba(142, 69, 83, 0.12);
  color: #8e4553;
}

/* 专属顾问加粉引导 */
.advisor-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-top: 20rpx;
  margin-bottom: 24rpx;
  padding: 20rpx;
  background: rgba(233, 208, 203, 0.25);
  border-radius: 16rpx;
}

.advisor-avatar {
  width: 88rpx;
  height: 88rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: rgba(233, 208, 203, 0.4);
}

.advisor-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  overflow: hidden;
}

.advisor-name {
  font-size: 28rpx;
  font-weight: 700;
  color: #2b2226;
}

.advisor-title {
  font-size: 22rpx;
  color: #9a8f92;
}

.result-card {
  border-color: rgba(142, 69, 83, 0.35);
}

.result-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.result-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #8e4553;
}

.result-points {
  font-size: 36rpx;
  font-weight: 700;
  color: #8e4553;
}

.result-sub {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #9a8f92;
}

.result-channel {
  display: inline-block;
  margin-top: 10rpx;
  padding: 4rpx 16rpx;
  font-size: 20rpx;
  color: #8e4553;
  background: rgba(233, 208, 203, 0.35);
  border-radius: 16rpx;
}

.result-item {
  display: flex;
  justify-content: space-between;
  margin-top: 18rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid rgba(43, 34, 38, 0.06);
}

.result-item-name {
  flex: 1;
  min-width: 0;
  word-break: break-all;
  font-size: 26rpx;
  line-height: 1.5;
  color: #2b2226;
}

.result-item-points {
  flex-shrink: 0;
  font-size: 26rpx;
  font-weight: 700;
  color: #8e4553;
}

.result-actions {
  margin-top: 24rpx;
  display: flex;
  justify-content: flex-end;
}

.ghost-btn {
  padding: 12rpx 32rpx;
  border: 1rpx solid rgba(142, 69, 83, 0.4);
  border-radius: 32rpx;
}

.ghost-btn-text {
  font-size: 24rpx;
  color: #8e4553;
}

.records-section {
  margin: 36rpx 24rpx 0;
}

.section-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #2b2226;
}

.records-empty {
  margin-top: 24rpx;
  text-align: center;
  padding: 40rpx 0;
}

.record-card {
  padding: 24rpx 28rpx;
}

.record-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.record-no {
  font-size: 22rpx;
  color: #9a8f92;
}

.record-points {
  font-size: 28rpx;
  font-weight: 700;
  color: #8e4553;
}

.record-sku {
  display: block;
  margin-top: 10rpx;
  font-size: 26rpx;
  color: #2b2226;
}

.record-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 12rpx;
}

.record-amount {
  font-size: 24rpx;
  color: #2b2226;
  font-weight: 600;
}

.record-time {
  font-size: 22rpx;
  color: #6d5c5e;
}
</style>
