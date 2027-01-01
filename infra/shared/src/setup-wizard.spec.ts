import { describe, expect, it } from 'vitest';
import {
  ITEMCODE_SCOPE_PROBES,
  SETUP_ACCESS_PERMISSIONS,
  SETUP_CORE_STAGE_TOTAL,
  canAccessSetup,
  SETUP_STAGE_KEYS,
  SETUP_STAGES,
  SETUP_STEPS,
  SETUP_VISION_SCENE_KEYS,
  applySetupConfirmAction,
  getSetupProbeErrorHint,
  getSetupStageDef,
  getSetupStepDef,
  parseSetupWizardState,
  SETUP_WIZARD_STATE_KEY,
} from './setup-wizard.js';

describe('setup-wizard 阶段/步骤定义', () => {
  it('7 阶段 key 唯一且 index 连续，核心阶段共 6 个', () => {
    expect(SETUP_STAGES.map((s) => s.key)).toEqual([...SETUP_STAGE_KEYS]);
    expect(SETUP_STAGES.map((s) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(SETUP_CORE_STAGE_TOTAL).toBe(6);
    expect(SETUP_STAGES.filter((s) => s.core).map((s) => s.key)).toEqual([
      'foundation',
      'wecom_miniapp',
      'itemcode',
      'org_store',
      'payment',
      'ai_launch',
    ]);
  });

  it('step key 唯一、stage 合法、dependsOn 全部指向已定义步骤', () => {
    const keys = SETUP_STEPS.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    const keySet = new Set(keys);
    for (const step of SETUP_STEPS) {
      expect(getSetupStageDef(step.stage), `${step.key} stage`).toBeTruthy();
      for (const dep of step.dependsOn) {
        expect(keySet.has(dep), `${step.key} 依赖未知步骤 ${dep}`).toBe(true);
      }
    }
  });

  it('stage 依赖 DAG 无环且指向已定义阶段', () => {
    for (const stage of SETUP_STAGES) {
      for (const dep of stage.dependsOn) {
        const def = getSetupStageDef(dep);
        expect(def, `${stage.key} 依赖未知阶段 ${dep}`).toBeTruthy();
        expect(def!.index).toBeLessThan(stage.index);
      }
    }
    // org_store 必须同时依赖小程序/企微与中台
    expect(getSetupStageDef('org_store')!.dependsOn).toEqual(['wecom_miniapp', 'itemcode']);
  });

  it('org_store 11 步：9 步必填线性链 + 2 步应急可选（保留旧 key 兼容 SETUP_WIZARD_STATE）', () => {
    const orgSteps = SETUP_STEPS.filter((s) => s.stage === 'org_store');
    expect(orgSteps.map((s) => s.key)).toEqual([
      'org.dealers',
      'org.experts',
      'org.person_map',
      'org.projection',
      'org.coverage',
      'org.wecom_org',
      'org.phones',
      'org.dept_mapping',
      'org.pairing',
      'org.store_livecode',
      'org.area_code',
    ]);
    expect(orgSteps[0].dependsOn).toEqual([]);
    const required = orgSteps.filter((s) => s.required);
    expect(required).toHaveLength(9);
    for (let i = 1; i < required.length; i++) {
      expect(required[i].dependsOn).toEqual([required[i - 1].key]);
    }
    // 旧 key 保留为应急/可选步骤，不阻断阶段完成
    const wecomOrg = getSetupStepDef('org.wecom_org')!;
    const phones = getSetupStepDef('org.phones')!;
    expect(wecomOrg.required).toBe(false);
    expect(wecomOrg.skippable).toBe(true);
    expect(phones.required).toBe(false);
    expect(phones.skippable).toBe(true);
    expect(wecomOrg.title).toContain('应急');
    expect(phones.title).toContain('可选');
  });

  it('itemcode.manual 人工核对清单包含 query:person_map 与探活范围说明', () => {
    const manual = getSetupStepDef('itemcode.manual')!;
    const text = (manual.manualItems ?? []).join('\n');
    expect(text).toContain('query:person_map');
    // 14 项无副作用 scope 探活清单仍不含 query:person_map（需人工确认）
    expect(ITEMCODE_SCOPE_PROBES.map((p) => p.scope)).not.toContain('query:person_map');
  });

  it('人工步骤必须提供核对清单；manual 步骤 required 且不可跳过', () => {
    for (const step of SETUP_STEPS.filter((s) => s.manual)) {
      expect(step.manualItems?.length ?? 0).toBeGreaterThan(0);
      expect(step.required).toBe(true);
      expect(step.skippable).not.toBe(true);
    }
    expect(getSetupStepDef('itemcode.manual')!.manualWarning).toContain('mono');
  });

  it('可跳过步骤全部 required=false；可选阶段步骤均可跳过', () => {
    for (const step of SETUP_STEPS.filter((s) => s.skippable)) {
      expect(step.required).toBe(false);
    }
    for (const step of SETUP_STEPS.filter((s) => s.stage === 'optional')) {
      expect(step.required).toBe(false);
      expect(step.skippable).toBe(true);
    }
  });

  it('字段定义引用的 ${group}.${key} 不为空且 step 的 group 组合合法', () => {
    for (const step of SETUP_STEPS) {
      for (const f of step.fields ?? []) {
        expect(f.key).toMatch(/^[A-Z0-9_]+$/);
        expect(f.group).toMatch(/^[a-z_]+$/);
      }
    }
  });

  it('探针 key 仅出现在步骤定义内（无重复声明冲突）', () => {
    const probes = SETUP_STEPS.flatMap((s) => s.probes ?? []);
    expect(new Set(probes).size).toBe(probes.length);
    expect(getSetupStepDef('itemcode.credentials')!.probes).toEqual([
      'itemcode.probe',
      'itemcode.scopes',
      'itemcode.dict',
    ]);
  });

  it('视觉场景清单为 3 个已注册 sceneKey', () => {
    expect([...SETUP_VISION_SCENE_KEYS]).toEqual([
      'skin_photo_vision',
      'device_report_vision',
      'kf_media_vision',
    ]);
  });

  it('员工手机号引导文案符合企微 user/get 规则（无后台手机号权限开关）', () => {
    const phones = getSetupStepDef('org.phones')!;
    expect(phones.summary).toBe('员工手机号覆盖率 ≥ 80%');
    expect(phones.note).toContain('2022-06-20');
    expect(phones.note).toContain('维护员工手机号');
    expect(phones.note).toContain('4/5 即达 80%');
    expect(phones.actionPath).toBe('/channel-org?tab=beauticians&from=setup');

    const manual = getSetupStepDef('wecom.manual')!;
    expect(manual.summary).toContain('成员手机号');
    expect(manual.summary).not.toContain('手机号权限');
    const manualItemsText = (manual.manualItems ?? []).join('\n');
    expect(manualItemsText).toContain('2022-06-20');
    expect(manualItemsText).not.toContain('已开放「手机号」读取权限');
  });
});

describe('setup-wizard 无副作用 scope 探活清单', () => {
  it('共 14 项，覆盖 dict/code/query/write，scope 唯一', () => {
    expect(ITEMCODE_SCOPE_PROBES).toHaveLength(14);
    const scopes = ITEMCODE_SCOPE_PROBES.map((p) => p.scope);
    expect(new Set(scopes).size).toBe(14);
    for (const scope of [
      'dict:read',
      'code:inspect',
      'code:verify',
      'code:claim',
      'query:guide_stores',
      'write:guide_stores',
    ]) {
      expect(scopes).toContain(scope);
    }
    const queryCount = scopes.filter((s) => s.startsWith('query:')).length;
    expect(queryCount).toBe(9);
    expect(scopes).not.toContain('staff:ticket'); // 员工票 scope 无法用 mall 端点探活，走人工核对
  });

  it('写接口均为 POST，读接口为 GET，路径以 /open/mall/ 开头', () => {
    for (const p of ITEMCODE_SCOPE_PROBES) {
      expect(p.path.startsWith('/open/mall/')).toBe(true);
      expect(p.method).toBe(
        p.scope.startsWith('query:') || p.scope === 'dict:read' ? 'GET' : 'POST',
      );
    }
  });
});

describe('mono 错误码翻译', () => {
  it('关键错误码均给出修复指引', () => {
    for (const code of [
      'SCOPE_DENIED',
      'SCOPE_NOT_FOUND',
      'SIGN_INVALID',
      'UNKNOWN_APP_ID',
      'SIGN_EXPIRED',
      'NONCE_REUSED',
      'BRAND_MISMATCH',
      'INVALID_PARAM',
      'INTERNAL_ERROR',
      'NETWORK',
    ]) {
      const hint = getSetupProbeErrorHint(code);
      expect(hint, code).toBeTruthy();
      expect(hint).not.toBe(code);
    }
    expect(getSetupProbeErrorHint('WECOM_ERRCODE_60020')).toContain('可信 IP');
    expect(getSetupProbeErrorHint('UNKNOWN_CODE')).toBeUndefined();
    expect(getSetupProbeErrorHint(null)).toBeUndefined();
  });
});

describe('SETUP_WIZARD_STATE 解析与动作', () => {
  it('空值/损坏 JSON 回落空状态', () => {
    expect(parseSetupWizardState(null)).toEqual({ manualConfirmed: {}, skipped: {} });
    expect(parseSetupWizardState('not-json')).toEqual({ manualConfirmed: {}, skipped: {} });
    expect(parseSetupWizardState('{"manualConfirmed":123}')).toEqual({
      manualConfirmed: {},
      skipped: {},
    });
  });

  it('confirm_manual / unskip / skip 互斥更新并可持久化往返', () => {
    let state = parseSetupWizardState(null);
    state = applySetupConfirmAction(state, 'confirm_manual', {
      stepKey: 'wecom.manual',
      userId: 'u1',
      now: '2026-12-24T01:00:00.000Z',
    });
    expect(state.manualConfirmed['wecom.manual']).toMatchObject({
      at: '2026-12-24T01:00:00.000Z',
      byId: 'u1',
    });
    expect(state.updatedAt).toBe('2026-12-24T01:00:00.000Z');

    state = applySetupConfirmAction(state, 'skip', { stepKey: 'wecom.manual', userId: 'u1' });
    expect(state.skipped['wecom.manual']).toBeTruthy();
    expect(state.manualConfirmed['wecom.manual']).toBeUndefined();

    state = applySetupConfirmAction(state, 'unskip', { stepKey: 'wecom.manual' });
    expect(state.skipped['wecom.manual']).toBeUndefined();

    const roundTrip = parseSetupWizardState(JSON.stringify(state));
    expect(roundTrip).toEqual(state);
  });

  it('complete 写入 completedAt/completedById 且不破坏已有确认记录', () => {
    const state = applySetupConfirmAction(
      applySetupConfirmAction(parseSetupWizardState(null), 'confirm_manual', {
        stepKey: 'a',
      }),
      'complete',
      { userId: 'u2', now: '2026-12-24T02:00:00.000Z' },
    );
    expect(state.completedAt).toBe('2026-12-24T02:00:00.000Z');
    expect(state.completedById).toBe('u2');
    expect(state.manualConfirmed.a).toBeTruthy();
  });

  it('动作返回新对象（不修改入参）', () => {
    const original = parseSetupWizardState(null);
    const next = applySetupConfirmAction(original, 'confirm_manual', { stepKey: 'x' });
    expect(next).not.toBe(original);
    expect(original.manualConfirmed).toEqual({});
    expect(next.manualConfirmed.x).toBeTruthy();
  });

  it('state key 常量固定', () => {
    expect(SETUP_WIZARD_STATE_KEY).toBe('SETUP_WIZARD_STATE');
  });
});

describe('setup 准入权限（页面 / 后端共用）', () => {
  it('超管恒可进入；任一 SETUP_ACCESS_PERMISSIONS 命中即可；无关权限拒绝', () => {
    expect(canAccessSetup({ roles: [{ slug: 'super_admin' }], permissions: [] })).toBe(true);
    for (const perm of SETUP_ACCESS_PERMISSIONS) {
      expect(canAccessSetup({ permissions: [perm] }), perm).toBe(true);
    }
    expect(canAccessSetup({ permissions: ['order:read'] })).toBe(false);
    expect(canAccessSetup(null)).toBe(false);
    expect(canAccessSetup(undefined)).toBe(false);
  });

  it('权限清单包含设置全域与业务只读域，不包含写权限', () => {
    expect(SETUP_ACCESS_PERMISSIONS).toContain('system:read');
    expect(SETUP_ACCESS_PERMISSIONS).toContain('setting:payment:read');
    expect(SETUP_ACCESS_PERMISSIONS).toContain('livecode:read');
    for (const perm of SETUP_ACCESS_PERMISSIONS) {
      expect(perm.endsWith(':read')).toBe(true);
    }
  });
});
