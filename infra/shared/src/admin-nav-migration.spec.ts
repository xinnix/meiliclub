import { describe, expect, it } from 'vitest';
import {
  ADMIN_NAV_PAGES,
  GRANT_PERMISSIONS,
  MENU_PERMISSION_MIGRATION_MAP,
  SETTING_DOMAIN_KEYS,
  canSeeNavPage,
  isSuperAdminUser,
} from './admin-nav.js';

/**
 * RBAC 迁移映射的静态校验。
 *
 * 映射表 `MENU_PERMISSION_MIGRATION_MAP` 定义在 shared，迁移脚本与本节测试共用同一份，
 * 避免「测的和实际跑的不是一张表」。本测试校验它与 ADMIN_NAV / GRANT_GROUPS 一致，
 * 确保迁移后角色不会丢失可见页面、也不会被悄悄提权。
 */

const MAPPING = MENU_PERMISSION_MIGRATION_MAP;
const SETTING_DOMAINS = SETTING_DOMAIN_KEYS;

/** 页面可见页列表（不带模块过滤，检验权限映射本身完整性） */
const pagesVisibleTo = (permissions: string[]) =>
  ADMIN_NAV_PAGES.filter((p) => canSeeNavPage(p, { permissions, roles: [] })).map((p) => p.key);

describe('RBAC 迁移映射', () => {
  it('每个映射目标都是可授予权限（否则角色页看不到、无法再调整）', () => {
    const grantable = new Set(GRANT_PERMISSIONS);
    const bad: string[] = [];
    for (const [old, targets] of Object.entries(MAPPING)) {
      for (const t of targets) if (!grantable.has(t)) bad.push(`${old} → ${t}`);
    }
    expect(bad).toEqual([]);
  });

  it('映射目标都是 :read 权限（迁移只保可见范围，不擅自提权写操作）', () => {
    const nonRead: string[] = [];
    for (const [old, targets] of Object.entries(MAPPING)) {
      for (const t of targets) if (!t.endsWith(':read')) nonRead.push(`${old} → ${t}`);
    }
    expect(nonRead).toEqual([]);
  });

  it('旧组权限映射后覆盖对应的新聚合入口（不丢菜单）', () => {
    const groupPages: Record<string, string[]> = {
      'menu:insight': ['/agent-chat', '/opsboard', '/agent-triggers'],
      'menu:customer': ['/customers', '/customer-tags', '/customer-memories'],
      'menu:commerce': ['/orders', '/products', '/external-orders'],
      'menu:membership': ['/points', '/coupon-templates'],
      'menu:marketing': [
        '/content-tasks',
        '/campaigns',
        '/articles',
        '/live-codes',
        '/marketing-strategies',
      ],
      'menu:service': ['/kf/sessions', '/kf/accounts', '/copilot-tasks', '/opsboard', '/kf/style'],
      'menu:ai': ['/settings', '/agent-profiles', '/agent-triggers', '/knowledge', '/opsboard'],
      'menu:wecom': ['/channel-org', '/notify/records'],
      'menu:settings': ['/settings', '/notify/records', '/admins', '/roles'],
    };

    for (const [old, expectedPages] of Object.entries(groupPages)) {
      const visible = pagesVisibleTo(MAPPING[old]);
      const missing = expectedPages.filter((p) => !visible.includes(p));
      expect(missing, `${old} 迁移后丢失页面`).toEqual([]);
    }
  });

  it('menu:settings 迁移后能进 /settings（配置域任一即可，且含 payment）', () => {
    const visible = pagesVisibleTo(MAPPING['menu:settings']);
    expect(visible).toContain('/settings');
    expect(MAPPING['menu:settings']).toContain('setting:payment:read');
  });

  it('setting:read → 6 个配置域 read（旧全局配置读者迁移后仍可看全部域，含 payment）', () => {
    const migrated = SETTING_DOMAINS.map((d) => `setting:${d}:read`);
    expect(SETTING_DOMAINS).toContain('payment');
    expect(migrated).toContain('setting:payment:read');
    expect(pagesVisibleTo(migrated)).toContain('/settings');
  });

  it('僵尸菜单权限映射到空集（页面已删除）', () => {
    expect(MAPPING['menu:agents']).toEqual([]);
    expect(MAPPING['menu:landinglead']).toEqual([]);
  });
});

describe('迁移后的判定链修复', () => {
  it('只给 menu:customer + contact:read 的角色（旧 ops_test）：迁移后不再出现「可见但 403」', () => {
    const before = ['menu:customer', 'contact:read', 'contacttag:read'];
    const beforeVisibleWithoutGroup = pagesVisibleTo(['contact:read', 'contacttag:read']);
    // 工作台 permission=null 恒可见；客户组内含客户管理 / 标签与分群 / 画像与记忆 / 测肤洞察
    expect(beforeVisibleWithoutGroup).toEqual([
      '/dashboard',
      '/customers',
      '/customer-tags',
      '/customer-memories',
      '/skin-reports',
    ]);

    const migrated = [...new Set([...before, ...MAPPING['menu:customer']])];
    const afterVisible = pagesVisibleTo(migrated);
    expect(afterVisible).toEqual([
      '/dashboard',
      '/customers',
      '/customer-tags',
      '/customer-memories',
      '/skin-reports',
    ]);
  });

  it('super_admin 权限判定无条件全放行', () => {
    expect(isSuperAdminUser({ roles: [{ slug: 'super_admin' }] })).toBe(true);
    expect(
      ADMIN_NAV_PAGES.every((p) => canSeeNavPage(p, { roles: [{ slug: 'super_admin' }] })),
    ).toBe(true);
  });
});
