import { describe, expect, it } from 'vitest';
import {
  MASTER_DATA_DOMAINS,
  MASTER_DATA_SETTING_KEYS,
  resolveMasterDataMode,
  resolveMasterDataModes,
} from './masterdata';

describe('resolveMasterDataMode', () => {
  it('默认 LOCAL（总开关未配置/非法值）', () => {
    expect(resolveMasterDataMode(undefined, undefined)).toBe('LOCAL');
    expect(resolveMasterDataMode('', '')).toBe('LOCAL');
    expect(resolveMasterDataMode('bogus', 'INHERIT')).toBe('LOCAL');
  });

  it('INHERIT / 未配置继承总开关', () => {
    expect(resolveMasterDataMode('MONO', undefined)).toBe('MONO');
    expect(resolveMasterDataMode('MONO', 'INHERIT')).toBe('MONO');
    expect(resolveMasterDataMode('LOCAL', 'INHERIT')).toBe('LOCAL');
    expect(resolveMasterDataMode('mono', 'inherit')).toBe('MONO');
  });

  it('显式分域覆盖优先于总开关', () => {
    expect(resolveMasterDataMode('MONO', 'LOCAL')).toBe('LOCAL');
    expect(resolveMasterDataMode('LOCAL', 'MONO')).toBe('MONO');
  });
});

describe('resolveMasterDataModes', () => {
  it('总开关 + 分域覆盖汇总，各域独立解析', () => {
    const values: Record<string, string> = {
      MASTER_DATA_SOURCE: 'MONO',
      MASTER_DATA_MODE_ORG_PERSON: 'INHERIT',
      MASTER_DATA_MODE_STORE_DEALER: 'LOCAL',
      MASTER_DATA_MODE_PRODUCT_DICT: 'MONO',
      // GUIDE_STORE 未配置 → 继承 MONO
    };
    const view = resolveMasterDataModes((key) => values[key]);
    expect(view.source).toBe('MONO');
    expect(view.domains).toEqual({
      ORG_PERSON: 'MONO',
      STORE_DEALER: 'LOCAL',
      PRODUCT_DICT: 'MONO',
      GUIDE_STORE: 'MONO',
    });
    expect(Object.keys(view.domains).sort()).toEqual([...MASTER_DATA_DOMAINS].sort());
    expect(MASTER_DATA_SETTING_KEYS.source).toBe('MASTER_DATA_SOURCE');
  });

  it('热切换：读取函数返回最新值即生效', () => {
    const values: Record<string, string> = { MASTER_DATA_SOURCE: 'LOCAL' };
    const read = (key: string) => values[key];
    expect(resolveMasterDataModes(read).domains.ORG_PERSON).toBe('LOCAL');
    values.MASTER_DATA_SOURCE = 'MONO';
    expect(resolveMasterDataModes(read).domains.ORG_PERSON).toBe('MONO');
    values.MASTER_DATA_MODE_ORG_PERSON = 'LOCAL';
    expect(resolveMasterDataModes(read).domains.ORG_PERSON).toBe('LOCAL');
  });
});
