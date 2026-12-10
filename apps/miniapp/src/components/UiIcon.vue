<script setup lang="ts">
import { computed } from 'vue'

/**
 * 线性 SVG 图标（与 mono staffapp 的 ui-icon 同源，路径来自 1204 演示稿 symbol）。
 * 微信小程序 <image> 不支持 SVG data URI（尤其 iOS），改用 background-image 渲染：
 * WXSS 背景没有格式白名单，base64 最稳。
 */
const props = defineProps({
  name: { type: String, required: true },
  /** 尺寸，单位 rpx */
  size: { type: [Number, String], default: 40 },
  color: { type: String, default: '#2A2A2E' },
  stroke: { type: [Number, String], default: 1.7 },
  fill: { type: Boolean, default: false },
})

const PATHS: Record<string, string> = {
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3.5"/>',
  keyboard:
    '<rect x="3.5" y="6" width="17" height="12" rx="2"/><path d="M7 10h.01M10 10h.01M13 10h.01M16 10h.01M7 13.5h.01M10 13.5h.01M13 13.5h.01M16 13.5h.01M8.5 16h7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  spark: '<path d="M12 3l1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6z"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function toBase64(str: string) {
  let out = ''
  for (let i = 0; i < str.length; i += 3) {
    const c1 = str.charCodeAt(i)
    const c2 = i + 1 < str.length ? str.charCodeAt(i + 1) : Number.NaN
    const c3 = i + 2 < str.length ? str.charCodeAt(i + 2) : Number.NaN
    const e1 = c1 >> 2
    const e2 = ((c1 & 3) << 4) | (Number.isNaN(c2) ? 0 : c2 >> 4)
    const e3 = Number.isNaN(c2) ? 64 : ((c2 & 15) << 2) | (Number.isNaN(c3) ? 0 : c3 >> 6)
    const e4 = Number.isNaN(c3) ? 64 : c3 & 63
    out += B64[e1] + B64[e2] + (e3 === 64 ? '=' : B64[e3]) + (e4 === 64 ? '=' : B64[e4])
  }
  return out
}

const style = computed(() => {
  const color = props.color || '#2A2A2E'
  const body = PATHS[props.name] || ''
  const fill = props.fill ? color : 'none'
  const stroke = props.fill ? 'none' : color
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${fill}" stroke="${stroke}" stroke-width="${props.stroke}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  const n = String(props.size)

  return {
    width: /^[0-9.]+$/.test(n) ? `${n}rpx` : n,
    height: /^[0-9.]+$/.test(n) ? `${n}rpx` : n,
    backgroundImage: `url("data:image/svg+xml;base64,${toBase64(svg)}")`,
    backgroundSize: 'contain',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
  }
})
</script>

<template>
  <view class="ui-icon" :style="style" />
</template>

<style scoped>
.ui-icon {
  display: block;
  flex: none;
}
</style>
