/**
 * tabBar 顺序单测：原生 tabBar 由 pages.config.ts 生成，顺序与图标是 C 端信息架构约定，
 * 固定为 首页 / 服务 / 商城 / 资讯 / 我的。改 tabBar 时在此同步登记，防止生成产物错序或丢图标。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import pagesConfig from '../../pages.config'

const EXPECTED_TABS = [
  {
    pagePath: 'pages/index',
    text: '首页',
    iconPath: 'static/tabbar/home.png',
    selectedIconPath: 'static/tabbar/home-active.png',
  },
  {
    pagePath: 'pages/service/hub',
    text: '服务',
    iconPath: 'static/tabbar/service.png',
    selectedIconPath: 'static/tabbar/service-active.png',
  },
  {
    pagePath: 'pages/mall/index',
    text: '商城',
    iconPath: 'static/tabbar/shop.png',
    selectedIconPath: 'static/tabbar/shop-active.png',
  },
  {
    pagePath: 'pages/article/index',
    text: '资讯',
    iconPath: 'static/tabbar/news.png',
    selectedIconPath: 'static/tabbar/news-active.png',
  },
  {
    pagePath: 'pages/profile/index',
    text: '我的',
    iconPath: 'static/tabbar/mine.png',
    selectedIconPath: 'static/tabbar/mine-active.png',
  },
]

describe('miniapp tabBar 顺序', () => {
  const list = (pagesConfig as any).tabBar?.list ?? []

  it('五项顺序为 首页/服务/商城/资讯/我的，首页在第一位', () => {
    expect(list.map((item: any) => item.text)).toEqual(EXPECTED_TABS.map((t) => t.text))
    expect(list[0]?.text).toBe('首页')
    expect(list[0]?.pagePath).toBe('pages/index')
  })

  it('每个 tab 的 pagePath / text / 图标配置齐全且图标文件存在', () => {
    expect(list).toEqual(EXPECTED_TABS)
    for (const tab of EXPECTED_TABS) {
      expect(existsSync(path.resolve(process.cwd(), 'src', tab.iconPath))).toBe(true)
      expect(existsSync(path.resolve(process.cwd(), 'src', tab.selectedIconPath))).toBe(true)
    }
  })
})
