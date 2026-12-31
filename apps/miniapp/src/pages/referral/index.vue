<script setup lang="ts">
import type { ReferralItem, ReferralOverview } from '@/api/referral'
import { onShareAppMessage, onShow } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { referralApi } from '@/api/referral'
import { buildSharePath } from '@/utils/referral'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const isLoggedIn = ref(false)
const overview = ref<ReferralOverview | null>(null)
const list = ref<ReferralItem[]>([])
const loading = ref(true)
const rulesOpen = ref(false)

const STATUS_TEXT: Record<string, string> = {
  BOUND: '待首单',
  COMPLETED: '已完成',
  REJECTED: '不计奖',
}

/** 奖励描述组合：积分与兑换卡并存时拼接（跟随策略配置，未配置回落通用文案） */
const refereeRewardText = computed(() => {
  const o = overview.value
  if (!o) return ''
  const parts: string[] = []
  if (o.rewardForReferee) parts.push(`${o.rewardForReferee} 积分`)
  if (o.couponRewardForReferee) parts.push('新人兑换卡')
  return parts.join(' + ')
})

const referrerRewardText = computed(() => {
  const o = overview.value
  if (!o) return ''
  const parts: string[] = []
  if (o.rewardForReferrer) parts.push(`${o.rewardForReferrer} 积分`)
  if (o.couponRewardForReferrer) parts.push('兑换卡')
  return parts.join(' + ')
})

/** 我（推荐人）单次奖励的短文案：+500 / +500 积分 · 兑换卡 / 兑换卡 */
const referrerRewardShortText = computed(() => {
  const o = overview.value
  if (!o) return ''
  const parts: string[] = []
  if (o.rewardForReferrer) parts.push(`+${o.rewardForReferrer} 积分`)
  if (o.couponRewardForReferrer) parts.push('兑换卡')
  return parts.join(' · ')
})

/** 规则一句话文案：金额跟随策略配置，未配置时用通用口径 */
const ruleLine = computed(() => {
  const o = overview.value
  if (!o) return ''
  const cap = o.monthlyCap ? `每位会员每月最多 ${o.monthlyCap} 位好友计入奖励。` : ''
  const refereeText = refereeRewardText.value
  const referrerText = referrerRewardText.value
  if (refereeText && referrerText) {
    return `好友通过你的分享进入并完成首单：你得 ${referrerText}，好友得 ${refereeText}，完成后立即到账。${cap}`
  }
  return `好友通过你的分享进入并完成首单后，双方均可获得奖励，完成后立即到账。${cap}`
})

const latestDate = computed(() => {
  const iso = overview.value?.latestCompleted?.rewardedAt
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getMonth() + 1}-${d.getDate()}`
})

function fmtDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getMonth() + 1}-${d.getDate()}`
}

async function load() {
  isLoggedIn.value = !!uni.getStorageSync('token')
  if (!isLoggedIn.value) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const [overviewRes, listRes] = await Promise.all([
      referralApi.getOverview(),
      referralApi.getMyReferrals(),
    ])
    overview.value = overviewRes.data
    list.value = listRes.data || []
  } catch (error: any) {
    console.error('推荐数据加载失败:', error)
  } finally {
    loading.value = false
  }
}

onShow(load)

function goLogin() {
  uni.navigateTo({ url: '/pages/login' })
}

// 发给好友（button open-type="share" 触发）
onShareAppMessage(async () => {
  const path = await buildSharePath('/pages/mall/index')
  const rewardText = refereeRewardText.value
  return {
    title: rewardText
      ? `我邀你加入罗丽芬美丽俱乐部，好友专享 ${rewardText}`
      : '我邀你加入罗丽芬美丽俱乐部',
    path,
  }
})
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">推荐有礼</text>

    <template v-if="!isLoggedIn">
      <view class="empty-block">
        <text class="empty-title">登录后查看我的推荐</text>
        <text class="empty-sub">邀请好友加入，完成首单双方都能得积分奖励</text>
        <view class="primary-btn" @tap="goLogin">
          <text class="primary-btn-text">去登录</text>
        </view>
      </view>
    </template>

    <template v-else>
      <!-- 最近到账通知 -->
      <view v-if="overview?.latestCompleted" class="notice-card">
        <text class="notice-title"
          >你邀请的好友
          {{ overview.latestCompleted.refereeNickname || '（微信用户）' }} 完成了首单</text
        >
        <text v-if="refereeRewardText" class="notice-sub"
          >好友同时获得 {{ refereeRewardText }}</text
        >
        <text v-if="referrerRewardShortText" class="notice-amount">{{
          referrerRewardShortText
        }}</text>
        <text v-if="latestDate" class="notice-time">已到账 · {{ latestDate }}</text>
      </view>

      <!-- 分享卡片预览 -->
      <view class="share-preview">
        <view class="share-head">
          <text class="share-brand">罗丽芬美丽俱乐部</text>
          <text class="share-tag">分享卡片预览</text>
        </view>
        <view class="share-body">
          <text class="share-title">我邀你加入美丽俱乐部</text>
          <text v-if="refereeRewardText" class="share-sub">好友专享 · {{ refereeRewardText }}</text>
        </view>
      </view>

      <!-- 一句话规则 -->
      <text class="rule-line">{{ ruleLine }}</text>

      <!-- 我的推荐 -->
      <view class="section-head">
        <text class="section-title">我的推荐</text>
        <text v-if="overview" class="section-count">{{ overview.stats.total }} 人</text>
      </view>
      <view class="ref-card">
        <view v-if="loading" class="loading-text">加载中...</view>
        <view v-else-if="list.length === 0" class="empty-text">还没有好友通过你的分享加入</view>
        <view v-else class="ref-list">
          <view v-for="item in list" :key="item.id" class="ref-row">
            <image
              class="ref-ava"
              :src="item.referee.avatar || '/static/default-avatar.png'"
              mode="aspectFill"
            />
            <view class="ref-info">
              <text class="ref-name">{{ item.referee.nickname }}</text>
              <text class="ref-meta">
                {{ fmtDate(item.createdAt) }} 通过分享进入
                <template v-if="item.status === 'COMPLETED'"> · 首单已完成</template>
                <template v-else-if="item.status === 'BOUND'"> · 还没下单</template>
                <template v-else-if="item.rejectReason">
                  · {{ item.rejectReason }}，不计奖</template
                >
              </text>
            </view>
            <text v-if="item.status === 'COMPLETED' && referrerRewardShortText" class="ref-reward">
              {{ referrerRewardShortText }}
            </text>
            <text v-else-if="item.status !== 'COMPLETED'" class="ref-wait">{{
              STATUS_TEXT[item.status] || item.status
            }}</text>
          </view>
        </view>
      </view>

      <!-- 活动规则 -->
      <view class="rules-card">
        <view class="rules-head" @tap="rulesOpen = !rulesOpen">
          <text class="rules-title">活动规则</text>
          <text class="rules-arrow">{{ rulesOpen ? '收起' : '展开' }}</text>
        </view>
        <view v-if="rulesOpen" class="rules-body">
          <text class="rule-item"
            >1.
            好友通过你的分享进入并完成首笔订单后，双方按活动配置获得积分或兑换卡奖励，完成后立即到账（兑换卡在「我的兑换卡」查看）。</text
          >
          <text v-if="overview?.monthlyCap" class="rule-item"
            >2. 每位会员每月最多 {{ overview.monthlyCap }} 位好友计入奖励。</text
          >
          <text class="rule-item">3. 同一手机号、同一收货人或收货地址的订单只计一次。</text>
          <text class="rule-item">4. 本活动仅限新客参与；订单完成前退款的订单不触发奖励。</text>
          <text class="rule-item">5. 奖励条件是好友完成首单，与是否点击分享链接无关。</text>
        </view>
      </view>

      <!-- 底部分享按钮 -->
      <view class="bottom-bar">
        <button class="share-btn" open-type="share">发给好友</button>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 20rpx 32rpx 200rpx;
  box-sizing: border-box;
}

/* 未登录 */
.empty-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  background: #ffffff;
  border-radius: 24rpx;
  padding: 80rpx 40rpx;
  margin-top: 40rpx;
}
.empty-title {
  font-size: 32rpx;
  font-weight: 700;
  color: $mc-ink;
}
.empty-sub {
  font-size: 24rpx;
  color: $mc-mute;
  text-align: center;
}

/* 到账通知卡（品牌紫渐变，与积分余额卡统一） */
.notice-card {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  background: linear-gradient(135deg, $mc-purple 0%, $mc-purple-light 100%);
  border-radius: 24rpx;
  padding: 40rpx 36rpx;
  margin-bottom: 24rpx;
}
.notice-title {
  font-size: 30rpx;
  font-weight: 600;
  color: $mc-paper;
  line-height: 1.4;
}
.notice-sub {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.8);
}
.notice-amount {
  font-size: 56rpx;
  font-weight: 700;
  color: $mc-lime-soft;
  line-height: 1.1;
  margin-top: 8rpx;
}
.notice-time {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.8);
}

/* 分享卡片预览 */
.share-preview {
  background: $mc-paper;
  border-radius: 24rpx;
  overflow: hidden;
  margin-bottom: 20rpx;
}
.share-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 24rpx;
}
.share-brand {
  font-size: 24rpx;
  color: $mc-ink-2;
}
.share-tag {
  font-size: 24rpx;
  color: $mc-mute;
}
.share-body {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 28rpx 24rpx 32rpx;
  background: linear-gradient(135deg, $mc-purple 0%, $mc-purple-light 100%);
}
.share-title {
  font-size: 32rpx;
  font-weight: 700;
  color: $mc-paper;
}
.share-sub {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.85);
}

/* 规则一句话 */
.rule-line {
  display: block;
  font-size: 24rpx;
  line-height: 1.65;
  color: $mc-ink-2;
  padding: 0 8rpx;
  margin-bottom: 28rpx;
}

/* 我的推荐 */
.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}
.section-title {
  font-size: 30rpx;
  font-weight: 700;
  color: $mc-ink;
}
.section-count {
  font-size: 24rpx;
  color: $mc-ink-2;
}
.ref-card {
  background: $mc-paper;
  border-radius: 24rpx;
  padding: 8rpx 28rpx;
  margin-bottom: 24rpx;
}
.loading-text,
.empty-text {
  padding: 48rpx 0;
  text-align: center;
  font-size: 24rpx;
  color: $mc-mute;
}
.ref-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 22rpx 0;
}
.ref-row + .ref-row {
  border-top: 1rpx solid $mc-rule;
}
.ref-ava {
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  background: $mc-surface-soft;
  flex-shrink: 0;
}
.ref-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.ref-name {
  font-size: 28rpx;
  font-weight: 600;
  color: $mc-ink;
}
.ref-meta {
  font-size: 24rpx;
  color: $mc-ink-2;
}
.ref-reward {
  font-size: 26rpx;
  font-weight: 700;
  color: $mc-purple-deep;
}
.ref-wait {
  font-size: 24rpx;
  color: $mc-ink-2;
}

/* 活动规则 */
.rules-card {
  background: $mc-paper;
  border-radius: 24rpx;
  padding: 24rpx 28rpx;
}
.rules-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.rules-title {
  font-size: 26rpx;
  color: $mc-ink-2;
  font-weight: 600;
}
.rules-arrow {
  font-size: 24rpx;
  color: $mc-mute;
}
.rules-body {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  margin-top: 16rpx;
}
.rule-item {
  font-size: 24rpx;
  line-height: 1.7;
  color: $mc-ink-2;
}

/* 底部分享按钮 */
.bottom-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(246, 245, 248, 0.96);
}
.share-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  text-align: center;
  background: $mc-cta;
  border-radius: 44rpx;
  border: none;
  font-size: 30rpx;
  font-weight: 700;
  color: $mc-paper;
}
.share-btn::after {
  border: none;
}

.primary-btn {
  margin-top: 16rpx;
  padding: 20rpx 80rpx;
  background: $mc-cta;
  border-radius: 44rpx;
}
.primary-btn-text {
  font-size: 28rpx;
  font-weight: 600;
  color: $mc-paper;
}
</style>
