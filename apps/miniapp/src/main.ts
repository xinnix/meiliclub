import { createSSRApp } from 'vue'
import App from './App.vue'
import { markAiRemoScroll } from './composables/useAiRemoRetract'
import 'uno.css'

export function createApp() {
  const app = createSSRApp(App)
  // 页面滚动中 → meiliclub AI 悬浮球半缩（触摸拖动由 layouts/default.vue capture 监听驱动）
  app.mixin({
    onPageScroll() {
      markAiRemoScroll()
    },
  })
  return {
    app,
  }
}
