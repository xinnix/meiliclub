import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, ADMIN_NAV_PAGES, isNavGroup } from '@meiliclub/shared';

/**
 * 菜单 ↔ 路由 / 重定向 / 图标 / Theme / QueryClient 一致性守卫。
 *
 * App.tsx 的 `PAGE_ELEMENTS`、`LEGACY_REDIRECTS` 与 AdminLayout.tsx 的 `iconMap` 是手写的，
 * 这里静态扫描源码校验：
 *   1. 每个菜单页面都有对应路由元素，且 `/settings` 不与嵌套路由重复声明；
 *   2. Phase 1 合并/更名的全部旧路由均保留 `<Navigate to="..." replace />` 重定向；
 *   3. ADMIN_NAV 引用的所有图标名均已在 AdminLayout `iconMap` 注册，无漏项与冗余；
 *   4. `App.tsx` 应用了 `adminTheme` 并复用共享 `queryClient` 单例。
 */

const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
const adminLayoutSource = readFileSync(
  resolve(process.cwd(), 'src/shared/layouts/AdminLayout.tsx'),
  'utf8',
);

/** 从 PAGE_ELEMENTS 对象字面量里提取 key */
const pageElementKeys = Array.from(
  appSource.matchAll(/^\s*'(\/[^']+)':\s*<(\w+)\s*\/>,?\s*$/gm),
).map((m) => m[1]);

/** 从 LEGACY_REDIRECTS 数组字面量里提取 from → to 映射 */
const legacyRedirectMap = Object.fromEntries(
  Array.from(appSource.matchAll(/\{\s*from:\s*'([^']+)',\s*to:\s*'([^']+)'\s*\}/g)).map((m) => [
    m[1],
    m[2],
  ]),
);

/** 显式挂载的非 PAGE_ELEMENTS 菜单路由 */
const EXPLICIT_NAV_ROUTES = ['settings'];

describe('ADMIN_NAV ↔ App.tsx 路由', () => {
  it('PAGE_ELEMENTS 能被解析出来（防正则失效导致测试假绿）', () => {
    expect(pageElementKeys.length).toBeGreaterThanOrEqual(35);
    expect(pageElementKeys.length).toBeLessThanOrEqual(45);
    expect(pageElementKeys).toContain('/skin-reports');
    expect(pageElementKeys).toContain('/welcome-gifts');
  });

  it('每个菜单页面都有路由元素', () => {
    const missing = ADMIN_NAV_PAGES.map((p) => p.key).filter(
      (key) =>
        !pageElementKeys.includes(key) && !EXPLICIT_NAV_ROUTES.includes(key.replace(/^\//, '')),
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

  it('路由表由 ADMIN_NAV_PAGES 驱动且每条路由均包了 RequirePermission 守卫', () => {
    expect(appSource).toContain('ADMIN_ROUTES.map');
    expect(appSource).toContain('ADMIN_NAV_PAGES');
    expect(appSource).toContain('<RequirePermission page={page}>');
  });

  it('Phase 1 全部合并/更名的旧路由均保留精确重定向', () => {
    const expectedRedirects: Record<string, string> = {
      copilot: '/opsboard?tab=copilot',
      'copilot-analytics': '/opsboard?tab=copilot',
      'llm-usage': '/opsboard?tab=usage',
      segments: '/customer-tags?tab=segments',
      'kf/memories': '/customer-memories?tab=memories',
      'preference-questions': '/customer-memories?tab=preferences',
      levels: '/points?tab=levels',
      gifts: '/points?tab=gifts',
      'itemcode/stores': '/stores',
      employees: '/channel-org?tab=employees',
      'beautician-pairing': '/channel-org?tab=beauticians',
      'itemcode/experts': '/channel-org?tab=beauticians',
      'guide-stores': '/channel-org?tab=dealers-guides',
      'itemcode/dealers': '/channel-org?tab=dealers-guides',
      'wecom-dept-mapping': '/channel-org?tab=dept-mapping',
      'live-code-batch': '/live-codes?tab=store',
      'area-codes': '/live-codes?tab=area',
      'welcome-settings': '/live-codes?tab=welcome',
      'qr-material': '/live-codes?tab=material',
      'skin-service-items': '/products?tab=services',
      'itemcode/products': '/products?tab=itemcode',
      'itemcode/categories': '/products?tab=itemcode',
      'store-visits': '/orders?tab=store-visits',
      'settlement/statements': '/settlement/ledgers?tab=statements',
      'settlement/profit-sharing/returns': '/settlement/profit-sharing?tab=returns',
      'settlement/profit-sharing/bills': '/settlement/profit-sharing?tab=bills',
      'coupon-records': '/coupon-templates?tab=records',
      'marketing-runs': '/marketing-strategies?tab=runs',
      'referral-relations': '/marketing-strategies?tab=referrals',
      'article-comments': '/articles?tab=comments',
      'skin-tips': '/articles?tab=skin-tips',
      'moment-drafts': '/content-tasks?tab=moments',
      'content-assets': '/content-tasks?tab=assets',
      'style-templates': '/content-tasks?tab=templates',
      'kf/queue': '/kf/sessions?tab=queue',
      'staff-task-rules': '/copilot-tasks?tab=rules',
      'service-scenarios': '/copilot-tasks?tab=rules',
      'agent-tools': '/agent-profiles?tab=tools',
      'agent-runs': '/agent-triggers?tab=runs',
      system: '/settings/overview',
      'kf/settings': '/settings/wechat',
      wecom: '/settings/wechat',
      'llm-configs': '/settings/ai',
      'itemcode/sync': '/settings/itemcode',
      'itemcode/events': '/itemcode/inbox?tab=dead-letter',
      'wecom/events': '/notify/records?tab=events',
      'wecom/messages': '/notify/records?tab=messages',
    };

    for (const [from, to] of Object.entries(expectedRedirects)) {
      expect(legacyRedirectMap[from], `缺少旧路由重定向 /${from}`).toBe(to);
    }

    // /settings 嵌套子路由旧路径重定向
    expect(appSource).toContain('path="kf" element={<Navigate to="/settings/wechat" replace />}');
    expect(appSource).toContain('path="rules" element={<Navigate to="/settings/base" replace />}');
    expect(appSource).toContain(
      'path="business" element={<Navigate to="/settings/base" replace />}',
    );
  });

  it('App.tsx 注册客户 360（/customers/:id）与门店 360（/stores/:id）详情路由并复用列表页权限', () => {
    expect(appSource).toContain('path="customers/:id"');
    expect(appSource).toContain('<CustomerDetailPage />');
    expect(appSource).toContain('path="stores/:id"');
    expect(appSource).toContain('<StoreDetailPage />');
  });

  it('App.tsx 应用品牌紫 adminTheme 并复用共享 queryClient 单例', () => {
    expect(appSource).toContain('theme={adminTheme}');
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
    expect(registeredIcons.size).toBeGreaterThanOrEqual(25);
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
