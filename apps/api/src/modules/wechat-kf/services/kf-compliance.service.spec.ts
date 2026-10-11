import { describe, expect, it, vi } from 'vitest';
import { KfComplianceService } from './kf-compliance.service';

/**
 * KF 合规输出红线（机制硬编码+词表可配）：
 * 内置默认词表 ∪ 平台参数词表合并生效；子串匹配大小写不敏感；开关可关。
 */

function createService(settingsMap: Record<string, string | undefined> = {}) {
  const settings = { get: vi.fn((key: string) => settingsMap[key]) };
  return { service: new KfComplianceService(settings as any), settings };
}

describe('KfComplianceService', () => {
  it('内置默认词表命中：广告法/医疗/绝对化用语 → ok:false + 命中词去重', () => {
    const { service } = createService();
    const r = service.check('这款精华是最好的，能根治敏感肌');
    expect(r).toEqual({ ok: false, words: ['最好', '根治'] });
  });

  it('平台参数词表合并生效；大小写不敏感', () => {
    const { service } = createService({
      KF_COMPLIANCE_BLOCKED_WORDS: '限时秒杀\nVIP价',
    });
    expect(service.check('现在参与限时秒杀活动')).toEqual({ ok: false, words: ['限时秒杀'] });
    expect(service.check('现在买VIP价套餐')).toEqual({ ok: false, words: ['VIP价'] });
    expect(service.check('正常回答')).toEqual({ ok: true });
  });

  it('多词命中去重；空文本恒 ok', () => {
    const { service } = createService();
    expect(service.check('最好第一')).toEqual({ ok: false, words: ['最好', '第一'] });
    expect(service.check('')).toEqual({ ok: true });
  });

  it('KF_COMPLIANCE_ENABLED=false → 跳过检查', () => {
    const { service } = createService({ KF_COMPLIANCE_ENABLED: 'false' });
    expect(service.isEnabled()).toBe(false);
    expect(service.check('最好的')).toEqual({ ok: true });
  });

  it('兜底话术：平台参数优先，留空用内置默认', () => {
    const { service } = createService({ KF_COMPLIANCE_FALLBACK_REPLY: '转顾问确认' });
    expect(service.fallbackReply()).toBe('转顾问确认');
    const { service: s2 } = createService();
    expect(s2.fallbackReply()).toContain('专属顾问');
  });
});
