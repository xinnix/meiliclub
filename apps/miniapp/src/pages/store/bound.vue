<script setup lang="ts">
import type { DemoStore } from '@/mock/demo'
import { onLoad } from '@dcloudio/uni-app'
import QRCode from 'uqrcodejs'
import { nextTick, ref } from 'vue'
import AppNavBar from '@/components/AppNavBar.vue'
import { DEMO_ADVISOR, DEMO_TICKETS, readDemoRedeemCode, readDemoStore } from '@/mock/demo'
import { withCanvas2d } from '@/utils/canvas-draw'

/**
 * 我的门店（演示 s-bound；A-P3 前为 mock 绑定态）。
 * 绑定卡 + 导航/电话（真实系统能力）+ 专属美容师（已同步报告 pill）+ 到店券码 QR。
 * 数据源 src/mock/demo.ts；A-P3 渠道接口落地后替换。
 */
definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#F6F5F8',
  },
})

const store = ref<DemoStore | null>(null)
const tickets = DEMO_TICKETS
const advisor = DEMO_ADVISOR

onLoad(() => {
  store.value = readDemoStore()
  if (!store.value) {
    // 未绑定时引到选店页（demo 旅程的入口）
    uni.redirectTo({ url: '/pages/store/select' })
    return
  }
  // 等 canvas 节点挂载后再画（新页面首帧可能晚于 onLoad）
  nextTick(() => setTimeout(drawQr, 300))
})

/** 券码 QR：canvas 2d 节点绘制（旧 createCanvasContext 在 H5 不落墨）；CSS 坐标 */
function drawQr() {
  try {
    const qr = new QRCode()
    qr.data = readDemoRedeemCode()
    qr.make()
    withCanvas2d(
      '#qrCanvas',
      (ctx, w) => {
        // uqrcodejs 4.x：qr.size 决定 getDrawModules() 的像素坐标，直接按指令绘制
        qr.size = w
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, w, w)
        for (const m of qr.getDrawModules() as Array<{
          type: string
          color: string
          destX: number
          destY: number
          destWidth: number
          destHeight: number
        }>) {
          if (m.type === 'tile') {
            ctx.fillStyle = m.color
            ctx.fillRect(m.destX, m.destY, m.destWidth, m.destHeight)
          }
        }
      },
      () => {
        // 演示页二维码绘制失败不打断：券码文本仍在下方可读
      },
    )
  } catch {
    // QR 编码失败同上
  }
}

function navigate() {
  if (!store.value) return
  uni.openLocation({
    latitude: store.value.lat,
    longitude: store.value.lng,
    name: store.value.name,
    address: store.value.address,
  })
}

function callStore() {
  if (!store.value) return
  uni.makePhoneCall({ phoneNumber: store.value.phone, fail: () => {} })
}

function goAdvisor() {
  uni.navigateTo({ url: '/pages/staff/index' })
}

function goHome() {
  uni.switchTab({ url: '/pages/index' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar title="我的门店" />
    <view v-if="store" class="content">
      <!-- 绑定成功 hero（演示 bound-hero：lime pip + 衬线标题） -->
      <view class="bound-hero">
        <view class="pip" />
        <text class="bound-title serif-display">已为你绑定</text>
      </view>

      <!-- 门店卡 + 导航/电话 -->
      <view class="card store-card">
        <text class="store-name">{{ store.name }}</text>
        <text class="store-addr">杭州市滨江区 {{ store.address }}</text>
        <view class="ghost-row">
          <view class="btn-sec" @tap="navigate">
            <view class="navi-ico" />
            <text class="btn-sec-text">导航</text>
          </view>
          <view class="btn-sec" @tap="callStore">
            <view class="phone-ico" />
            <text class="btn-sec-text">电话</text>
          </view>
        </view>
      </view>

      <!-- 专属美容师 -->
      <view class="card advisor">
        <view class="ava">{{ advisor.avatarText }}</view>
        <view class="advisor-meta">
          <text class="advisor-name">专属{{ advisor.role }} {{ advisor.name }}</text>
          <text class="advisor-store">{{ store.name }}</text>
        </view>
        <view class="sync-pill">
          <text class="sync-text">已同步报告</text>
        </view>
      </view>

      <!-- 到店券（演示两张票的持有态） -->
      <view class="card ticket-row">
        <view class="held-ticket">
          <text class="held-name">{{ tickets.service.name }}</text>
          <text class="held-spec">{{ tickets.service.spec }}</text>
        </view>
        <view class="held-ticket">
          <text class="held-name">{{ tickets.sample.name }}</text>
          <text class="held-spec">{{ tickets.sample.spec }}</text>
        </view>
      </view>

      <!-- 券码 QR（演示券码；A-P3 后由到店单发码） -->
      <view class="card qr-box">
        <canvas
          id="qrCanvas"
          class="qr-canvas"
          type="2d"
          :style="{ width: '300rpx', height: '300rpx' }"
        />
        <text class="qr-code-text">{{ readDemoRedeemCode() }}</text>
        <text class="qr-hint">到店出示券码即可使用</text>
      </view>

      <view class="btn-area">
        <view class="pay-btn" @tap="goAdvisor">
          <text class="pay-btn-text">加{{ advisor.name }}微信，预约时间</text>
        </view>
        <view class="lnk" @tap="goHome">
          <text class="lnk-text">回到首页</text>
        </view>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #f6f5f8;
  padding-bottom: 60rpx;
}

.content {
  padding: 8rpx 32rpx 0;
}

/* hero */
.bound-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 48rpx 0 8rpx;
}

.pip {
  width: 20rpx;
  height: 20rpx;
  border-radius: 50%;
  background: #b7c85a;
  margin-bottom: 24rpx;
  box-shadow: 0 0 24rpx rgba(183, 200, 90, 0.7);
}

.bound-title {
  font-size: 48rpx;
  color: #2a2a2e;
  letter-spacing: 4rpx;
}

/* 卡片 */
.card {
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(210, 194, 232, 0.45);
  border-radius: 40rpx;
  box-shadow: 0 16rpx 40rpx rgba(79, 61, 120, 0.07);
  padding: 32rpx;
  margin-top: 24rpx;
}

.store-name {
  display: block;
  font-size: 32rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.store-addr {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #8a8a92;
}

.ghost-row {
  display: flex;
  gap: 16rpx;
  margin-top: 24rpx;
}

.btn-sec {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  height: 72rpx;
  border-radius: 999rpx;
  border: 1rpx solid rgba(210, 194, 232, 0.8);
  background: rgba(255, 255, 255, 0.8);

  &:active {
    opacity: 0.85;
  }
}

.btn-sec-text {
  font-size: 26rpx;
  font-weight: 500;
  color: #2a2a2e;
}

/* 手绘导航箭头 */
.navi-ico {
  width: 0;
  height: 0;
  border-left: 10rpx solid transparent;
  border-right: 10rpx solid transparent;
  border-bottom: 18rpx solid #6e47b0;
  transform: rotate(38deg);
}

/* 手绘听筒 */
.phone-ico {
  width: 22rpx;
  height: 22rpx;
  border: 4rpx solid #6e47b0;
  border-radius: 8rpx;
  transform: rotate(-12deg);
}

/* 美容师 */
.advisor {
  display: flex;
  align-items: center;
  gap: 24rpx;
}

.ava {
  flex: none;
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: #e8edc8;
  color: #4d5817;
  font-size: 30rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.advisor-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.advisor-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.advisor-store {
  font-size: 22rpx;
  color: #8a8a92;
}

.sync-pill {
  flex: none;
  background: #efe8f7;
  border-radius: 999rpx;
  padding: 6rpx 16rpx;
}

.sync-text {
  font-size: 22rpx;
  font-weight: 500;
  color: #6e47b0;
}

/* 到店券持有态 */
.ticket-row {
  display: flex;
  gap: 20rpx;
}

.held-ticket {
  flex: 1;
  background: #efe8f7;
  border-radius: 24rpx;
  padding: 22rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.held-name {
  font-size: 26rpx;
  font-weight: 600;
  color: #2a2a2e;
}

.held-spec {
  font-size: 20rpx;
  color: #5c5c64;
}

/* 券码 */
.qr-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
}

.qr-canvas {
  border-radius: 16rpx;
}

.qr-code-text {
  font-size: 24rpx;
  color: #5c5c64;
  font-variant-numeric: tabular-nums;
  letter-spacing: 1rpx;
}

.qr-hint {
  font-size: 22rpx;
  color: #8a8a92;
}

/* CTA */
.btn-area {
  margin-top: 40rpx;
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

.lnk {
  display: flex;
  justify-content: center;
  padding: 24rpx;
}

.lnk-text {
  font-size: 26rpx;
  font-weight: 500;
  color: #6e47b0;
}
</style>
