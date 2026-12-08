import { ref } from 'vue'

/**
 * 问小芬底部抽屉的全局开关（模块级单例）：
 * 同一页面的任意入口（悬浮球/服务台卡/客服页）拉起的是 layout 里同一个抽屉实例。
 * q = 开屏自动发送的初始问题；slug = 商品上下文（商品详情页拉起时携带）。
 */
const sheetOpen = ref(false)
const initialQuestion = ref('')
const contextSlug = ref('')

export function openAssistantSheet(options?: { q?: string; slug?: string }) {
  initialQuestion.value = options?.q ?? ''
  contextSlug.value = options?.slug ?? ''
  sheetOpen.value = true
}

export function closeAssistantSheet() {
  sheetOpen.value = false
}

export { contextSlug, initialQuestion, sheetOpen }

// 页面跳转时收起抽屉：layout（含抽屉实例）是常驻的，抽屉开着跳页后 sheetOpen 恒为 true、
// watch 不会重触发，会残留一个带旧页上下文的空壳抽屉。在跳转前收起（跳转失败无副作用，
// 用户重开即可，历史回放保证会话连续）。模块随 layout 首次 import 时注册一次，全局生效。
for (const method of [
  'navigateTo',
  'redirectTo',
  'reLaunch',
  'switchTab',
  'navigateBack',
] as const) {
  uni.addInterceptor(method, {
    invoke() {
      if (sheetOpen.value) sheetOpen.value = false
    },
  })
}
