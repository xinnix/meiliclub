import { describe, expect, it, vi } from 'vitest';
import {
  getSetupStageDef,
  getSetupStepDef,
  SETUP_ACCESS_PERMISSIONS,
  SETUP_STAGES,
  SETUP_STAGE_KEYS,
  SETUP_STEP_KEYS,
  SETUP_STEPS,
} from '@meiliclub/shared';
import { STEP_SYNC_ACTIONS } from './actions';
import {
  formatMetricValue,
  formatDateTime,
  getMetricLabel,
  getProbeLabel,
  hasSetupPermission,
  SETUP_METRIC_LABELS,
  SETUP_PROBE_LABELS,
  setupGroupUpdatePermission,
  stepFieldGroups,
  STEP_STATUS_META,
  STAGE_STATUS_META,
} from './constants';

describe('初始化引导 admin 常量与工具', () => {
  it('每个步骤的状态都有展示元数据，阶段状态覆盖全部阶段状态集合', () => {
    const stepStatuses = [
      'ready',
      'pending',
      'blocked',
      'probe_failed',
      'manual_pending',
      'skipped',
    ] as const;
    for (const s of stepStatuses) {
      expect(STEP_STATUS_META[s]?.label).toBeTruthy();
    }
    const stageStatuses = [
      'locked',
      'complete',
      'blocked',
      'probe_failed',
      'manual_pending',
      'in_progress',
      'pending',
      'skipped',
    ] as const;
    for (const s of stageStatuses) {
      expect(STAGE_STATUS_META[s]?.label).toBeTruthy();
    }
    // 7 阶段 key 与 shared SETUP_STAGES 对齐
    expect(SETUP_STAGES.map((s) => s.key)).toEqual([...SETUP_STAGE_KEYS]);
    // 所有静态步骤都能取到定义
    for (const key of SETUP_STEP_KEYS) {
      expect(getSetupStepDef(key)?.key).toBe(key);
    }
    expect(getSetupStageDef('foundation')?.title).toBe('底座与公网入口');
  });

  it('stepFieldGroups：支付整组交给分段裁剪，base 附带 SERVER_URL，其余按步骤字段裁剪', () => {
    const pub = stepFieldGroups(getSetupStepDef('foundation.public_url')!);
    expect(pub).toEqual([{ groupKey: 'base', fieldKeys: ['PUBLIC_API_URL', 'SERVER_URL'] }]);

    const wecom = stepFieldGroups(getSetupStepDef('wecom.access')!);
    expect(wecom).toHaveLength(1);
    expect(wecom[0].groupKey).toBe('wecom');
    expect(wecom[0].fieldKeys).toEqual([
      'WX_WORK_CORP_ID',
      'WX_WORK_SECRET',
      'WX_WORK_AGENT_ID',
      'WX_WORK_CALLBACK_TOKEN',
      'WX_WORK_CALLBACK_AES_KEY',
      'WX_WORK_STAFF_DEPARTMENT_ID',
    ]);

    const pay = stepFieldGroups(getSetupStepDef('payment.credentials')!);
    expect(pay).toEqual([
      { groupKey: 'wepay', payment: true },
      { groupKey: 'wepay_sp', payment: true },
    ]);

    const itemcode = stepFieldGroups(getSetupStepDef('itemcode.credentials')!);
    expect(itemcode[0].fieldKeys).toHaveLength(5);
    expect(itemcode[0].fieldKeys).not.toContain('ITEMCODE_DEFAULT_BUY_MULTIPLIER');

    expect(stepFieldGroups(getSetupStepDef('foundation.infra')!)).toEqual([]);
  });

  it('formatMetricValue / formatDateTime 覆盖布尔、时间、比率、数组与空值', () => {
    expect(formatMetricValue('databaseOk', true)).toBe('是');
    expect(formatMetricValue('databaseOk', false)).toBe('否');
    expect(formatMetricValue('dealerCount', 12)).toBe('12');
    expect(formatMetricValue('phoneCoverage', 0.834)).toBe('83%');
    expect(formatMetricValue('missingEmployees', [1, 2, 3])).toBe('3 项');
    expect(formatMetricValue('apiUrl', '')).toBe('—');
    expect(formatMetricValue('lastMonoEventAt', '2026-12-24T02:03:04.000Z')).toMatch(
      /^2026-12-24 \d{2}:\d{2}:\d{2}$/,
    );
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not-a-date')).toBe('not-a-date');
  });

  it('指标/探针标签映射存在且未知 key 有兜底', () => {
    expect(Object.keys(SETUP_METRIC_LABELS).length).toBeGreaterThan(20);
    expect(getMetricLabel('dealerCount')).toBe('经销商数');
    expect(getMetricLabel('unknownMetric')).toBe('unknownMetric');
    expect(getProbeLabel('itemcode.probe')).toBe('中台验签与时钟偏移（≤60s）');
    expect(getProbeLabel('custom.probe')).toBe('custom.probe');
    expect(Object.keys(SETUP_PROBE_LABELS)).toEqual(
      expect.arrayContaining([
        'miniapp.token',
        'wecom.org',
        'itemcode.probe',
        'itemcode.scopes',
        'itemcode.dict',
        'ai.models',
        'ai.chat',
        'org.livecode_preflight',
      ]),
    );
  });

  it('hasSetupPermission：超管恒通过，普通账号按权限点判断', () => {
    const superUser = { roles: [{ slug: 'super_admin' }], permissions: [] };
    const reader = { roles: [{ slug: 'operator' }], permissions: [...SETUP_ACCESS_PERMISSIONS] };
    const nobody = { roles: [{ slug: 'operator' }], permissions: [] };

    expect(hasSetupPermission(superUser, 'setting:itemcode:update')).toBe(true);
    expect(hasSetupPermission(reader, 'setting:base:read')).toBe(true);
    expect(hasSetupPermission(reader, setupGroupUpdatePermission('base'))).toBe(false);
    expect(hasSetupPermission(nobody, 'setting:base:read')).toBe(false);
    expect(hasSetupPermission(null, 'system:read')).toBe(false);
  });

  it('STEP_SYNC_ACTIONS 的动作都有权限点且可调用对应 mutation', async () => {
    const stepKeysWithActions = new Set(Object.keys(STEP_SYNC_ACTIONS));
    for (const key of stepKeysWithActions) {
      expect(SETUP_STEP_KEYS).toContain(key);
    }
    for (const action of Object.values(STEP_SYNC_ACTIONS).flat()) {
      expect(action.permission).toMatch(/^[a-z]+:(read|create|update|delete)$/);
      expect(action.label.length).toBeGreaterThan(0);
    }

    const triggerSync = vi.fn(async () => ({
      dictType: 'dealers',
      mode: 'full',
      upserts: 9,
      deactivated: 2,
      truncated: false,
    }));
    const res = await STEP_SYNC_ACTIONS['org.dealers'][0].run({
      itemcode: { triggerSync: { mutate: triggerSync } },
    } as never);
    expect(triggerSync).toHaveBeenCalledWith({ dictType: 'dealers', mode: 'full' });
    expect(res).toEqual({ ok: true, message: '同步完成：更新 9 条，下线 2 条' });

    const skipped = await STEP_SYNC_ACTIONS['org.experts'][0].run({
      itemcode: {
        triggerSync: { mutate: async () => ({ skippedReason: 'ITEMCODE_ENABLED 未开启' }) },
      },
    } as never);
    expect(skipped).toEqual({ ok: false, message: '未同步：ITEMCODE_ENABLED 未开启' });

    const execute = vi.fn(async () => ({ created: 3, skippedBound: 5 }));
    const live = await STEP_SYNC_ACTIONS['org.store_livecode'][0].run({
      liveCode: { batchExecuteForStores: { mutate: execute } },
    } as never);
    expect(execute).toHaveBeenCalledWith({});
    expect(live.ok).toBe(true);
    expect(live.message).toContain('created=3');
  });

  it('org.person_map 动作调用 reconcilePersonMaster 并汇总扫描/补空/人工清单', async () => {
    const mutate = vi.fn(async () => ({
      pages: 1,
      scanned: 10,
      filled: 4,
      kept: 6,
      conflict: 1,
      manual: [{ id: 'x' }],
    }));
    const res = await STEP_SYNC_ACTIONS['org.person_map'][0].run({
      itemcode: { reconcilePersonMaster: { mutate } },
    } as never);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ ok: true, message: '对账完成：扫描 10，补空 4，人工清单 1 条' });

    const skipped = await STEP_SYNC_ACTIONS['org.person_map'][0].run({
      itemcode: {
        reconcilePersonMaster: { mutate: async () => ({ skippedReason: '缺少配置' }) },
      },
    } as never);
    expect(skipped).toEqual({ ok: false, message: '未对账：缺少配置' });
  });

  it('就绪度/覆盖度指标标签与时间格式已补齐', () => {
    for (const key of [
      'storeTotalCount',
      'storeStaffWithPersonExtIdCount',
      'storeStaffWithWecomUseridCount',
      'storeExternalIdCoveragePct',
      'personExtIdRatePct',
      'reconcileAt',
      'revision',
      'appliedAt',
      'full',
    ]) {
      expect(SETUP_METRIC_LABELS[key], key).toBeTruthy();
    }
    expect(formatMetricValue('reconcileAt', '2026-12-24T03:00:00.000Z')).toContain('2026-12-24');
    expect(formatMetricValue('full', false)).toBe('否');
  });

  it('org.phones 同步动作说明明确 2022-06-20 规则并引导手工维护', () => {
    const action = STEP_SYNC_ACTIONS['org.phones'][0];
    expect(action.description).toContain('2022-06-20');
    expect(action.description).toContain('维护员工手机号');
  });

  it('所有步骤清单字段里引用的分组都能在 shared SETTING_GROUPS 找到', async () => {
    const { SETTING_GROUPS } = await import('@meiliclub/shared');
    const known = new Set(SETTING_GROUPS.map((g) => g.key));
    for (const step of SETUP_STEPS) {
      for (const f of step.fields ?? []) {
        expect(known.has(f.group)).toBe(true);
      }
    }
    // 防止取错导出名
    expect(SETUP_STEPS.length).toBeGreaterThan(0);
  });
});
