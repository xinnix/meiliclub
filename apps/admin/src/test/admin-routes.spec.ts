import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_NAV_PAGES } from '@meiliclub/shared';

/**
 * 菜单 ↔ 路由一致性守卫。
 *
 * App.tsx 的 `PAGE_ELEMENTS` 是手写的（组件 import 无法派生），所以「ADMIN_NAV 加了页面
 * 但忘了写路由」仍会漏。这里用 Vite 的 import.meta.glob 静态扫描 App.tsx 源码，
 * 校验每个菜单页面都有对应路由元素。
 *
 * 与后端 AdminNavConsistencyService（权限表双向校验）互补：
 *   前端这里管「导航 → 路由」，后端管「导航 → 权限」。
 */

// 直接读源码文本做静态断言：不需要真实渲染，也不需要解析 JSX
// （jsdom 环境下不能用 import.meta.url 拼 file URL，用 process.cwd() 定位项目根）
const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');

/** 从 PAGE_ELEMENTS 对象字面量里提取 key */
const pageElementKeys = Array.from(
  appSource.matchAll(/^\s*'(\/[^']+)':\s*<(\w+)\s*\/>,?\s*$/gm),
).map((m) => m[1]);

/** 显式路由（子页面 / 非菜单页） */
const EXPLICIT_ROUTES = [
  'kf/sessions/:id',
  'kf/style/new',
  'kf/style/:id',
  'orders/:id',
  'admins/:id',
  'roles/:id',
  'settings',
  'copilot-analytics',
  'agent-tools',
];

describe('ADMIN_NAV ↔ App.tsx 路由', () => {
  it('PAGE_ELEMENTS 能被解析出来（防正则失效导致测试假绿）', () => {
    expect(pageElementKeys.length).toBeGreaterThan(30);
  });

  it('每个菜单页面都有路由元素', () => {
    const missing = ADMIN_NAV_PAGES.map((p) => p.key).filter(
      (key) => !pageElementKeys.includes(key) && !EXPLICIT_ROUTES.includes(key.replace(/^\//, '')),
    );
    expect(missing).toEqual([]);
  });

  it('没有多余的孤儿路由元素（写了组件但菜单里没有 → 死代码）', () => {
    const navKeys = new Set(ADMIN_NAV_PAGES.map((p) => p.key));
    const orphan = pageElementKeys.filter((key) => !navKeys.has(key));
    expect(orphan).toEqual([]);
  });

  it('路由表由 ADMIN_NAV_PAGES 驱动（不是手写 <Route> 列表）', () => {
    expect(appSource).toContain('ADMIN_ROUTES.map');
    expect(appSource).toContain('ADMIN_NAV_PAGES');
  });

  it('每条菜单路由都包了权限守卫', () => {
    expect(appSource).toContain('<RequirePermission page={page}>');
  });

  it('旧 /live-code-batch 路由重定向到 /live-codes?tab=store', () => {
    expect(appSource).toContain('path="live-code-batch"');
    expect(appSource).toContain('to="/live-codes?tab=store"');
  });
});
