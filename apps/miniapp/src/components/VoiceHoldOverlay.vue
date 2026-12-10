<script setup lang="ts">
defineProps({
  /** 录音中（浮层显示） */
  recording: { type: Boolean, default: false },
  /** 上滑取消态（内容切换为红色取消提示） */
  cancel: { type: Boolean, default: false },
})
</script>

<template>
  <!-- 按住说话浮层（微信原生范式）：录音时屏幕中央提示「松手 结束」，上滑切换为红色取消态。
       纯视觉层（pointer-events: none），不拦截 touch 流——手势事件继续由按住按钮接收 -->
  <view v-if="recording" class="vho-layer">
    <view class="vho-card">
      <view v-if="!cancel" class="vho-wave">
        <view v-for="i in 5" :key="i" class="vho-bar" :class="`b${i}`" />
      </view>
      <view v-else class="vho-cancel-badge">✕</view>
      <text class="vho-text" :class="{ cancel }">
        {{ cancel ? '松开手指 取消发送' : '松手 结束' }}
      </text>
    </view>
  </view>
</template>

<style scoped>
.vho-layer {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 1002;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 只做视觉提示，事件留给按住按钮 */
  pointer-events: none;
}
.vho-card {
  width: 420rpx;
  padding: 44rpx 0 36rpx;
  border-radius: 24rpx;
  background: rgba(28, 28, 34, 0.82);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 26rpx;
}
.vho-wave {
  height: 88rpx;
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.vho-bar {
  width: 10rpx;
  border-radius: 999rpx;
  background: #b7c85a;
  animation: vhoBounce 0.9s ease-in-out infinite;
}
.vho-bar.b1 {
  height: 28rpx;
  animation-delay: 0s;
}
.vho-bar.b2 {
  height: 60rpx;
  animation-delay: 0.12s;
}
.vho-bar.b3 {
  height: 88rpx;
  animation-delay: 0.24s;
}
.vho-bar.b4 {
  height: 60rpx;
  animation-delay: 0.36s;
}
.vho-bar.b5 {
  height: 28rpx;
  animation-delay: 0.48s;
}
@keyframes vhoBounce {
  0%,
  100% {
    transform: scaleY(0.35);
  }
  50% {
    transform: scaleY(1);
  }
}
.vho-cancel-badge {
  width: 88rpx;
  height: 88rpx;
  border-radius: 50%;
  background: #b3261e;
  color: #fff;
  font-size: 44rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}
.vho-text {
  font-size: 28rpx;
  color: #fff;
}
.vho-text.cancel {
  color: #ffd8d4;
}
</style>
