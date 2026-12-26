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
  chevronRight: '<path d="M9.5 6.5L15 12l-5.5 5.5"/>',
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 19.5c.8-3.2 3.3-5 6.5-5s5.7 1.8 6.5 5"/>',
  order:
    '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 8.5h6M9 12.5h6M9 16.5h4"/>',
  gift: '<rect x="3.5" y="8.5" width="17" height="3.8" rx="1"/><path d="M5 12.3v6.7a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6.7M12 8.5v12M12 8.5H8.8a2 2 0 1 1 0-4C10.9 4.5 12 8.5 12 8.5zm0 0h3.2a2 2 0 1 0 0-4C13.1 4.5 12 8.5 12 8.5z"/>',
  coupon:
    '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5v2.3a2.2 2.2 0 0 0 0 4.4v2.3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5v-2.3a2.2 2.2 0 0 0 0-4.4V7.5z"/><path d="M10 6.5v2M10 11v2M10 15.5v2"/>',
  share:
    '<circle cx="17.5" cy="5.5" r="2.3"/><circle cx="6.5" cy="12" r="2.3"/><circle cx="17.5" cy="18.5" r="2.3"/><path d="M8.6 10.9l6.8-4.2M8.6 13.1l6.8 4.2"/>',
  skin: '<path d="M11.5 3.5l1.3 4.2 4.2 1.3-4.2 1.3-1.3 4.2-1.3-4.2-4.2-1.3 4.2-1.3z"/><path d="M18 14.5l.65 2 2 .65-2 .65-.65 2-.65-2-2-.65 2-.65z"/><path d="M6.5 16l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5z"/>',
  store:
    '<path d="M4 9.5L5.5 4.5h13L20 9.5"/><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5.5 12v7.5h13V12"/><path d="M10 19.5v-4.5h4v4.5"/>',
  points:
    '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M9.5 10c0-1.1 1.1-1.8 2.5-1.8s2.5.7 2.5 1.8c0 2.2-5 1.4-5 3.8 0 1.1 1.1 1.8 2.5 1.8s2.5-.7 2.5-1.8"/>',
  file: '<path d="M7 3.5h7l5 5V19a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 6 19V5A1.5 1.5 0 0 1 7.5 3.5z"/><path d="M14 3.5V8.5h5M9.5 13h5M9.5 16.5h3.5"/>',
  bell: '<path d="M6.5 10a5.5 5.5 0 0 1 11 0c0 4 1.5 5.5 2 6.5H4.5c.5-1 2-2.5 2-6.5z"/><path d="M10 19.5a2 2 0 0 0 4 0"/>',
  advisor:
    '<circle cx="10" cy="8.5" r="3"/><path d="M4.5 19c.7-2.8 2.8-4.5 5.5-4.5s4.8 1.7 5.5 4.5"/><path d="M17.5 7l.65 2 2 .65-2 .65-.65 2-.65-2-2-.65 2-.65z"/>',
  chat: '<path d="M5.5 5.5h13A1.5 1.5 0 0 1 20 7v8a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3v-3H5.5A1.5 1.5 0 0 1 4 15V7a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/>',
  pin: '<path d="M12 20.5s6.5-5.3 6.5-10.2a6.5 6.5 0 1 0-13 0c0 4.9 6.5 10.2 6.5 10.2z"/><circle cx="12" cy="10.3" r="2.2"/>',
  sliders:
    '<path d="M4.5 7h2.5M11 7h8.5M4.5 12h8.5M17 12h2.5M4.5 17h4M12.5 17h7"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10.5" cy="17" r="2"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  expand: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>',
  collapse: '<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>',
  chevronDown: '<path d="M6.5 9.5L12 15l5.5-5.5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9L17.5 7"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
  send: '<path d="M4 11.5l16-7-6.5 15-2.5-6-7-2z"/>',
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
