<script setup lang="ts">
import type { AdvisorDelivery, AdvisorView } from '@meiliclub/shared'
import { onShow } from '@dcloudio/uni-app'
import { advisorApi } from '@/api/advisor'

definePage({
  style: {
    backgroundColor: '#F6F5F8',
    // 「联系我」插件组件注册（仅 mp-weixin 生效；其他宿主环境由 AdvisorCell 内部
    // #ifdef 兜底二维码）。uni-app 中 usingComponents 属于 style 层级。
    usingComponents: {
      'contact-plugin-cell': 'plugin://contactPlugin/cell',
    },
  },
})

/**
 * 我的专属顾问（advisor-assignment-plan Phase A+B）
 *
 * 语义从「公共顾问列表」改为「分配给我的那一位」：后端按负载均衡分配并保持粘性，
 * 支持限次换人；投递走「联系我」插件（点击拉起加好友）或二维码兜底。
 * 契约见 shared AdvisorView。
 */
const loading = ref(true)
const rotating = ref(false)
const view = ref<AdvisorView | null>(null)

const advisor = computed(() => view.value?.advisor ?? null)
const assignment = computed(() => view.value?.assignment ?? null)
const delivery = computed<AdvisorDelivery | null>(() => view.value?.delivery ?? null)
const rotateRemaining = computed(() => assignment.value?.rotateRemaining ?? 0)

async function load() {
  loading.value = true
  try {
    const res = await advisorApi.get('STAFF_PAGE')
    view.value = res.data ?? null
  } catch (error) {
    console.error('加载专属顾问失败:', error)
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

onShow(() => {
  load()
})

async function rotate() {
  if (rotating.value) return
  if (rotateRemaining.value <= 0) return
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '换一位顾问',
      content: `近 30 天还可更换 ${rotateRemaining.value} 次，确认换一位专属顾问吗？`,
      confirmText: '确认更换',
      success: (r) => resolve(Boolean(r.confirm)),
      fail: () => resolve(false),
    })
  })
  if (!confirmed) return

  rotating.value = true
  uni.showLoading({ title: '正在更换...' })
  try {
    const res = await advisorApi.rotate('STAFF_PAGE')
    view.value = res.data ?? view.value
    uni.showToast({ title: '已为您更换顾问', icon: 'none' })
  } catch (error: any) {
    // 后端错误码：ADVISOR_ROTATE_LIMIT / ADVISOR_POOL_EXHAUSTED / ADVISOR_ROTATE_DISABLED
    const message = error?.message || '更换失败，请稍后再试'
    uni.showToast({ title: message, icon: 'none' })
    // 配额类错误刷新一下视图，让按钮态与服务端一致
    if (String(error?.errorCode ?? '').startsWith('ADVISOR_ROTATE')) load()
  } finally {
    uni.hideLoading()
    rotating.value = false
  }
}

function goService() {
  uni.navigateTo({ url: '/pages/service/index' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar />
    <text class="mc-page-title">我的专属顾问</text>

    <view v-if="loading && !advisor" class="state-tip">
      <text class="state-text">正在为您匹配专属顾问...</text>
    </view>

    <view v-else-if="!advisor" class="state-tip">
      <text class="state-text">暂时无法为您匹配顾问</text>
      <view class="state-action" @tap="goService">
        <text class="state-action-text">先去在线咨询</text>
      </view>
    </view>

    <template v-else>
      <view class="advisor-card">
        <view class="advisor-head">
          <image
            class="advisor-avatar"
            :src="advisor.avatar || '/static/default-avatar.png'"
            mode="aspectFill"
          />
          <view class="advisor-meta">
            <view class="advisor-name-row">
              <text class="advisor-name">{{ advisor.name }}</text>
              <text v-if="advisor.title" class="advisor-title">{{ advisor.title }}</text>
            </view>
            <text class="advisor-sub">一对一为您服务</text>
          </view>
          <view v-if="assignment?.sticky" class="sticky-badge">
            <text class="sticky-text">专属</text>
          </view>
        </view>

        <text v-if="advisor.bio" class="advisor-bio">{{ advisor.bio }}</text>

        <view class="divider" />

        <AdvisorCell :delivery="delivery" :employee-id="advisor.id" @fallback="() => {}" />

        <view class="rotate-row">
          <text
            class="rotate-btn"
            :class="{ disabled: rotateRemaining <= 0 || rotating }"
            @tap="rotate"
          >
            {{ rotateRemaining > 0 ? `换一位顾问（剩 ${rotateRemaining} 次）` : '暂不可更换顾问' }}
          </text>
        </view>
      </view>

      <view class="page-hint">
        <text class="hint-text">
          您的专属顾问长期为您服务；遇到售后或专业问题也可直接咨询在线客服
        </text>
      </view>
    </template>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding: 32rpx 32rpx 60rpx;
  box-sizing: border-box;
}

.state-tip {
  padding: 160rpx 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28rpx;
}

.state-text {
  font-size: 28rpx;
  color: #8a8a92;
}

.state-action {
  padding: 18rpx 44rpx;
  border-radius: 999rpx;
  background: #1c1c22;
}

.state-action-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #ffffff;
}

.advisor-card {
  background: #ffffff;
  border-radius: 28rpx;
  padding: 40rpx 32rpx 32rpx;
  border: 2rpx solid rgba(42, 42, 46, 0.08);
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.advisor-head {
  display: flex;
  align-items: center;
  gap: 24rpx;
}

.advisor-avatar {
  width: 120rpx;
  height: 120rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: rgba(210, 194, 232, 0.4);
}

.advisor-meta {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  overflow: hidden;
}

.advisor-name-row {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
}

.advisor-name {
  font-size: 36rpx;
  font-weight: 700;
  color: #2a2a2e;
}

.advisor-title {
  font-size: 24rpx;
  color: #8a8a92;
}

.advisor-sub {
  font-size: 26rpx;
  color: #6e47b0;
}

.sticky-badge {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: rgba(110, 71, 176, 0.12);
  flex-shrink: 0;
}

.sticky-text {
  font-size: 22rpx;
  font-weight: 700;
  color: #6e47b0;
}

.advisor-bio {
  font-size: 26rpx;
  color: #8a8a92;
  line-height: 1.6;
}

.divider {
  height: 2rpx;
  background: rgba(42, 42, 46, 0.06);
}

.rotate-row {
  display: flex;
  justify-content: center;
  padding-top: 4rpx;
}

.rotate-btn {
  font-size: 24rpx;
  color: #8a8a92;
  padding: 12rpx 24rpx;

  &.disabled {
    opacity: 0.45;
  }
}

.page-hint {
  padding: 32rpx 24rpx 0;
  text-align: center;
}

.hint-text {
  font-size: 24rpx;
  line-height: 1.7;
  color: #5c5c64;
}
</style>
