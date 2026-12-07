<script setup lang="ts">
import { ref } from 'vue'
import AppNavBar from '@/components/AppNavBar.vue'
import { bindDemoStore, DEMO_STORES, DEMO_TICKETS } from '@/mock/demo'

/**
 * 领券选门店（演示 s-store；A-P3 前为 mock 旅程）。
 * 两张报告联动的到店券 + 门店列表（距离/美容师数/单选）→ 领取并绑定门店。
 * 数据源 src/mock/demo.ts；A-P3 渠道接口落地后替换。
 */
definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const tickets = DEMO_TICKETS
const stores = DEMO_STORES
const selectedId = ref(DEMO_STORES[0]?.id ?? '')

const selected = () => stores.find((s) => s.id === selectedId.value) ?? stores[0]

function choose(id: string) {
  selectedId.value = id
}

function claimAndBind() {
  const store = selected()
  if (!store) return
  bindDemoStore(store)
  uni.showToast({ title: '已领取，绑定门店成功', icon: 'success' })
  setTimeout(() => {
    uni.redirectTo({ url: '/pages/store/bound' })
  }, 600)
}

function fakeSearch() {
  uni.showToast({ title: '演示：门店搜索即将上线', icon: 'none' })
}

function mockTap() {
  uni.showToast({ title: '演示：券将在 A-P3 上线后发放', icon: 'none' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar title="领取到店券" />
    <view class="content">
      <!-- 两张券（演示 ticket：服务券 lilac / 小样券 lime-soft） -->
      <view class="ticket lilac" @tap="mockTap">
        <view class="ticket-main">
          <text class="ticket-name">{{ tickets.service.name }}</text>
          <text class="ticket-spec">{{ tickets.service.spec }}</text>
        </view>
        <view class="ticket-perf" />
        <text class="ticket-val serif-display">{{ tickets.service.valueText }}</text>
      </view>
      <view class="ticket lime" @tap="mockTap">
        <view class="ticket-main">
          <text class="ticket-name">{{ tickets.sample.name }}</text>
          <text class="ticket-spec">{{ tickets.sample.spec }}</text>
        </view>
        <view class="ticket-perf" />
        <text class="ticket-val serif-display">{{ tickets.sample.valueText }}</text>
      </view>

      <!-- 门店选择 -->
      <view class="find">
        <text class="find-title">选择门店</text>
        <text class="find-loc">定位：杭州 · 滨江</text>
      </view>
      <view class="search" @tap="fakeSearch">
        <view class="search-icon" />
        <text class="search-ph">搜索门店或商场</text>
      </view>
      <view class="stores">
        <view
          v-for="s in stores"
          :key="s.id"
          class="store"
          :class="{ on: s.id === selectedId }"
          @tap="choose(s.id)"
        >
          <view class="rd" />
          <view class="store-main">
            <text class="store-name">{{ s.name }}</text>
            <text class="store-addr">{{ s.address }} · {{ s.openUntil }}</text>
          </view>
          <view class="store-side">
            <text class="store-dist">{{ s.distanceText }}</text>
            <text class="store-staff">美容师 {{ s.staffCount }} 位</text>
          </view>
        </view>
      </view>
      <text class="footnote">领取后这家门店就是你的「专属门店」，之后的订单与售后由门店协助。</text>
    </view>

    <!-- 底部主按钮（黑 pill，一屏一个） -->
    <view class="bottom-bar">
      <view class="pay-btn" @tap="claimAndBind">
        <text class="pay-btn-text">领取并绑定门店</text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding-bottom: 180rpx;
}

.content {
  padding: 8rpx 32rpx 0;
}

/* 券（演示 ticket） */
.ticket {
  position: relative;
  display: flex;
  align-items: center;
  gap: 24rpx;
  padding: 32rpx;
  border-radius: 36rpx;
  margin-bottom: 20rpx;
  overflow: hidden;

  transition: transform 0.2s ease;

  &:active {
    transform: scale(0.98);
  }

  &.lilac {
    background: #efe8f7;
    border: 1rpx solid rgba(210, 194, 232, 0.6);
  }

  &.lime {
    background: #e8edc8;
    border: 1rpx solid rgba(163, 178, 82, 0.5);
  }
}

.ticket-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.ticket-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.ticket-spec {
  font-size: 22rpx;
  color: #5c5c64;
}

/* 票根虚线 */
.ticket-perf {
  align-self: stretch;
  border-left: 2rpx dashed rgba(110, 71, 176, 0.35);
}

.ticket-val {
  flex: none;
  font-size: 32rpx;
  color: #6e47b0;
}

/* 门店 */
.find {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 28rpx 4rpx 16rpx;
}

.find-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.find-loc {
  font-size: 22rpx;
  color: #8a8a92;
}

.search {
  display: flex;
  align-items: center;
  gap: 16rpx;
  height: 80rpx;
  border-radius: 24rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid #e6e6ec;
  padding: 0 24rpx;
  margin-bottom: 20rpx;

  &:active {
    opacity: 0.85;
  }
}

/* 手绘放大镜 */
.search-icon {
  width: 24rpx;
  height: 24rpx;
  border: 4rpx solid #8a8a92;
  border-radius: 50%;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    right: -12rpx;
    bottom: -8rpx;
    width: 14rpx;
    height: 4rpx;
    background: #8a8a92;
    border-radius: 2rpx;
    transform: rotate(45deg);
  }
}

.search-ph {
  font-size: 26rpx;
  color: #8a8a92;
}

.stores {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.store {
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
  padding: 26rpx 28rpx;
  border-radius: 32rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid #e6e6ec;

  transition: opacity 0.2s ease;

  &:active {
    opacity: 0.85;
  }

  &.on {
    border-color: #6e47b0;
    background: #fbf8fe;
    box-shadow: 0 0 0 1rpx #6e47b0;
  }
}

/* radio */
.rd {
  flex: none;
  width: 32rpx;
  height: 32rpx;
  border-radius: 50%;
  border: 3rpx solid #d2c2e8;
  margin-top: 4rpx;
  position: relative;

  .on & {
    border-color: #6e47b0;

    &::after {
      content: '';
      position: absolute;
      inset: 6rpx;
      border-radius: 50%;
      background: #6e47b0;
    }
  }
}

.store-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.store-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.store-addr {
  font-size: 22rpx;
  color: #8a8a92;
}

.store-side {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6rpx;
}

.store-dist {
  font-size: 24rpx;
  color: #5c5c64;
}

.store-staff {
  font-size: 20rpx;
  color: #8a8a92;
}

.footnote {
  display: block;
  font-size: 22rpx;
  color: #8a8a92;
  line-height: 1.6;
  text-align: center;
  padding: 16rpx 32rpx 0;
}

/* 底部黑 pill（与确认订单页同语言） */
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
  height: 92rpx;
  background: #1c1c22;
  border-radius: 46rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    transform: scale(0.98);
  }
}

.pay-btn-text {
  font-size: 32rpx;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 2rpx;
}
</style>
