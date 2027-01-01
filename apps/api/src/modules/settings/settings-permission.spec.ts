import { describe, expect, it } from 'vitest';
import { SETTING_GROUPS } from '@meiliclub/shared';
import { canAccessGroup, permissionOfGroup, readableDomains } from './settings-permission';

/**
 * 平台参数分域授权。
 *
 * 这些是纯函数级测试（不启 Nest 容器）：权限判定逻辑本身就是 `readableDomains` +
 * `requireGroupPermission` 里的两条 if，用真实 SETTING_GROUPS 跑更有价值——
 * 能抓出「加了新配置组但忘了分配 domain 权限」这类漂移。
 */

const user = (permissions: string[]) => ({ permissions, roles: [] });
const superAdmin = { permissions: [], roles: [{ slug: 'super_admin' }] };

describe('平台参数分域', () => {
  it('全部分组都声明了 domain', () => {
    const domains = ['base', 'channel', 'payment', 'ai', 'kf', 'rules', 'itemcode', 'masterdata'];
    for (const group of SETTING_GROUPS) {
      expect(domains).toContain(group.domain);
    }
  });

  it('每个 domain 至少被一个分组使用（不留空域）', () => {
    const used = new Set(SETTING_GROUPS.map((g) => g.domain));
    expect([...used].sort()).toEqual([
      'ai',
      'base',
      'channel',
      'itemcode',
      'kf',
      'masterdata',
      'payment',
      'rules',
    ]);
  });

  it('super_admin 可读全部 8 个域', () => {
    expect(readableDomains(superAdmin).sort()).toEqual([
      'ai',
      'base',
      'channel',
      'itemcode',
      'kf',
      'masterdata',
      'payment',
      'rules',
    ]);
  });

  it('只给 setting:kf:read 的客服主管：只能读客服策略域', () => {
    expect(readableDomains(user(['setting:kf:read']))).toEqual(['kf']);
  });

  it('运营只给 rules：读不到客服策略与渠道凭据', () => {
    const domains = readableDomains(user(['setting:rules:read']));
    expect(domains).toEqual(['rules']);
    expect(domains).not.toContain('channel');
    expect(domains).not.toContain('kf');
  });

  it('没有任何 setting 权限 → 空集（进 /settings 只会看到无权限提示）', () => {
    expect(readableDomains(user(['order:read']))).toEqual([]);
  });

  it('持有 update 但没有 read 时也不可读（读写分离，不隐含）', () => {
    expect(readableDomains(user(['setting:base:update']))).toEqual([]);
  });

  it('旧全局 setting:read 不再授予任何域（迁移由 rbac-migrate-nav.ts 负责展开）', () => {
    expect(readableDomains(user(['setting:read']))).toEqual([]);
  });

  it('只有 channel 权限时读不到 payment（支付设置已自 channel 拆出）', () => {
    const domains = readableDomains(user(['setting:channel:read']));
    expect(domains).toEqual(['channel']);
    expect(domains).not.toContain('payment');
  });

  it('多域权限取并集', () => {
    expect(readableDomains(user(['setting:base:read', 'setting:ai:read'])).sort()).toEqual([
      'ai',
      'base',
    ]);
  });

  it('旧的全局 setting:read 不再授予任何域（迁移由 rbac-migrate-nav.ts 负责展开）', () => {
    expect(readableDomains(user(['setting:read']))).toEqual([]);
  });
});

describe('分组级读写判定', () => {
  it('客服主管：可读写 kf_access/kf_strategy 组，不可读写 wepay 组', () => {
    const u = user(['setting:kf:read', 'setting:kf:update']);
    expect(canAccessGroup(u, 'kf_access', 'read')).toBe(true);
    expect(canAccessGroup(u, 'kf_access', 'update')).toBe(true);
    expect(canAccessGroup(u, 'kf_strategy', 'update')).toBe(true);
    expect(canAccessGroup(u, 'wepay', 'read')).toBe(false);
    expect(canAccessGroup(u, 'wepay', 'update')).toBe(false);
  });

  it('只读权限不能写（读不隐含写）', () => {
    const u = user(['setting:rules:read']);
    expect(canAccessGroup(u, 'points', 'read')).toBe(true);
    expect(canAccessGroup(u, 'points', 'update')).toBe(false);
  });

  it('未知分组返回 false，不会误放行', () => {
    expect(canAccessGroup(superAdmin, 'not-exist', 'read')).toBe(false);
    expect(permissionOfGroup('not-exist', 'read')).toBeNull();
  });

  it('权限字符串按分组实际 domain 生成（跨组同域共享权限）', () => {
    expect(permissionOfGroup('points', 'update')).toBe('setting:rules:update');
    expect(permissionOfGroup('wepay', 'read')).toBe('setting:payment:read');
    expect(permissionOfGroup('aibot', 'update')).toBe('setting:ai:update');
  });
});

describe('配置域业务归属（防归错域）', () => {
  const domainOf = (key: string) => SETTING_GROUPS.find((g) => g.key === key)!.domain;

  it('支付凭据属 payment（独立域，channel 权限不可见）', () => {
    expect(domainOf('wepay')).toBe('payment');
    expect(domainOf('wepay_sp')).toBe('payment');
    expect(domainOf('miniapp')).toBe('channel');
    expect(domainOf('wecom')).toBe('channel');
    expect(domainOf('sidebar')).toBe('channel');
  });

  it('客服接入与接待策略都属 kf（2026-11-19 拆组但域不变）', () => {
    expect(domainOf('kf_access')).toBe('kf');
    expect(domainOf('kf_strategy')).toBe('kf');
  });

  it('LLM 与机器人凭据属 ai', () => {
    expect(domainOf('llm')).toBe('ai');
    expect(domainOf('aibot')).toBe('ai');
  });

  it('发分倍率、群发闸门属 rules', () => {
    expect(domainOf('points')).toBe('rules');
    expect(domainOf('campaign')).toBe('rules');
  });

  it('公网地址与 OSS 属 base', () => {
    expect(domainOf('base')).toBe('base');
    expect(domainOf('storage')).toBe('base');
  });

  it('一物一码中台属 itemcode（独立域，不归微信生态 channel）', () => {
    expect(domainOf('itemcode')).toBe('itemcode');
  });

  it('主数据托管模式属 masterdata（独立域，普通运营权限不可见）', () => {
    expect(domainOf('masterdata')).toBe('masterdata');
    const operator = user(['setting:base:read', 'setting:rules:read', 'setting:itemcode:read']);
    expect(readableDomains(operator)).not.toContain('masterdata');
    expect(canAccessGroup(operator, 'masterdata', 'read')).toBe(false);
    expect(canAccessGroup(operator, 'masterdata', 'update')).toBe(false);
    expect(canAccessGroup(user(['setting:masterdata:read']), 'masterdata', 'update')).toBe(false);
    expect(
      canAccessGroup(
        user(['setting:masterdata:read', 'setting:masterdata:update']),
        'masterdata',
        'update',
      ),
    ).toBe(true);
  });
});
