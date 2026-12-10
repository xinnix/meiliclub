/**
 * 问一问条（AssistantDock）的会话级「初始展开」一次性发放。
 * dock 挂在 layouts/default.vue 下：H5 上 layout 是常驻实例（跳页不重新 mount），
 * mp-weixin 上每页一个新实例——用模块级标记保证两种挂载模式下「首次展开」都只在
 * 会话第一个真实展示 dock 的页面发生一次，之后所有页面直接以右侧收缩小 pill 出现。
 * H5 整页刷新 / 小程序冷启动重置（重新发放）。
 */
let dockIntroTaken = false

/** 会话内首个真正展示 dock 的页面返回 true 并置位；后续调用返回 false（直接收缩态） */
export function takeDockIntro(): boolean {
  if (dockIntroTaken) return false
  dockIntroTaken = true
  return true
}
