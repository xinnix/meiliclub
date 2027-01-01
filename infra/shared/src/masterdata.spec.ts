import { describe, expect, it } from 'vitest';
import {
  MASTER_DATA_DOMAINS,
  MASTER_DATA_SETTING_KEYS,
  classifyMasterDataSwitch,
  parsePersonMasterReconcileState,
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

describe('classifyMasterDataSwitch（软门禁口径）', () => {
  const okDicts = [
    { dictType: 'dealers' as const, rows: 10, lastStatus: 'OK' },
    { dictType: 'experts' as const, rows: 5, lastStatus: 'OK' },
    { dictType: 'products' as const, rows: 20, lastStatus: 'OK' },
  ];

  it('无阻断时两类清单均为空', () => {
    const res = classifyMasterDataSwitch({
      itemcodeEnabled: true,
      configGaps: [],
      dicts: okDicts,
      conflicts: 0,
      localOnly: 0,
    });
    expect(res.structuralBlockers).toEqual([]);
    expect(res.softBlockers).toEqual([]);
  });

  it('结构性硬阻断：未启用 / 凭据缺失 / 字典 0 行或非 OK 状态', () => {
    const res = classifyMasterDataSwitch({
      itemcodeEnabled: false,
      configGaps: ['ITEMCODE_APP_ID'],
      dicts: [
        { dictType: 'dealers', rows: 0, lastStatus: 'NEVER' },
        { dictType: 'experts', rows: 5, lastStatus: 'ERROR' },
        { dictType: 'products', rows: 20, lastStatus: 'OK' },
      ],
      conflicts: 0,
      localOnly: 0,
    });
    const text = res.structuralBlockers.join('\n');
    expect(text).toContain('ITEMCODE_ENABLED');
    expect(text).toContain('ITEMCODE_APP_ID');
    expect(text).toContain('经销商 / 门店字典为 0 行');
    expect(text).toContain('经销商 / 门店字典最近同步状态为 NEVER');
    expect(text).toContain('美容师字典最近同步状态为 ERROR');
    expect(res.softBlockers).toEqual([]);
  });

  it('冲突 / 仅本地行 / 就绪告警归为软阻断', () => {
    const res = classifyMasterDataSwitch({
      itemcodeEnabled: true,
      configGaps: [],
      dicts: okDicts,
      conflicts: 3,
      localOnly: 2,
      readinessWarnings: ['字典增量已超过 2 小时未同步'],
    });
    expect(res.structuralBlockers).toEqual([]);
    expect(res.softBlockers).toHaveLength(3);
    expect(res.softBlockers.join('\n')).toContain('3 条主数据冲突');
    expect(res.softBlockers.join('\n')).toContain('2 条仅本地行');
    expect(res.softBlockers.join('\n')).toContain('2 小时');
  });
});

describe('parsePersonMasterReconcileState', () => {
  it('解析合法 JSON；空值/损坏回落 null', () => {
    expect(parsePersonMasterReconcileState(null)).toBeNull();
    expect(parsePersonMasterReconcileState('not-json')).toBeNull();
    expect(parsePersonMasterReconcileState('{"ok":true}')).toBeNull();
    expect(
      parsePersonMasterReconcileState(
        JSON.stringify({
          at: '2026-12-31T00:00:00.000Z',
          ok: true,
          scanned: 9,
          filled: 4,
          manualCount: 2,
        }),
      ),
    ).toEqual({
      at: '2026-12-31T00:00:00.000Z',
      ok: true,
      scanned: 9,
      filled: 4,
      manualCount: 2,
    });
  });
});
