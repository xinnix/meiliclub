<script setup lang="ts">
import UQRCode from 'uqrcodejs'
import { getCurrentInstance, nextTick, onMounted, watch } from 'vue'

/**
 * 二维码（canvas 自绘）：uqrcodejs 生成矩阵后画到 canvas。
 * 到店券码内容 = 订单号 + HMAC 短签 token（后端 /channel/coupons/claim 与 /mall/coupons 返回）。
 * 仅用于出示态（v-if 打开时挂载），不参与首屏渲染。
 */
const props = withDefaults(
  defineProps<{
    data: string
    /** 画布边长（px，需与样式一致） */
    size?: number
  }>(),
  { size: 220 },
)

const instance = getCurrentInstance()
// Vue 实例 uid 在应用内唯一：同页多个二维码的 canvas-id 不冲突
const canvasId = `mc-qr-${instance?.uid ?? Math.random().toString(36).slice(2, 10)}`

function draw() {
  if (!props.data) return
  const qr = new UQRCode()
  qr.data = props.data
  qr.size = props.size
  qr.margin = 8
  qr.make()
  const ctx = uni.createCanvasContext(canvasId, instance?.proxy)
  qr.canvasContext = ctx
  qr.drawCanvas()
}

onMounted(() => {
  void nextTick(draw)
})

watch(
  () => props.data,
  () => {
    void nextTick(draw)
  },
)
</script>

<template>
  <canvas
    :id="canvasId"
    :canvas-id="canvasId"
    class="mc-qr"
    :style="{ width: `${size}px`, height: `${size}px` }"
  />
</template>

<style lang="scss" scoped>
.mc-qr {
  display: block;
  margin: 0 auto;
  background: #ffffff;
}
</style>
