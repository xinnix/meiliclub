import { describe, expect, it } from 'vitest';
import {
  ADMIN_MODULE_KEYS,
  ADMIN_NAV,
  ADMIN_NAV_PAGES,
  ADMIN_NAV_PERMISSIONS,
  DEFAULT_DISABLED_MODULES,
  GRANT_GROUPS,
  GRANT_PERMISSIONS,
  NON_NAV_PAGE_PERMISSIONS,
  canAccessNavPage,
  canSeeNavPage,
  canSeeNavTab,
  isNavGroup,
  isNavPageModuleEnabled,
  parseEnabledModules,
  resolveNavOpenKeys,
  resolveNavSelectedKey,
} from './admin-nav.js';

describe('ADMIN_NAV 结构（Phase 1 IA 重组）', () => {
  it('路由 key 唯一', () => {
    const keys = ADMIN_NAV_PAGES.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('1 顶级首页 + 9 业务域，页面总数收敛至 36~42 项（Phase 3 补齐测肤洞察后为 40 项）', () => {
    const topLeaves = ADMIN_NAV.filter((e) => !isNavGroup(e));
    const groups = ADMIN_NAV.filter(isNavGroup);
    expect(topLeaves.map((e) => e.key)).toEqual(['/dashboard']);
    expect(groups.map((g) => g.key)).toEqual([
      'boards',
      'customers',
      'stores',
      'commerce',
      'finance',
      'marketing',
      'service',
      'ai',
      'system',
    ]);
    expect(ADMIN_NAV_PAGES.length).toBeGreaterThanOrEqual(36);
    expect(ADMIN_NAV_PAGES.length).toBeLessThanOrEqual(45);
  });

  it('Phase 3 盲区挂载：客户组第 5 项测肤洞察 + 3 个聚合页新 Tab 均已注册', () => {
    const customers = ADMIN_NAV.find((e) => isNavGroup(e) && e.key === 'customers');
    const customerPages = customers && isNavGroup(customers) ? customers.pages : [];
    expect(customerPages.map((p) => p.key)).toEqual([
      '/customers',
      '/customer-tags',
      '/customer-memories',
      '/points',
      '/skin-reports',
    ]);
    expect(customerPages[4].permission).toBe('contact:read');

    const channelOrg = ADMIN_NAV_PAGES.find((p) => p.key === '/channel-org');
    expect(channelOrg?.tabs?.map((t) => t.key)).toEqual([
      'employees',
      'beauticians',
      'dealers-guides',
      'dept-mapping',
      'staff-wallet',
    ]);

    const agentTriggers = ADMIN_NAV_PAGES.find((p) => p.key === '/agent-triggers');
    expect(agentTriggers?.tabs?.map((t) => t.key)).toEqual(['triggers', 'runs', 'staff-runs']);

    const articles = ADMIN_NAV_PAGES.find((p) => p.key === '/articles');
    expect(articles?.tabs?.map((t) => t.key)).toEqual([
      'articles',
      'comments',
      'skin-tips',
      'staff-receipts',
    ]);
  });

  it('组 key 与页面 key 不重名（避免 Menu 选中态串台）', () => {
    const groupKeys = ADMIN_NAV.filter(isNavGroup).map((g) => g.key);
    const pageKeys = new Set(ADMIN_NAV_PAGES.map((p) => p.key));
    for (const g of groupKeys) expect(pageKeys.has(g)).toBe(false);
  });

  it('页面 key 均为绝对路径', () => {
    for (const page of ADMIN_NAV_PAGES) expect(page.key.startsWith('/')).toBe(true);
  });

  it('组内页面的 section 必须在组声明的 sections 中', () => {
    for (const entry of ADMIN_NAV) {
      if (!isNavGroup(entry)) continue;
      const declared = new Set((entry.sections ?? []).map((s) => s.key));
      for (const page of entry.pages) {
        if (page.section) expect(declared.has(page.section)).toBe(true);
      }
    }
  });

  it('组至少一个页面（空组会把 antd Menu 渲染成死节点）', () => {
    for (const entry of ADMIN_NAV) {
      if (isNavGroup(entry)) expect(entry.pages.length).toBeGreaterThan(0);
    }
  });

  it('获客码中心聚合 6 个 Tab（门店活码/企微活码/区域码/门店群/加好友欢迎语/小程序物料码）', () => {
    const liveCodes = ADMIN_NAV_PAGES.find((p) => p.key === '/live-codes');
    expect(liveCodes?.label).toBe('获客码中心');
    expect(liveCodes?.tabs?.map((t) => t.key)).toEqual([
      'store',
      'wecom',
      'area',
      'group',
      'welcome',
      'material',
    ]);
    expect(ADMIN_NAV_PAGES.find((p) => p.key === '/live-code-batch')).toBeUndefined();
    expect(ADMIN_NAV_PAGES.find((p) => p.key === '/area-codes')).toBeUndefined();
    expect(ADMIN_NAV_PAGES.find((p) => p.key === '/welcome-settings')).toBeUndefined();
    expect(ADMIN_NAV_PAGES.find((p) => p.key === '/qr-material')).toBeUndefined();
  });

  it('资金与分账独立升为一级域（4 项聚合页）', () => {
    const finance = ADMIN_NAV.find((e) => isNavGroup(e) && e.key === 'finance');
    expect(finance && isNavGroup(finance)).toBe(true);
    const pages = isNavGroup(finance!) ? finance.pages : [];
    expect(pages.map((p) => p.key)).toEqual([
      '/merchants',
      '/settlement/rules',
      '/settlement/ledgers',
      '/settlement/profit-sharing',
    ]);
    expect(pages.find((p) => p.key === '/settlement/ledgers')?.tabs?.map((t) => t.key)).toEqual([
      'ledgers',
      'store-settlements',
      'statements',
    ]);
    expect(
      pages.find((p) => p.key === '/settlement/profit-sharing')?.tabs?.map((t) => t.key),
    ).toEqual(['orders', 'returns', 'bills']);
  });
});

describe('实例级模块开关（Feature Flags）', () => {
  it('默认关闭 3 个可选底座模块；contentStudio（AI 内容工坊）默认启用', () => {
    expect(ADMIN_MODULE_KEYS).toEqual(['pos', 'externalOrder', 'contentStudio', 'styleTraining']);
    expect(DEFAULT_DISABLED_MODULES).toEqual(['pos', 'externalOrder', 'styleTraining']);

    // 即使不配置 VITE_ENABLED_MODULES，contentStudio 页面也默认启用
    const contentPage = ADMIN_NAV_PAGES.find((p) => p.key === '/content-tasks')!;
    expect(contentPage.module).toBe('contentStudio');
    expect(isNavPageModuleEnabled(contentPage, parseEnabledModules(''))).toBe(true);
  });

  it('parseEnabledModules 支持空值、逗号分隔、all、* 与忽略非法项', () => {
    expect([...parseEnabledModules()]).toEqual([]);
    expect([...parseEnabledModules('')]).toEqual([]);
    expect([...parseEnabledModules('   ')]).toEqual([]);
    expect([...parseEnabledModules('pos, contentStudio , unknown')]).toEqual([
      'pos',
      'contentStudio',
    ]);
    expect([...parseEnabledModules('all')]).toEqual([...ADMIN_MODULE_KEYS]);
    expect([...parseEnabledModules('ALL')]).toEqual([...ADMIN_MODULE_KEYS]);
    expect([...parseEnabledModules('*')]).toEqual([...ADMIN_MODULE_KEYS]);
  });

  it('isNavPageModuleEnabled 对无 module 页面恒为 true，对挂 module 页面按开关判定', () => {
    const posPage = ADMIN_NAV_PAGES.find((p) => p.key === '/pos')!;
    const orderPage = ADMIN_NAV_PAGES.find((p) => p.key === '/orders')!;
    expect(posPage.module).toBe('pos');
    expect(isNavPageModuleEnabled(orderPage)).toBe(true);
    expect(isNavPageModuleEnabled(orderPage, new Set())).toBe(true);
    expect(isNavPageModuleEnabled(posPage)).toBe(false);
    expect(isNavPageModuleEnabled(posPage, new Set())).toBe(false);
    expect(isNavPageModuleEnabled(posPage, parseEnabledModules('pos'))).toBe(true);
    expect(isNavPageModuleEnabled(posPage, parseEnabledModules('all'))).toBe(true);
  });

  it('即使对 super_admin，被模块开关关闭的页面在侧边栏也不可见，但直链权限判定仍放行', () => {
    const superAdmin = { permissions: [], roles: [{ slug: 'super_admin' }] };
    const defaultOff = parseEnabledModules('');
    const posPage = ADMIN_NAV_PAGES.find((p) => p.key === '/pos')!;
    const extOrderPage = ADMIN_NAV_PAGES.find((p) => p.key === '/external-orders')!;
    const contentPage = ADMIN_NAV_PAGES.find((p) => p.key === '/content-tasks')!;
    const stylePage = ADMIN_NAV_PAGES.find((p) => p.key === '/kf/style')!;

    for (const page of [posPage, extOrderPage, stylePage]) {
      expect(canSeeNavPage(page, superAdmin, defaultOff)).toBe(false);
      // 直链路由守卫（不传 enabledModules 或调 canAccessNavPage）仍受权限放行
      expect(canAccessNavPage(page, superAdmin)).toBe(true);
      expect(canSeeNavPage(page, superAdmin)).toBe(true);
    }

    // contentStudio 已移出默认禁用列表：不配置 VITE_ENABLED_MODULES 也可见
    expect(canSeeNavPage(contentPage, superAdmin, defaultOff)).toBe(true);
    expect(canAccessNavPage(contentPage, superAdmin)).toBe(true);

    // 开启 pos 后仅 pos 可见
    const posOn = parseEnabledModules('pos');
    expect(canSeeNavPage(posPage, superAdmin, posOn)).toBe(true);
    expect(canSeeNavPage(extOrderPage, superAdmin, posOn)).toBe(false);

    // 默认可见菜单数量 = 全部页面 - 3 个默认关闭的模块开关项
    const defaultVisibleForSuper = ADMIN_NAV_PAGES.filter((p) =>
      canSeeNavPage(p, superAdmin, defaultOff),
    );
    expect(defaultVisibleForSuper.length).toBe(ADMIN_NAV_PAGES.length - 3);
  });
});

describe('ADMIN_NAV ↔ GRANT_GROUPS 对齐', () => {
  it('页面上每个 permission / anyPermissions 都必须在可授予清单里（否则角色页勾不到 → 永久不可见）', () => {
    const grantable = new Set(GRANT_PERMISSIONS);
    const missing = ADMIN_NAV_PERMISSIONS.filter((p) => !grantable.has(p));
    expect(missing).toEqual([]);
  });

  it('可授予清单里不应有完全不参与导航的孤立 read 权限', () => {
    const navPermissions = new Set(ADMIN_NAV_PERMISSIONS);
    const readOnly = GRANT_PERMISSIONS.filter((p) => p.endsWith(':read'));
    const exempt = new Set(NON_NAV_PAGE_PERMISSIONS);
    const orphan = readOnly.filter((p) => !navPermissions.has(p) && !exempt.has(p));
    expect(orphan).toEqual([]);
  });

  it('GRANT_GROUPS key 与 ADMIN_NAV 组 key 一一对应', () => {
    const navGroups = new Set(ADMIN_NAV.filter(isNavGroup).map((g) => g.key));
    for (const group of GRANT_GROUPS) {
      if (group.key === 'ungrouped') continue;
      expect(navGroups.has(group.key)).toBe(true);
    }
    expect(GRANT_GROUPS.map((g) => g.key)).toEqual(ADMIN_NAV.filter(isNavGroup).map((g) => g.key));
  });

  it('同一 resource 的 action 不重复', () => {
    const seen = new Set<string>();
    for (const group of GRANT_GROUPS) {
      for (const res of group.resources) {
        for (const action of res.actions) {
          const key = `${res.resource}:${action.action}`;
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }
    }
  });

  it('contacttag:review 与 payment 配置域及 welcomeGift 均已登记在 GRANT_GROUPS', () => {
    expect(GRANT_PERMISSIONS).toContain('contacttag:review');
    expect(GRANT_PERMISSIONS).toContain('setting:payment:read');
    expect(GRANT_PERMISSIONS).toContain('setting:payment:update');
    expect(GRANT_PERMISSIONS).toContain('welcomeGift:read');
    expect(GRANT_PERMISSIONS).toContain('welcomeGift:create');
    expect(GRANT_PERMISSIONS).toContain('welcomeGift:update');
    expect(GRANT_PERMISSIONS).toContain('welcomeGift:delete');
  });

  it('所有声明的权限均符合 resource:action 格式（供 seed 与一致性校验拆分）', () => {
    const declared = new Set([...ADMIN_NAV_PERMISSIONS, ...GRANT_PERMISSIONS]);
    for (const perm of declared) {
      const idx = perm.lastIndexOf(':');
      expect(idx, `${perm} 缺少冒号分隔符`).toBeGreaterThan(0);
      expect(perm.slice(0, idx).length, `${perm} resource 为空`).toBeGreaterThan(0);
      expect(perm.slice(idx + 1).length, `${perm} action 为空`).toBeGreaterThan(0);
    }
  });
});

describe('canSeeNavPage / anyPermissions / canSeeNavTab 判定链', () => {
  const page = (permission: string | string[] | null, anyPermissions?: string[]) => ({
    key: '/x',
    label: 'X',
    icon: 'X',
    permission,
    anyPermissions,
  });

  it('permission=null 且无 anyPermissions 登录即可见', () => {
    expect(canSeeNavPage(page(null), { permissions: [] })).toBe(true);
  });

  it('持有权限即可见，缺少不可见', () => {
    expect(canSeeNavPage(page('order:read'), { permissions: ['order:read'] })).toBe(true);
    expect(canSeeNavPage(page('order:read'), { permissions: ['product:read'] })).toBe(false);
  });

  it('anyPermissions：多 Tab 聚合页具备任一子 Tab 权限即可见', () => {
    const opsboard = ADMIN_NAV_PAGES.find((p) => p.key === '/opsboard')!;
    expect(canSeeNavPage(opsboard, { permissions: ['copilot:read'] })).toBe(true);
    expect(canSeeNavPage(opsboard, { permissions: ['llmusage:read'] })).toBe(true);
    expect(canSeeNavPage(opsboard, { permissions: ['order:read'] })).toBe(false);

    const points = ADMIN_NAV_PAGES.find((p) => p.key === '/points')!;
    expect(canSeeNavPage(points, { permissions: ['gift:read'] })).toBe(true);
    expect(canSeeNavPage(points, { permissions: ['level:read'] })).toBe(true);
    expect(canSeeNavPage(points, { permissions: ['order:read'] })).toBe(false);
  });

  it('canSeeNavTab 精确按子 Tab 权限裁剪', () => {
    const opsboard = ADMIN_NAV_PAGES.find((p) => p.key === '/opsboard')!;
    const [overview, copilot, usage] = opsboard.tabs!;
    const copilotOnly = { permissions: ['copilot:read'] };
    expect(canSeeNavTab(overview, opsboard, copilotOnly)).toBe(false);
    expect(canSeeNavTab(copilot, opsboard, copilotOnly)).toBe(true);
    expect(canSeeNavTab(usage, opsboard, copilotOnly)).toBe(false);
  });

  it('/settings 支持 7 个配置域 + system:read + llmconfig:read + itemcode:read 任一准入', () => {
    const settings = ADMIN_NAV_PAGES.find((p) => p.key === '/settings')!;
    for (const perm of [
      'system:read',
      'setting:base:read',
      'setting:channel:read',
      'setting:payment:read',
      'setting:ai:read',
      'setting:kf:read',
      'setting:rules:read',
      'setting:itemcode:read',
      'llmconfig:read',
      'itemcode:read',
    ]) {
      expect(canSeeNavPage(settings, { permissions: [perm] }), perm).toBe(true);
    }
    expect(canSeeNavPage(settings, { permissions: ['order:read'] })).toBe(false);
  });

  it('super_admin 无模块限制时整站放行', () => {
    expect(
      canSeeNavPage(page('role:read'), { permissions: [], roles: [{ slug: 'super_admin' }] }),
    ).toBe(true);
  });
});

describe('路由解析', () => {
  it('子路径高亮对应菜单项', () => {
    expect(resolveNavSelectedKey('/kf/sessions/abc123')).toBe('/kf/sessions');
    expect(resolveNavSelectedKey('/settings/base')).toBe('/settings');
    expect(resolveNavSelectedKey('/orders/ord_1')).toBe('/orders');
    expect(resolveNavSelectedKey('/roles/role_1')).toBe('/roles');
  });

  it('最长前缀优先', () => {
    expect(resolveNavSelectedKey('/kf/style/new')).toBe('/kf/style');
    expect(resolveNavSelectedKey('/settlement/profit-sharing')).toBe('/settlement/profit-sharing');
    expect(resolveNavSelectedKey('/settlement/ledgers')).toBe('/settlement/ledgers');
  });

  it('未命中时回落到原路径', () => {
    expect(resolveNavSelectedKey('/nope')).toBe('/nope');
  });

  it('默认展开返回全部命中组', () => {
    expect(resolveNavOpenKeys('/kf/sessions')).toEqual(['service']);
    expect(resolveNavOpenKeys('/settlement/rules')).toEqual(['finance']);
    expect(resolveNavOpenKeys('/store-health')).toEqual(['stores']);
    expect(resolveNavOpenKeys('/adsmin')).toEqual([]);
  });
});
