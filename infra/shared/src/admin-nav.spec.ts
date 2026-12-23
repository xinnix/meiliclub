import { describe, expect, it } from 'vitest';
import {
  ADMIN_NAV,
  ADMIN_NAV_PAGES,
  ADMIN_NAV_PERMISSIONS,
  GRANT_GROUPS,
  GRANT_PERMISSIONS,
  NON_NAV_PAGE_PERMISSIONS,
  canSeeNavPage,
  isNavGroup,
  resolveNavOpenKeys,
  resolveNavSelectedKey,
} from './admin-nav.js';

describe('ADMIN_NAV 结构', () => {
  it('路由 key 唯一', () => {
    const keys = ADMIN_NAV_PAGES.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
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

  it('获客码分组：活码 → 区域码 → 加好友欢迎语 → 小程序物料（门店活码批量并入 /live-codes）', () => {
    const stores = ADMIN_NAV.find((e) => isNavGroup(e) && e.key === 'stores');
    expect(stores && isNavGroup(stores)).toBe(true);
    const codesPages = isNavGroup(stores!)
      ? stores!.pages.filter((p) => p.section === 'codes').map((p) => p.key)
      : [];
    expect(codesPages).toEqual(['/live-codes', '/area-codes', '/welcome-settings', '/qr-material']);
    expect(ADMIN_NAV_PAGES.find((p) => p.key === '/live-codes')?.label).toBe('活码');
    expect(ADMIN_NAV_PAGES.find((p) => p.key === '/live-code-batch')).toBeUndefined();
  });

  it('组至少一个页面（空组会把 antd Menu 渲染成死节点）', () => {
    for (const entry of ADMIN_NAV) {
      if (isNavGroup(entry)) expect(entry.pages.length).toBeGreaterThan(0);
    }
  });
});

describe('ADMIN_NAV ↔ GRANT_GROUPS 对齐', () => {
  it('页面上每个 permission 都必须在可授予清单里（否则角色页勾不到 → 永久不可见）', () => {
    const grantable = new Set(GRANT_PERMISSIONS);
    const missing = ADMIN_NAV_PERMISSIONS.filter((p) => !grantable.has(p));
    expect(missing).toEqual([]);
  });

  it('可授予清单里不应有完全不参与导航的孤立权限（新增资源时必须同步页面或标注豁免）', () => {
    const navPermissions = new Set(ADMIN_NAV_PERMISSIONS);
    // 操作级权限（写动作）天然不出现在导航里，只校验 read 类
    const readOnly = GRANT_PERMISSIONS.filter((p) => p.endsWith(':read'));
    const exempt = new Set(NON_NAV_PAGE_PERMISSIONS);
    const orphan = readOnly.filter((p) => !navPermissions.has(p) && !exempt.has(p));
    expect(orphan).toEqual([]);
  });

  it('GROUP key 与 ADMIN_NAV 组 key 一一对应', () => {
    const navGroups = new Set(ADMIN_NAV.filter(isNavGroup).map((g) => g.key));
    for (const group of GRANT_GROUPS) {
      if (group.key === 'ungrouped') continue;
      expect(navGroups.has(group.key)).toBe(true);
    }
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

  it('contacttag:review 已登记在 GRANT_GROUPS（匹配客户标签待审词审批守卫）', () => {
    expect(GRANT_PERMISSIONS).toContain('contacttag:review');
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

describe('canSeeNavPage 判定链', () => {
  const page = (permission: string | string[] | null) => ({
    key: '/x',
    label: 'X',
    icon: 'X',
    permission,
  });

  it('permission=null 登录即可见', () => {
    expect(canSeeNavPage(page(null), { permissions: [] })).toBe(true);
  });

  it('持有权限即可见', () => {
    expect(canSeeNavPage(page('order:read'), { permissions: ['order:read'] })).toBe(true);
  });

  it('缺少权限不可见', () => {
    expect(canSeeNavPage(page('order:read'), { permissions: ['product:read'] })).toBe(false);
  });

  it('数组权限：任一命中即可见（/settings 分域）', () => {
    const settings = page(['setting:base:read', 'setting:rules:read']);
    expect(canSeeNavPage(settings, { permissions: ['setting:rules:read'] })).toBe(true);
    expect(canSeeNavPage(settings, { permissions: ['setting:ai:read'] })).toBe(false);
  });

  it('settlement 六个分账页面挂在 commerce → fund，按 settlement:read 显隐', () => {
    const commerce = ADMIN_NAV.find((e) => isNavGroup(e) && e.key === 'commerce');
    expect(commerce && isNavGroup(commerce) && commerce.sections?.map((s) => s.key)).toContain(
      'fund',
    );
    const pages = isNavGroup(commerce!) ? commerce.pages : [];
    for (const key of [
      '/settlement/rules',
      '/settlement/ledgers',
      '/settlement/statements',
      '/settlement/profit-sharing',
      '/settlement/profit-sharing/returns',
      '/settlement/profit-sharing/bills',
    ]) {
      const page = pages.find((p) => p.key === key);
      expect(page, `${key} 未挂载到 commerce`).toBeDefined();
      expect(page?.section).toBe('fund');
      expect(page?.permission).toBe('settlement:read');
      expect(canSeeNavPage(page!, { permissions: ['settlement:read'] })).toBe(true);
      expect(canSeeNavPage(page!, { permissions: ['order:read'] })).toBe(false);
    }
    // 执行侧二级路径各自独立成项，最长前缀命中自身
    expect(resolveNavSelectedKey('/settlement/profit-sharing/returns')).toBe(
      '/settlement/profit-sharing/returns',
    );
    expect(NON_NAV_PAGE_PERMISSIONS).not.toContain('settlement:read');
  });

  it('kf 配置域回归 /settings（2026-11-19 撤销独立页，权限串不变）', () => {
    const settings = ADMIN_NAV_PAGES.find((p) => p.key === '/settings');
    expect(Array.isArray(settings?.permission)).toBe(true);
    expect((settings!.permission as string[]).includes('setting:kf:read')).toBe(true);
    expect(ADMIN_NAV_PAGES.find((p) => p.key === '/kf/settings')).toBeUndefined();
    expect(canSeeNavPage(settings!, { permissions: ['setting:kf:read'] })).toBe(true);
    expect(canSeeNavPage(settings!, { permissions: ['setting:ai:read'] })).toBe(true);
  });

  it('payment 配置域（2026-12-20 自 channel 拆出）可进 /settings 且是可授予资源', () => {
    const settings = ADMIN_NAV_PAGES.find((p) => p.key === '/settings');
    expect((settings!.permission as string[]).includes('setting:payment:read')).toBe(true);
    expect(canSeeNavPage(settings!, { permissions: ['setting:payment:read'] })).toBe(true);
    expect(GRANT_PERMISSIONS).toContain('setting:payment:read');
    expect(GRANT_PERMISSIONS).toContain('setting:payment:update');
    const channelGrant = GRANT_GROUPS.flatMap((g) => g.resources).find(
      (r) => r.resource === 'setting:channel',
    );
    expect(channelGrant?.label).not.toContain('支付');
  });

  it('super_admin 整站放行', () => {
    expect(
      canSeeNavPage(page('role:read'), { permissions: [], roles: [{ slug: 'super_admin' }] }),
    ).toBe(true);
  });
});

describe('路由解析', () => {
  it('子路径高亮对应菜单项', () => {
    expect(resolveNavSelectedKey('/kf/sessions/abc123')).toBe('/kf/sessions');
    expect(resolveNavSelectedKey('/settings/base')).toBe('/settings');
    expect(resolveNavSelectedKey('/roles')).toBe('/roles');
  });

  it('最长前缀优先（/kf/sessions 不会被 /kf 之类短前缀抢走）', () => {
    expect(resolveNavSelectedKey('/kf/style/new')).toBe('/kf/style');
    expect(resolveNavSelectedKey('/wecom/messages')).toBe('/wecom/messages');
    expect(resolveNavSelectedKey('/wecom/events')).toBe('/wecom/events');
  });

  it('未命中时回落到原路径', () => {
    expect(resolveNavSelectedKey('/nope')).toBe('/nope');
  });

  it('默认展开返回全部命中组（修复原实现只展开首个）', () => {
    expect(resolveNavOpenKeys('/kf/sessions')).toEqual(['service']);
    expect(resolveNavOpenKeys('/adsmin')).toEqual([]);
  });
});
