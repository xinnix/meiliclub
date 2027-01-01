import { describe, expect, it } from 'vitest';
import { MasterDataGuardService } from './master-data-guard.service';

function createGuard(initial: Record<string, string> = {}) {
  const values: Record<string, string> = { ...initial };
  const settings: any = { get: (key: string) => values[key] };
  const guard = new MasterDataGuardService(settings);
  return { guard, values };
}

describe('MasterDataGuardService', () => {
  it('默认 LOCAL（未配置任何参数）', () => {
    const { guard } = createGuard();
    expect(guard.getMode('ORG_PERSON')).toBe('LOCAL');
    expect(guard.getMode('STORE_DEALER')).toBe('LOCAL');
    expect(guard.isMono('ORG_PERSON')).toBe(false);
    expect(() => guard.assertDomainEditable('ORG_PERSON', 'update')).not.toThrow();
  });

  it('总模式 MONO + 分域 INHERIT：继承为 MONO', () => {
    const { guard } = createGuard({
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_ORG_PERSON: 'INHERIT',
      MASTER_DATA_MODE_STORE_DEALER: 'INHERIT',
    });
    expect(guard.getMode('ORG_PERSON')).toBe('MONO');
    expect(guard.getMode('STORE_DEALER')).toBe('MONO');
    // 未配置的分域同样继承总模式
    expect(guard.getMode('GUIDE_STORE')).toBe('MONO');
  });

  it('分域显式覆盖优先于总开关', () => {
    const { guard } = createGuard({
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_ORG_PERSON: 'LOCAL',
      MASTER_DATA_MODE_STORE_DEALER: 'MONO',
      MASTER_DATA_MODE_GUIDE_STORE: 'LOCAL',
    });
    expect(guard.getMode('ORG_PERSON')).toBe('LOCAL');
    expect(guard.getMode('STORE_DEALER')).toBe('MONO');
    expect(guard.getMode('GUIDE_STORE')).toBe('LOCAL');
    // 总开关 LOCAL 时显式 MONO 也可覆盖
    expect(
      createGuard({
        MASTER_DATA_SOURCE: 'LOCAL',
        MASTER_DATA_MODE_PRODUCT_DICT: 'MONO',
      }).guard.getMode('PRODUCT_DICT'),
    ).toBe('MONO');
  });

  it('热切换：SettingsService 最新值变化后下一次 getMode 立即生效', () => {
    const { guard, values } = createGuard({ MASTER_DATA_SOURCE: 'LOCAL' });
    expect(guard.getMode('ORG_PERSON')).toBe('LOCAL');
    values.MASTER_DATA_SOURCE = 'MONO';
    expect(guard.getMode('ORG_PERSON')).toBe('MONO');
    values.MASTER_DATA_MODE_ORG_PERSON = 'LOCAL';
    expect(guard.getMode('ORG_PERSON')).toBe('LOCAL');
    values.MASTER_DATA_MODE_ORG_PERSON = 'INHERIT';
    values.MASTER_DATA_SOURCE = 'LOCAL';
    expect(guard.getMode('ORG_PERSON')).toBe('LOCAL');
  });

  it('getAllModes 返回总模式与各域生效模式（与前端展示同口径）', () => {
    const { guard } = createGuard({
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_STORE_DEALER: 'LOCAL',
    });
    expect(guard.getAllModes()).toEqual({
      source: 'MONO',
      domains: {
        ORG_PERSON: 'MONO',
        STORE_DEALER: 'LOCAL',
        PRODUCT_DICT: 'MONO',
        GUIDE_STORE: 'MONO',
      },
    });
  });

  it('MONO 写拒绝：409 BusinessException，errorCode=MASTER_DATA_READONLY，details 带 domain', () => {
    const { guard } = createGuard({ MASTER_DATA_SOURCE: 'MONO' });
    let caught: any;
    try {
      guard.assertDomainEditable('STORE_DEALER', 'update');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeDefined();
    expect(caught.getStatus()).toBe(409);
    expect(caught.errorCode).toBe('MASTER_DATA_READONLY');
    expect(caught.message).toContain('该数据由上游 Mono 主数据同步维护，后台只读');
    expect(caught.message).toContain('LOCAL');
    expect(caught.details).toMatchObject({ domain: 'STORE_DEALER', action: 'update' });
  });

  it('批量冲突：冲突 id 列入 details 与 message', () => {
    const { guard } = createGuard({ MASTER_DATA_SOURCE: 'MONO' });
    try {
      guard.assertDomainEditable('STORE_DEALER', 'deleteMany', { conflictIds: ['s1', 's2'] });
      throw new Error('should throw');
    } catch (e: any) {
      expect(e.errorCode).toBe('MASTER_DATA_READONLY');
      expect(e.details.conflictIds).toEqual(['s1', 's2']);
      expect(e.message).toContain('s1, s2');
    }
  });
});
