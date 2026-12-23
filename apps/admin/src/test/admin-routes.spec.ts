import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, ADMIN_NAV_PAGES, isNavGroup } from '@meiliclub/shared';

/**
 * 菜单 ↔ 路由 / 图标 / QueryClient 一致性守卫。
 *
 * App.tsx 的 `PAGE_ELEMENTS` 与 AdminLayout.tsx 的 `iconMap` 是手写的，
 * 这里静态扫描源码校验：
 *   1. 每个菜单页面都有对应路由元素，且 `/settings` 不与嵌套路由重复声明；
 *   2. ADMIN_NAV 引用的所有图标名均已在 AdminLayout `iconMap` 注册，无漏项与冗余；
 *   3. `App.tsx` 与 `dataProvider.ts` 共用同一个 `queryClient` 单例。
 *
 * 与后端 AdminNavConsistencyService（权限表双向校验）互补：
 *   前端这里管「导航 → 路由 / 图标」，后端管「导航 → 权限」。
 */

// 直接读源码文本做静态断言：不需要真实渲染，也不需要解析 JSX
// （jsdom 环境下不能用 import.meta.url 拼 file URL，用 process.cwd() 定位项目根）
const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
const adminLayoutSource = readFileSync(
  resolve(process.cwd(), 'src/shared/layouts/AdminLayout.tsx'),
  'utf8',
);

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

  it('/settings 只由显式嵌套路由块挂载，不出现在 PAGE_ELEMENTS 中（防止重复路由声明）', () => {
    expect(pageElementKeys).not.toContain('/settings');
    const settingsRouteMatches = appSource.match(/<Route[\s\S]*?path="settings"/g) ?? [];
    expect(settingsRouteMatches).toHaveLength(1);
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

  it('App.tsx 复用共享 queryClient 单例而非另建新实例', () => {
    expect(appSource).not.toContain('new QueryClient(');
    expect(appSource).toMatch(
      /import\s*\{[^}]*\bqueryClient\b[^}]*\}\s*from\s*'\.\/shared\/dataProvider'/,
    );
  });
});

describe('ADMIN_NAV ↔ AdminLayout iconMap', () => {
  const mapMatch = adminLayoutSource.match(
    /const iconMap:\s*Record<string,\s*React\.ReactNode>\s*=\s*\{([\s\S]*?)\};/,
  );
  const registeredIcons = new Set(
    Array.from((mapMatch?.[1] ?? '').matchAll(/^\s*(\w+):/gm)).map((m) => m[1]),
  );
  const navIcons = new Set<string>();
  for (const entry of ADMIN_NAV) {
    navIcons.add(entry.icon);
    if (isNavGroup(entry)) {
      for (const page of entry.pages) navIcons.add(page.icon);
    }
  }

  it('iconMap 能被解析出来（防正则失效导致测试假绿）', () => {
    expect(registeredIcons.size).toBeGreaterThan(30);
  });

  it('ADMIN_NAV 引用的所有图标均已在 AdminLayout iconMap 注册', () => {
    const missing = [...navIcons].filter((iconName) => !registeredIcons.has(iconName)).sort();
    expect(missing).toEqual([]);
  });

  it('iconMap 中无未被引用的冗余图标', () => {
    const unused = [...registeredIcons].filter((iconName) => !navIcons.has(iconName)).sort();
    expect(unused).toEqual([]);
  });
});
