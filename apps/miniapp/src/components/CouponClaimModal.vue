<script setup lang="ts">
import type { ClaimGrantResult, GrantKind } from '@/api/coupon'
import type { ClaimQueueItem } from '@/utils/coupon-claim'
import { computed, onMounted, ref } from 'vue'
import { couponApi } from '@/api/coupon'
import { formatPrice } from '@/api/mall'
import {
  ackPointsNotice,
  markClaimPopupDismissedToday,
  requestSubscribeOnce,
} from '@/utils/coupon-claim'

/**
 * 领券弹窗（券发放反馈 C2；二期 D2 扩积分到账态）：首页 onShow 拉到待领队列后挂载，逐张展示。
 * - COUPON 领取：claimGrant → toast「已放入券包」→ 成功态停留（REDEEM 出「去使用」），
 *   队列还有下一张时主按钮变「领取下一张」（不自动跳：给 REDEEM 卡「去使用」留驻留时间，
 *   toast 期间自动切卡会废掉这个入口）；tap 时先调订阅消息授权（subscribeTmplId 非空），
 *   授权结果不阻塞不改变领取流程（拒绝/失败静默继续）
 * - POINTS 确认：展示「+N 积分已到账」，「知道了」= displayed 回执 + 出队进下一张
 *   （确认不是拒绝，不落频控；积分项不触发订阅授权，无「先不领」）
 * - 先不领 / ✕ / 点遮罩：当前项回执（券 displayedGrant / 积分 displayedPointsNotice）
 *   + 记当天频控 + 中止本轮队列
 */
interface Props {
  queue: ClaimQueueItem[]
  /** 券到账订阅消息模板 id（null=未配置，不调起订阅授权） */
  subscribeTmplId: string | null
}

const props = defineProps<Props>()
const emit = defineEmits<{
  claimed: []
  close: []
}>()

const KIND_TEXT: Record<GrantKind, string> = {
  REDEEM: '兑换卡',
  STORE_VISIT: '到店券',
}

/** 工作队列：挂载时从 props 复制，推进由组件内部管理（父级 close 时整队清空） */
const queue = ref<ClaimQueueItem[]>([...props.queue])
const current = computed(() => queue.value[0] ?? null)
/** display 展示中 / claimed 已领取成功态（仅 COUPON 有 claimed 态；POINTS 单态直出） */
const stage = ref<'display' | 'claimed'>('display')
const claiming = ref(false)
const claimedInfo = ref<ClaimGrantResult | null>(null)

const hasMore = computed(() => queue.value.length > 1)

/** 卡片左下 kind 标签文案 */
const kindTagText = computed(() => {
  const item = current.value
  if (!item) return ''
  return item.type === 'POINTS' ? '积分通知' : KIND_TEXT[item.grant.kind]
})

function fmtDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 展示回执：券 PENDING→POPPED / 积分 PENDING→DISPLAYED；失败静默（下次进站还会弹） */
function reportDisplayed(item: ClaimQueueItem) {
  if (item.type === 'COUPON') {
    couponApi.displayedGrant(item.grant.grantId).catch(() => {})
  } else {
    couponApi.displayedPointsNotice(item.notice.noticeId).catch(() => {})
  }
}

onMounted(() => {
  if (current.value) reportDisplayed(current.value)
})

/** 立即领取（仅 COUPON）：tap 上下文内同步调起订阅授权 → 成功进成功态停留；失败保持展示态可重试 */
async function handleClaim() {
  const item = current.value
  if (!item || item.type !== 'COUPON' || claiming.value) return
  claiming.value = true
  try {
    // 订阅授权必须在 tap 手势上下文内同步调用（uni.requestSubscribeMessage 在
    // requestSubscribeOnce 内同步执行，此 await 之前无其他异步点）；结果不改变领取流程
    if (props.subscribeTmplId) {
      await requestSubscribeOnce(props.subscribeTmplId)
    }
    const res = await couponApi.claimGrant(item.grant.grantId)
    claimedInfo.value = res.data
    stage.value = 'claimed'
    uni.showToast({ title: '已放入券包', icon: 'success' })
    emit('claimed')
  } catch (error: any) {
    uni.showToast({ title: error?.message || '领取失败，请稍后再试', icon: 'none' })
  } finally {
    claiming.value = false
  }
}

/** 成功态进下一张：移出已领卡 + 展示回执 */
function handleNext() {
  queue.value = queue.value.slice(1)
  if (!current.value) {
    emit('close')
    return
  }
  stage.value = 'display'
  claimedInfo.value = null
  reportDisplayed(current.value)
}

/** 积分「知道了」：知悉回执 + 出队进下一张（确认不落频控；回执失败照常出队） */
function handleAck() {
  const item = current.value
  if (!item || item.type !== 'POINTS') return
  const noticeId = item.notice.noticeId
  couponApi.displayedPointsNotice(noticeId).catch(() => {})
  queue.value = ackPointsNotice(queue.value, noticeId)
  if (!current.value) {
    emit('close')
    return
  }
  stage.value = 'display'
  claimedInfo.value = null
  reportDisplayed(current.value)
}

/** 完成/去使用后收尾：清队列 + 通知父级关闭 */
function finish() {
  queue.value = []
  emit('close')
}

/** REDEEM 卡领取后去使用：跳现有兑换页并收尾 */
function goRedeem() {
  const token = claimedInfo.value?.couponToken
  if (!token) return
  finish()
  uni.navigateTo({ url: `/pages/coupon/redeem?token=${token}` })
}

/**
 * 先不领 / ✕ / 遮罩：当前项回执兜底 + 记当天频控 + 中止本轮队列（对 POINTS 同样成立：
 * ✕ 关闭积分卡 = 知悉 + 今天不再自动弹）
 */
function handleDismiss() {
  const item = current.value
  if (item) reportDisplayed(item)
  markClaimPopupDismissedToday()
  finish()
}
</script>

<template>
  <view class="claim-mask" @tap="handleDismiss">
    <view class="claim-wrapper" @tap.stop>
      <view class="claim-container">
        <template v-if="current">
          <!-- 卡面主视觉：券封面图或品牌渐变兜底（积分卡走渐变兜底） -->
          <view class="claim-visual">
            <image
              v-if="current.type === 'COUPON' && current.grant.coverImage"
              class="claim-cover"
              :src="current.grant.coverImage"
              mode="aspectFill"
            />
            <view v-else class="claim-visual-fallback">
              <text class="claim-visual-wordmark">
                {{ current.type === 'POINTS' ? '积分到账' : '专属好礼' }}
              </text>
            </view>
            <view class="claim-kind-tag">
              <text class="claim-kind-tag-text">{{ kindTagText }}</text>
            </view>
            <view class="claim-close" @tap="handleDismiss">
              <text class="claim-close-icon">✕</text>
            </view>
          </view>

          <!-- 信息体：券（展示/已领取两态）与积分到账确认（单态） -->
          <view class="claim-body">
            <template v-if="current.type === 'COUPON'">
              <template v-if="stage === 'display'">
                <text class="claim-name">{{ current.grant.templateName }}</text>
                <text v-if="current.grant.productName" class="claim-product">{{
                  current.grant.productName
                }}</text>
                <view class="claim-price-row">
                  <text class="claim-price">¥{{ formatPrice(current.grant.displayPriceFen) }}</text>
                  <text class="claim-price-label">券面价值</text>
                </view>
                <text class="claim-expire">{{ fmtDate(current.grant.expireAt) }} 前有效</text>

                <view class="claim-actions">
                  <view
                    class="claim-btn-primary"
                    :class="{ disabled: claiming }"
                    @tap="handleClaim"
                  >
                    <text class="claim-btn-primary-text">{{
                      claiming ? '领取中…' : '立即领取'
                    }}</text>
                  </view>
                  <view class="claim-btn-secondary" @tap="handleDismiss">
                    <text class="claim-btn-secondary-text">先不领</text>
                  </view>
                </view>
              </template>

              <template v-else>
                <text class="claim-name">已放入券包</text>
                <text class="claim-product">{{ current.grant.templateName }}</text>

                <view class="claim-actions">
                  <view
                    v-if="current.grant.kind === 'REDEEM' && claimedInfo?.couponToken"
                    class="claim-btn-use"
                    @tap="goRedeem"
                  >
                    <text class="claim-btn-use-text">去使用</text>
                  </view>
                  <view class="claim-btn-primary" @tap="hasMore ? handleNext() : finish()">
                    <text class="claim-btn-primary-text">{{
                      hasMore ? '领取下一张' : '完成'
                    }}</text>
                  </view>
                </view>
              </template>
            </template>

            <template v-else>
              <!-- 积分到账确认：「知道了」= displayed 回执 + 出队（无去使用/无先不领） -->
              <text class="claim-name">+{{ current.notice.delta }} 积分已到账</text>
              <text v-if="current.notice.reason" class="claim-product">{{
                current.notice.reason
              }}</text>

              <view class="claim-actions">
                <view class="claim-btn-primary" @tap="handleAck">
                  <text class="claim-btn-primary-text">知道了</text>
                </view>
              </view>
            </template>
          </view>
        </template>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
/* 遮罩：NewsPopup 范式 */
.claim-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
}

.claim-wrapper {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 0 32rpx;
}

.claim-container {
  width: 600rpx;
  max-width: 85vw;
  background: rgba(255, 255, 255, 0.98);
  border-radius: 24rpx;
  overflow: hidden;
  position: relative;
  box-shadow: 0 8rpx 32rpx rgba(0, 0, 0, 0.15);
  animation: claim-fade-in 0.25s ease;
}

@keyframes claim-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* 券面主视觉：封面或 lilac 渐变兜底（今日为你卡材质） */
.claim-visual {
  position: relative;
  width: 100%;
  height: 300rpx;
}

.claim-cover {
  width: 100%;
  height: 100%;
}

.claim-visual-fallback {
  width: 100%;
  height: 100%;
  background: linear-gradient(180deg, #f7f4f8, #efebf3);
  display: flex;
  align-items: center;
  justify-content: center;
}

.claim-visual-wordmark {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 44rpx;
  font-weight: 700;
  letter-spacing: 8rpx;
  color: #6e47b0;
}

/* kind 标签：白底 pill 压在主视觉左下（同 staff-title 材质） */
.claim-kind-tag {
  position: absolute;
  left: 24rpx;
  bottom: 20rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.8);
  border-radius: 999rpx;
  padding: 4rpx 18rpx;
}

.claim-kind-tag-text {
  font-size: 20rpx;
  font-weight: 600;
  color: #6e47b0;
}

.claim-close {
  position: absolute;
  top: 16rpx;
  right: 16rpx;
  width: 48rpx;
  height: 48rpx;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
}

.claim-close-icon {
  color: #ffffff;
  font-size: 26rpx;
}

/* 券信息体 */
.claim-body {
  padding: 30rpx 32rpx 32rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.claim-name {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 36rpx;
  font-weight: 700;
  color: #2a2a2e;
  line-height: 1.4;
  text-align: center;
}

.claim-product {
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #5c5c64;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.claim-price-row {
  margin-top: 18rpx;
  display: flex;
  align-items: baseline;
  gap: 10rpx;
}

.claim-price {
  font-family: Georgia, 'Noto Serif SC', 'Songti SC', 'STSong', serif;
  font-size: 44rpx;
  font-weight: 700;
  color: #6e47b0;
}

.claim-price-label {
  font-size: 22rpx;
  color: #8a8a92;
}

.claim-expire {
  margin-top: 10rpx;
  font-size: 20rpx;
  color: #b0a89d;
}

/* 按钮区：主按钮紫渐变（同券包 redeem-btn），副按钮弱化 */
.claim-actions {
  margin-top: 30rpx;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.claim-btn-primary {
  width: 100%;
  height: 80rpx;
  border-radius: 16rpx;
  background: linear-gradient(135deg, #6e47b0 0%, #8b64c4 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }

  &.disabled {
    opacity: 0.6;
  }
}

.claim-btn-primary-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #ffffff;
}

/* 去使用：白底紫字描边（次按钮） */
.claim-btn-use {
  width: 100%;
  height: 80rpx;
  border-radius: 16rpx;
  background: #efe8f7;
  border: 1rpx solid rgba(210, 194, 232, 0.8);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }
}

.claim-btn-use-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #57368e;
}

.claim-btn-secondary {
  padding: 8rpx 0;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.6;
  }
}

.claim-btn-secondary-text {
  font-size: 24rpx;
  color: #8a8a92;
}
</style>
