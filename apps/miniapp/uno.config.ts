import { presetUni } from '@uni-helper/unocss-preset-uni'
import { defineConfig, transformerDirectives, transformerVariantGroup } from 'unocss'

/**
 * UnoCSS 配置 - 小程序版本
 *
 * 重要说明：
 * 1. presetUni() 已内置 presetUno + 小程序适配
 * 2. 自动处理 rpx 转换
 * 3. 对于特殊字符（如 [、]、/），建议使用自定义 SCSS 类替代
 * 4. 不使用属性化模式（小程序不支持）
 */

export default defineConfig({
  // 预设配置
  presets: [
    presetUni({
      // 小程序自动适配，已内置以下功能：
      // - presetUno / presetApplet
      // - presetAttributify (自动适配小程序)
      // - presetRemRpx (rpx 转换)
    }),
  ],

  // 转换器配置
  transformers: [
    transformerDirectives(), // 处理 @apply 等指令
    transformerVariantGroup(), // 处理变体组语法
  ],
  // 颜色语义映射（类名保持 Material 惯用名以便存量页面兼容，值对齐演示色板）：
  // 紫主色 #6E47B0 / 青柠辅助 #B7C85A / 冷灰紫底 #F6F5F8（SSOT：src/uni.scss + DESIGN.md）
  theme: {
    colors: {
      'surface': '#f6f5f8',
      'secondary-container': '#efe8f7',
      'on-primary-fixed-variant': '#57368e',
      'surface-container-low': '#f2f0f6',
      'on-primary': '#ffffff',
      'tertiary': '#6b7a2a',
      'on-primary-fixed': '#2b1a47',
      'inverse-on-surface': '#f2f0f6',
      'secondary-fixed': '#efe8f7',
      'outline': '#8a8a92',
      'on-secondary-container': '#57368e',
      'on-primary-container': '#efe8f7',
      'on-secondary': '#ffffff',
      'on-tertiary': '#ffffff',
      'tertiary-fixed-dim': '#b7c85a',
      'surface-container-high': '#eceaf0',
      'on-secondary-fixed': '#2b1a47',
      'surface-variant': '#eceaf0',
      'on-error-container': '#93000a',
      'on-tertiary-fixed-variant': '#4d5817',
      'primary-container': '#efe8f7',
      'inverse-primary': '#6e47b0',
      'surface-tint': '#6e47b0',
      'secondary-fixed-dim': '#d2c2e8',
      'surface-dim': '#e6e6ec',
      'on-tertiary-fixed': '#222a05',
      'on-tertiary-container': '#e8edc8',
      'primary-fixed-dim': '#d2c2e8',
      'tertiary-container': '#e8edc8',
      'surface-container-lowest': '#ffffff',
      'error-container': '#ffdad6',
      'tertiary-fixed': '#e8edc8',
      'inverse-surface': '#2a2a2e',
      'surface-bright': '#f6f5f8',
      'background': '#f6f5f8',
      'on-error': '#ffffff',
      'surface-container': '#f2f0f6',
      'primary-fixed': '#efe8f7',
      'error': '#ba1a1a',
      'secondary': '#5c5c64',
      'primary': '#6e47b0',
      'on-background': '#2a2a2e',
      'surface-container-highest': '#e6e6ec',
      'outline-variant': '#e6e6ec',
      'on-surface': '#2a2a2e',
      'on-surface-variant': '#5c5c64',
      'on-secondary-fixed-variant': '#57368e',
    },
  },
  shortcuts: {
    'no-scrollbar': 'overflow-x-auto overflow-y-hidden',
    // 激活态缩放
    'active-scale-95': 'transition-transform duration-200',
    'active-scale-98': 'transition-transform duration-200',
  },
  rules: [
    // 自定义阴影（紫灰墨色基调，对齐 DESIGN.md）
    ['shadow-ambient', { 'box-shadow': '0 4px 16px rgba(42, 42, 46, 0.04)' }],
    ['shadow-card', { 'box-shadow': '0 2px 8px rgba(42, 42, 46, 0.03)' }],
    // mix-blend-mode
    ['mix-blend-multiply', { 'mix-blend-mode': 'multiply' }],
    // 文字截断
    [
      'line-clamp-2',
      {
        'display': '-webkit-box',
        '-webkit-box-orient': 'vertical',
        '-webkit-line-clamp': '2',
        'overflow': 'hidden',
      },
    ],
  ],
})
