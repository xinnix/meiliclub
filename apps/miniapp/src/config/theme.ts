/**
 * 罗丽芬美丽俱乐部 · 运行时色彩常量（与 src/uni.scss / DESIGN.md 严格同源）。
 * 供 UiIcon `:color` prop（SVG base64 需真实 hex，无法吃 CSS 变量）与 Canvas 2D 绘制引用，
 * 避免模板与脚本中散落硬编码色值。
 */
export const MC_COLORS = {
  // 5 核心品牌色
  bg: '#F6F5F8',
  purple: '#6E47B0',
  lilac: '#EFE8F7',
  lime: '#B7C85A',
  cta: '#1C1C22',

  // 中性画布与墨色
  paper: '#FFFFFF',
  surfaceSoft: '#F2F0F6',
  ink: '#2A2A2E',
  ink2: '#5C5C64',
  mute: '#8A8A92',
  muteLight: '#B6B2BC',
  rule: '#E6E6EC',

  // 品牌紫衍生
  purpleDeep: '#57368E',
  purpleLight: '#8B64C4',
  purpleMist: '#A78AD0',
  lilacTint: '#F7F3FC',
  lilacLine: '#D2C2E8',

  // 青柠衍生
  limeSoft: '#E8EDC8',
  limeDeep: '#6B7A2A',
  limeInk: '#4D5817',

  // 语义功能色
  success: '#22A06B',
  warning: '#FA8C16',
  danger: '#E5484D',
} as const

export type McColorKey = keyof typeof MC_COLORS
