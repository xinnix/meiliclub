import { ref } from 'vue'

/**
 * meiliclub AI 悬浮球半缩状态（全局共享）：拖动中/页面滚动中 → 半缩进屏幕右缘；停止后延时弹出。
 * 双驱动：
 * - 触摸拖动：layouts/default.vue 根节点 capture 阶段 touchmove/touchend（覆盖 scroll-view 页面）
 * - 原生页面滚动：global mixin onPageScroll（main.ts 注册）
 * 松手/滚动停止后保持半缩 RESTORE_DELAY_MS 再弹出（拖动中每次 touchmove 重置计时）。
 */
export const aiRemoRetracted = ref(false)

/** 松手/停滚到弹出的保持时长 */
const RESTORE_DELAY_MS = 1200

let restoreTimer: ReturnType<typeof setTimeout> | null = null

function scheduleRestore(): void {
  if (restoreTimer) clearTimeout(restoreTimer)
  restoreTimer = setTimeout(() => {
    aiRemoRetracted.value = false
  }, RESTORE_DELAY_MS)
}

/** 触摸拖动中（layout capture 驱动）：touchmove 持续重置计时，touchend 后延时弹出 */
export function markAiRemoTouch(active: boolean): void {
  if (active) {
    if (restoreTimer) clearTimeout(restoreTimer)
    aiRemoRetracted.value = true
  } else {
    scheduleRestore()
  }
}

/** 页面滚动中（onPageScroll 高频驱动）：滚动停止后延时弹出 */
export function markAiRemoScroll(): void {
  if (restoreTimer) clearTimeout(restoreTimer)
  aiRemoRetracted.value = true
  scheduleRestore()
}
