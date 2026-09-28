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
  theme: {
    colors: {
      'surface': '#fbf7f4',
      'secondary-container': '#f0dcd4',
      'on-primary-fixed-variant': '#7a3542',
      'surface-container-low': '#f7f0ec',
      'on-primary': '#ffffff',
      'tertiary': '#7a5318',
      'on-primary-fixed': '#3b0e17',
      'inverse-on-surface': '#f5ecea',
      'secondary-fixed': '#f5e4de',
      'outline': '#6e7881',
      'on-secondary-container': '#54372f',
      'on-primary-container': '#003e58',
      'on-secondary': '#ffffff',
      'on-tertiary': '#ffffff',
      'tertiary-fixed-dim': '#e8bf8a',
      'surface-container-high': '#ece0da',
      'on-secondary-fixed': '#3b0e17',
      'surface-variant': '#ede2dd',
      'on-error-container': '#93000a',
      'on-tertiary-fixed-variant': '#5a3c00',
      'primary-container': '#c4737e',
      'inverse-primary': '#c4737e',
      'surface-tint': '#8e4553',
      'secondary-fixed-dim': '#e5c8bf',
      'surface-dim': '#e8dcd6',
      'on-tertiary-fixed': '#2d1600',
      'on-tertiary-container': '#3d2200',
      'primary-fixed-dim': '#e3b3b9',
      'tertiary-container': '#e8c08c',
      'surface-container-lowest': '#ffffff',
      'error-container': '#ffdad6',
      'tertiary-fixed': '#ffdcbe',
      'inverse-surface': '#3a3033',
      'surface-bright': '#fbf7f4',
      'background': '#fbf7f4',
      'on-error': '#ffffff',
      'surface-container': '#f2e9e4',
      'primary-fixed': '#f2d5d8',
      'error': '#ba1a1a',
      'secondary': '#7a5a55',
      'primary': '#8e4553',
      'on-background': '#171c20',
      'surface-container-highest': '#e6d7d0',
      'outline-variant': '#bdc8d1',
      'on-surface': '#171c20',
      'on-surface-variant': '#6d5c5e',
      'on-secondary-fixed-variant': '#54372f',
    },
    fontFamily: {
      headline: '"Plus Jakarta Sans", sans-serif',
      body: '"Plus Jakarta Sans", sans-serif',
      label: '"Plus Jakarta Sans", sans-serif',
    },
  },
  shortcuts: {
    'no-scrollbar': 'overflow-x-auto overflow-y-hidden',
    // 激活态缩放
    'active-scale-95': 'transition-transform duration-200',
    'active-scale-98': 'transition-transform duration-200',
  },
  rules: [
    // 自定义阴影
    ['shadow-ambient', { 'box-shadow': '0 4px 16px rgba(23, 28, 32, 0.04)' }],
    ['shadow-card', { 'box-shadow': '0 2px 8px rgba(23, 28, 32, 0.03)' }],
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
