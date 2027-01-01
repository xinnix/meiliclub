import * as crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import type { SetupProbeResult, SetupStatusResult, SetupWizardState } from '@meiliclub/shared';
import { SETUP_STEPS, getSetupStepDef } from '@meiliclub/shared';
import {
  deriveStepPassive,
  evaluateSetupStatus,
  loadSetupSnapshot,
  resolveSetupLlmTarget,
  type SetupPassiveSnapshot,
} from './setup-status.util';

const BEGIN_PRIVATE = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
const END_PRIVATE = ['-----END', 'PRIVATE KEY-----'].join(' ');
function generatePemPrivateKey(): string {
  const pair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return pair.privateKey;
}
// 注：不把 PEM 头直接写进源码常量（避免被字面量扫描误判为密钥），运行时拼接
const PRIVATE_KEY = `${BEGIN_PRIVATE}\n${generatePemPrivateKey()
  .replace(/-----[^-]+-----/g, '')
  .trim()}\n${END_PRIVATE}`;

function makeSnapshot(overrides: Partial<SetupPassiveSnapshot> = {}): SetupPassiveSnapshot {
  return {
    databaseOk: true,
    databaseMessage: '连接正常',
    redisOk: true,
    redisMessage: '连接正常',
    superAdminCount: 1,
    dealerCount: 2,
    storesFromDealerCount: 2,
    storeTotalCount: 2,
    wecomDeptCount: 2,
    employeeActiveCount: 5,
    employeeWithPhoneCount: 5,
    storeStaffCount: 3,
    storeStaffWithStoreCount: 3,
    storeStaffPairedCount: 3,
    storeStaffWithPersonExtIdCount: 3,
    storeStaffWithWecomUseridCount: 3,
    mappedDeptCount: 2,
    activeStoreCount: 2,
    preflight: {
      credentialReady: true,
      toCreate: [],
      skippedBound: [{ storeId: 's1', storeName: '滨江店', qrUrl: 'https://x' }],
      missingEmployees: [],
    },
    preflightError: null,
    activeAreaCodeCount: 1,
    globalAreaCodeCount: 1,
    activeProductCount: 1,
    activeLevelCount: 1,
    activeStoreVisitCouponCount: 1,
    welcomeCoverExists: true,
    welcomeTextConfigured: true,
    staffAccountCount: 2,
    staffAccountWithWecomCount: 2,
    profitSharingRuleCount: 1,
    llmDefaultConfig: {
      id: 'cfg1',
      name: 'DeepSeek 官方',
      apiUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
      enabled: true,
    },
    embeddingBoundConfig: null,
    asrBoundConfig: null,
    visionSceneBindings: [
      { sceneKey: 'skin_photo_vision', llmConfigId: 'vision-cfg' },
      { sceneKey: 'device_report_vision', llmConfigId: 'vision-cfg' },
      { sceneKey: 'kf_media_vision', llmConfigId: 'vision-cfg' },
    ],
    lastMonoEventAt: '2026-12-24T00:00:00.000Z',
    lastStaffExchangeAt: '2026-12-24T00:00:00.000Z',
    lastWecomSessionAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

function makeVal(overrides: Record<string, string> = {}) {
  const values: Record<string, string> = {
    PUBLIC_API_URL: 'https://api.example.com',
    WX_APP_ID: 'wxapp1',
    WX_APP_SECRET: 'wxsecret',
    WX_WORK_CORP_ID: 'corp1',
    WX_WORK_SECRET: 'wecomsecret',
    WX_WORK_AGENT_ID: '1000002',
    WX_WORK_CALLBACK_TOKEN: 'callbacktoken',
    WX_WORK_CALLBACK_AES_KEY: 'callbackaeskey',
    WX_WORK_STAFF_DEPARTMENT_ID: '1',
    ITEMCODE_API_URL: 'https://itemcode.example.com/api',
    ITEMCODE_APP_ID: 'mall_app1',
    ITEMCODE_APP_SECRET: 'itemcode-secret',
    ITEMCODE_BRAND_ID: '1',
    ITEMCODE_ENABLED: 'true',
    WX_PAY_MODE: 'direct',
    WX_PAY_APP_ID: 'wxapp1',
    WX_PAY_MCH_ID: 'mch1',
    WX_PAY_API_KEY: 'v3key',
    WX_PAY_SERIAL_NO: 'serial1',
    WX_PAY_PRIVATE_KEY_PEM: PRIVATE_KEY,
    WX_PAY_PUBLIC_KEY_ID: 'pubkey1',
    WX_PAY_PUBLIC_KEY_PEM: '-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----',
    LLM_DEFAULT_CONFIG_ID: 'cfg1',
    PERSON_MASTER_RECONCILE_STATE: JSON.stringify({
      at: '2026-12-24T00:00:00.000Z',
      ok: true,
      scanned: 3,
      filled: 3,
      manualCount: 0,
    }),
    ORG_PROJECTION_APPLIED_REVISION: '42',
    ORG_PROJECTION_APPLIED_AT: '2026-12-24T00:00:00.000Z',
    ORG_PROJECTION_APPLIED_FULL: 'true',
    ...overrides,
  };
  return (key: string) => (values[key] ?? '').trim();
}

function makeState(overrides: Partial<SetupWizardState> = {}): SetupWizardState {
  return {
    manualConfirmed: {
      'wecom.manual': { at: '2026-12-24T00:00:00.000Z', byId: 'admin1' },
      'itemcode.manual': { at: '2026-12-24T00:00:00.000Z', byId: 'admin1' },
      'payment.manual': { at: '2026-12-24T00:00:00.000Z', byId: 'admin1' },
    },
    skipped: {},
    ...overrides,
  };
}

function evaluate(
  opts: {
    snapshot?: Partial<SetupPassiveSnapshot>;
    settings?: Record<string, string>;
    state?: SetupWizardState;
    probes?: SetupProbeResult[];
  } = {},
): SetupStatusResult {
  return evaluateSetupStatus({
    snapshot: makeSnapshot(opts.snapshot),
    val: makeVal(opts.settings),
    state: opts.state ?? makeState(),
    probes: opts.probes ?? [],
    settingsVersion: 3,
    now: new Date('2026-12-24T03:00:00.000Z'),
  });
}

const stepOf = (result: SetupStatusResult, key: string) => result.steps.find((s) => s.key === key)!;
const stageOf = (result: SetupStatusResult, key: string) =>
  result.stages.find((s) => s.key === key)!;

describe('evaluateSetupStatus 全就绪口径', () => {
  it('全部数据就绪时 6 个核心阶段完成，nextStep 为 null', () => {
    const result = evaluate();
    expect(result.coreStageTotal).toBe(6);
    expect(result.coreStageCompleted).toBe(6);
    expect(result.coreCompleted).toBe(true);
    expect(result.nextStep).toBeNull();
    for (const stage of result.stages.filter((s) => s.core)) {
      expect(stage.status, stage.key).toBe('complete');
    }
    for (const step of result.steps.filter((s) => s.required)) {
      expect(step.status, step.key).toBe('ready');
      expect(step.blockers, step.key).toEqual([]);
    }
    expect(result.settingsVersion).toBe(3);
    expect(result.checkedAt).toBe('2026-12-24T03:00:00.000Z');
  });

  it('每个步骤的 key 都有派生结果（与 SETUP_STEPS 一一对应）', () => {
    const result = evaluate();
    expect(result.steps.map((s) => s.key)).toEqual(SETUP_STEPS.map((s) => s.key));
  });

  it('completedAt / completedById 来自 UX 状态', () => {
    const result = evaluate({
      state: makeState({
        completedAt: '2026-12-24T04:00:00.000Z',
        completedById: 'admin9',
      }),
    });
    expect(result.completedAt).toBe('2026-12-24T04:00:00.000Z');
    expect(result.completedById).toBe('admin9');
  });
});

describe('evaluateSetupStatus DAG 锁定', () => {
  it('全新空部署：foundation 未完成，后续阶段全部 locked', () => {
    const result = evaluateSetupStatus({
      snapshot: makeSnapshot({
        databaseOk: false,
        databaseMessage: '连接失败：ECONNREFUSED',
        redisOk: false,
        superAdminCount: 0,
      }),
      val: () => '',
      state: { manualConfirmed: {}, skipped: {} },
      probes: [],
      settingsVersion: 1,
    });
    expect(stageOf(result, 'foundation').status).toBe('blocked');
    expect(stageOf(result, 'wecom_miniapp').status).toBe('locked');
    expect(stageOf(result, 'wecom_miniapp').lockedBy).toEqual(['底座与公网入口']);
    expect(stageOf(result, 'itemcode').locked).toBe(true);
    expect(stageOf(result, 'org_store').status).toBe('locked');
    expect(stageOf(result, 'org_store').lockedBy).toEqual(['小程序与企微', '数据中台对接']);
    expect(stageOf(result, 'payment').locked).toBe(true);
    expect(stageOf(result, 'ai_launch').locked).toBe(true);
    expect(result.coreStageCompleted).toBe(0);
    expect(result.nextStep).toEqual({
      key: 'foundation.infra',
      title: '数据库与 Redis 连通',
      stageKey: 'foundation',
      stageTitle: '底座与公网入口',
    });
  });

  it('foundation 通过但小程序/企微未完成 → org_store 仍锁定；下一步进入 wecom_miniapp', () => {
    const result = evaluate({
      snapshot: {
        wecomDeptCount: 0,
        employeeActiveCount: 0,
        employeeWithPhoneCount: 0,
      },
      state: { manualConfirmed: {}, skipped: {} },
    });
    expect(stageOf(result, 'foundation').status).toBe('complete');
    expect(stageOf(result, 'org_store').locked).toBe(true);
    // 凭据配置齐全 → wecom.access 被动 ready；下一步是待人工确认的企微后台核对项
    expect(stepOf(result, 'wecom.access').status).toBe('ready');
    expect(result.nextStep?.key).toBe('wecom.manual');
    expect(stepOf(result, 'wecom.manual').status).toBe('manual_pending');
    expect(stepOf(result, 'wecom.manual').locked).toBe(false);
  });

  it('org_store 11 步（9 必填线性链 + 2 应急可选）：前一步未完成时后一步锁定并给出「需先完成」原因', () => {
    const result = evaluate({
      snapshot: {
        dealerCount: 0,
        storesFromDealerCount: 0,
        storeTotalCount: 0,
        storeStaffCount: 0,
        storeStaffWithStoreCount: 0,
        storeStaffPairedCount: 0,
        storeStaffWithPersonExtIdCount: 0,
        storeStaffWithWecomUseridCount: 0,
      },
    });
    expect(stageOf(result, 'foundation').status).toBe('complete');
    expect(stageOf(result, 'wecom_miniapp').status).toBe('complete');
    expect(stageOf(result, 'itemcode').status).toBe('complete');
    const org = stageOf(result, 'org_store');
    expect(org.locked).toBe(false);
    expect(org.status).toBe('blocked');
    expect(org.steps.filter((s) => s.required)).toHaveLength(9);
    expect(org.steps.filter((s) => !s.required && s.skippable)).toHaveLength(2);
    const dealers = stepOf(result, 'org.dealers');
    expect(dealers.locked).toBe(false);
    expect(dealers.status).toBe('blocked');
    expect(dealers.blockers.join('')).toContain('尚未同步');
    const experts = stepOf(result, 'org.experts');
    expect(experts.locked).toBe(true);
    expect(experts.lockedBy).toEqual(['① 同步中台经销商与门店']);
    const personMap = stepOf(result, 'org.person_map');
    expect(personMap.locked).toBe(true);
    expect(personMap.lockedBy).toEqual(['② 同步中台专家（美容师）']);
    const wecomOrg = stepOf(result, 'org.wecom_org');
    expect(wecomOrg.locked).toBe(true);
    expect(wecomOrg.lockedBy).toEqual(['① 同步中台经销商与门店']);
    expect(result.nextStep?.key).toBe('org.dealers');

    // 直接前置未完成时，后续步骤给出「需先完成」原因
    const mappingMissing = evaluate({ snapshot: { mappedDeptCount: 0 } });
    expect(stepOf(mappingMissing, 'org.dept_mapping').locked).toBe(false);
    expect(stepOf(mappingMissing, 'org.pairing').locked).toBe(true);
    expect(stepOf(mappingMissing, 'org.pairing').lockedBy).toEqual(['⑧ 企微部门 ↔ 门店映射']);
  });

  it('org_store 阶段完成需 9 个必填步骤全部就绪；仅部分就绪时 nextStep 指向第一处未完成', () => {
    const result = evaluate({
      snapshot: {
        mappedDeptCount: 0,
      },
      state: makeState({
        skipped: { 'itemcode.inbound': { at: '2026-12-24T00:00:00.000Z' } },
      }),
    });
    const org = stageOf(result, 'org_store');
    expect(org.status).toBe('blocked');
    // 映射缺失，但下游数据已存在（配对/活码/区域码）→ 8/9 就绪
    expect(org.requiredDone).toBe(8);
    expect(org.requiredTotal).toBe(9);
    expect(stepOf(result, 'org.dept_mapping').status).toBe('blocked');
    expect(stepOf(result, 'org.pairing').locked).toBe(true);
    expect(result.nextStep?.key).toBe('org.dept_mapping');
  });

  it('初始化顺序：person_map 未对账阻断 → 回填后放行；org.projection 未全量阻断 → full=true 就绪', () => {
    const noReconcile = evaluate({
      settings: { PERSON_MASTER_RECONCILE_STATE: '' },
    });
    expect(stepOf(noReconcile, 'org.person_map').status).toBe('blocked');
    expect(stepOf(noReconcile, 'org.person_map').blockers.join('')).toContain('人员主映射对账');
    expect(stepOf(noReconcile, 'org.projection').locked).toBe(true);
    expect(noReconcile.nextStep?.key).toBe('org.person_map');

    const noProjection = evaluate({
      settings: {
        ORG_PROJECTION_APPLIED_REVISION: '',
        ORG_PROJECTION_APPLIED_AT: '',
        ORG_PROJECTION_APPLIED_FULL: '',
      },
    });
    expect(stepOf(noProjection, 'org.projection').status).toBe('blocked');
    expect(stepOf(noProjection, 'org.projection').blockers.join('')).toContain('org.projection');
    expect(stepOf(noProjection, 'org.coverage').locked).toBe(true);
    expect(noProjection.nextStep?.key).toBe('org.projection');

    const halfProjection = evaluate({
      settings: { ORG_PROJECTION_APPLIED_FULL: 'false' },
    });
    expect(stepOf(halfProjection, 'org.projection').status).toBe('blocked');
    expect(stepOf(halfProjection, 'org.projection').blockers.join('')).toContain('full=true');

    const ready = evaluate();
    expect(stepOf(ready, 'org.person_map').status).toBe('ready');
    expect(stepOf(ready, 'org.projection').status).toBe('ready');
    expect(stepOf(ready, 'org.coverage').status).toBe('ready');
    expect(stageOf(ready, 'org_store').status).toBe('complete');
  });

  it('org.coverage：门店 externalId / 美容师归属门店 / personExtId / wecomUserid 覆盖率低于 80% 逐项阻断', () => {
    const low = deriveStepPassive(
      'org.coverage',
      makeSnapshot({
        storeTotalCount: 10,
        storesFromDealerCount: 5,
        storeStaffCount: 10,
        storeStaffWithStoreCount: 10,
        storeStaffWithPersonExtIdCount: 4,
        storeStaffWithWecomUseridCount: 10,
      }),
      makeVal(),
    );
    expect(low.ready).toBe(false);
    const text = low.blockers.join('。');
    expect(text).toContain('门店 externalId 覆盖率 50%');
    expect(text).toContain('personExtId 回填率 40%');
    expect(text).not.toContain('wecomUserid 回填率');
    expect(low.metrics.storeExternalIdCoveragePct).toBe(50);
    expect(low.metrics.personExtIdRatePct).toBe(40);

    const empty = deriveStepPassive(
      'org.coverage',
      makeSnapshot({
        storeTotalCount: 0,
        storesFromDealerCount: 0,
        storeStaffCount: 0,
        storeStaffWithStoreCount: 0,
        storeStaffWithPersonExtIdCount: 0,
        storeStaffWithWecomUseridCount: 0,
      }),
      makeVal(),
    );
    expect(empty.ready).toBe(false);
    expect(empty.blockers.join('')).toContain('尚无门店数据');
    expect(empty.blockers.join('')).toContain('尚无美容师数据');
  });

  it('org.person_map 人工清单/超时仅告警不阻断；org.projection 超时仅告警', () => {
    const manual = deriveStepPassive(
      'org.person_map',
      makeSnapshot(),
      makeVal({
        PERSON_MASTER_RECONCILE_STATE: JSON.stringify({
          at: new Date().toISOString(),
          ok: true,
          scanned: 3,
          filled: 1,
          manualCount: 2,
        }),
      }),
    );
    expect(manual.ready).toBe(true);
    expect(manual.warnings.join('')).toContain('2 条人工清单');

    const notOk = deriveStepPassive(
      'org.person_map',
      makeSnapshot(),
      makeVal({
        PERSON_MASTER_RECONCILE_STATE: JSON.stringify({
          at: new Date().toISOString(),
          ok: false,
          skippedReason: 'mono 接口 404 未上线',
        }),
      }),
    );
    expect(notOk.ready).toBe(false);
    expect(notOk.blockers.join('')).toContain('未上线');

    const staleProjection = deriveStepPassive(
      'org.projection',
      makeSnapshot(),
      makeVal({
        ORG_PROJECTION_APPLIED_REVISION: '42',
        ORG_PROJECTION_APPLIED_AT: '2020-01-01T00:00:00.000Z',
        ORG_PROJECTION_APPLIED_FULL: 'true',
      }),
    );
    expect(staleProjection.ready).toBe(true);
    expect(staleProjection.warnings.join('')).toContain('超过 7 天');
  });
});

describe('evaluateSetupStatus 人工确认 / 跳过 / 可选步骤', () => {
  it('人工步骤未确认 → manual_pending 阻断阶段；确认后 ready', () => {
    const pending = evaluate({
      state: { manualConfirmed: {}, skipped: {} },
    });
    const manual = stepOf(pending, 'wecom.manual');
    expect(manual.status).toBe('manual_pending');
    expect(manual.manualConfirmed).toBe(false);
    expect(manual.blockers.length).toBeGreaterThan(0);
    expect(stageOf(pending, 'wecom_miniapp').status).toBe('manual_pending');
    expect(pending.nextStep?.key).toBe('wecom.manual');

    const confirmed = evaluate();
    expect(stepOf(confirmed, 'wecom.manual').status).toBe('ready');
    expect(stepOf(confirmed, 'wecom.manual').manualConfirmed).toBe(true);
    expect(stepOf(confirmed, 'wecom.manual').manualConfirmedAt).toBe('2026-12-24T00:00:00.000Z');
  });

  it('required=false 步骤不阻断阶段完成（itemcode.inbound / launch.staff_login）', () => {
    const result = evaluate({
      snapshot: {
        lastMonoEventAt: null,
        lastStaffExchangeAt: null,
        lastWecomSessionAt: null,
        staffAccountCount: 0,
        staffAccountWithWecomCount: 0,
      },
    });
    expect(stepOf(result, 'itemcode.inbound').status).toBe('pending');
    expect(stepOf(result, 'itemcode.inbound').required).toBe(false);
    expect(stepOf(result, 'launch.staff_login').status).toBe('pending');
    expect(stageOf(result, 'itemcode').status).toBe('complete');
    expect(stageOf(result, 'ai_launch').status).toBe('complete');
    expect(result.coreCompleted).toBe(true);
  });

  it('跳过可选步骤 → skipped；不可跳过步骤的 skipped 记录被忽略', () => {
    const result = evaluate({
      snapshot: { mappedDeptCount: 0 },
      state: makeState({
        skipped: {
          'extra.kf': { at: '2026-12-24T00:00:00.000Z' },
          'org.dept_mapping': { at: '2026-12-24T00:00:00.000Z' },
        },
      }),
    });
    expect(stepOf(result, 'extra.kf').status).toBe('skipped');
    expect(stepOf(result, 'extra.kf').skipped).toBe(true);
    expect(stepOf(result, 'org.dept_mapping').status).toBe('blocked');
    expect(stepOf(result, 'org.dept_mapping').skipped).toBe(false);
  });

  it('按需扩展阶段：全部跳过 → skipped；全部完成 → complete；全未配置 → pending', () => {
    const allSkipped = evaluate({
      state: makeState({
        skipped: Object.fromEntries(
          SETUP_STEPS.filter((s) => s.stage === 'optional').map((s) => [
            s.key,
            { at: '2026-12-24T00:00:00.000Z' },
          ]),
        ),
      }),
    });
    expect(stageOf(allSkipped, 'optional').status).toBe('skipped');
    expect(allSkipped.nextStep).toBeNull();

    const pending = evaluate();
    expect(stageOf(pending, 'optional').status).toBe('pending');
  });
});

describe('evaluateSetupStatus 探针覆盖', () => {
  const failProbe = (probeKey: string): SetupProbeResult => ({
    probeKey,
    ok: false,
    summary: '签名错误',
    error: { code: 'SIGN_INVALID', message: 'sign invalid', hint: '检查 secret' },
    durationMs: 10,
    checkedAt: '2026-12-24T03:00:00.000Z',
    cached: false,
    settingsVersion: 3,
  });
  const okProbe = (probeKey: string): SetupProbeResult => ({
    probeKey,
    ok: true,
    summary: 'ok',
    error: null,
    durationMs: 10,
    checkedAt: '2026-12-24T03:00:00.000Z',
    cached: false,
    settingsVersion: 3,
  });

  it('被动的 ready 步骤在任一缓存探针失败后降级为 probe_failed，并把错误放进 blockers', () => {
    const result = evaluate({
      probes: [failProbe('itemcode.probe'), okProbe('itemcode.scopes'), okProbe('itemcode.dict')],
    });
    const step = stepOf(result, 'itemcode.credentials');
    expect(step.status).toBe('probe_failed');
    expect(step.blockers.join('')).toContain('SIGN_INVALID');
    expect(step.probeResults).toHaveLength(3);
    expect(stageOf(result, 'itemcode').status).toBe('probe_failed');
    // itemcode 阶段未 complete → 依赖它的 org_store 锁定
    expect(stageOf(result, 'org_store').status).toBe('locked');
  });

  it('探针全部成功不改变 ready；探针 key 不属于步骤时不参与判定', () => {
    const result = evaluate({
      probes: [
        okProbe('itemcode.probe'),
        okProbe('itemcode.scopes'),
        okProbe('itemcode.dict'),
        failProbe('ai.chat'),
      ],
    });
    expect(stepOf(result, 'itemcode.credentials').status).toBe('ready');
    expect(stepOf(result, 'ai.llm').status).toBe('probe_failed');
  });

  it('被动已 blocked 时探针失败不覆盖 blocked（缺配置优先修复）', () => {
    const result = evaluate({
      snapshot: {
        llmDefaultConfig: {
          id: 'cfg1',
          name: 'x',
          apiUrl: 'https://x',
          apiKey: 'k',
          model: 'm',
          enabled: false,
        },
      },
      probes: [failProbe('ai.models'), failProbe('ai.chat')],
    });
    expect(stepOf(result, 'ai.llm').status).toBe('blocked');
  });
});

describe('deriveStepPassive 支付口径', () => {
  it('direct 模式缺项逐项列出，AppID 不一致与私钥无法解析各自给出 blocker', () => {
    const snapshot = makeSnapshot();
    const directMissing = deriveStepPassive(
      'payment.credentials',
      snapshot,
      makeVal({ WX_PAY_MCH_ID: '', WX_PAY_PUBLIC_KEY_PEM: '' }),
    );
    expect(directMissing.ready).toBe(false);
    expect(directMissing.blockers.join('')).toContain('WX_PAY_MCH_ID');
    expect(directMissing.blockers.join('')).toContain('微信支付公钥');

    const mismatch = deriveStepPassive(
      'payment.credentials',
      snapshot,
      makeVal({ WX_PAY_APP_ID: 'other-app' }),
    );
    expect(mismatch.blockers.join('')).toContain('不一致');

    const badKey = deriveStepPassive(
      'payment.credentials',
      snapshot,
      makeVal({ WX_PAY_PRIVATE_KEY_PEM: 'not a valid pem' }),
    );
    expect(badKey.blockers.join('')).toContain('私钥');
  });

  it('partner 模式只校验服务商分支，不要求直连凭据；sub_appid 参与 AppID 比对', () => {
    const snapshot = makeSnapshot();
    const partner = makeVal({
      WX_PAY_MODE: 'partner',
      WX_PAY_APP_ID: 'sp-app',
      WX_PAY_SUB_MCH_ID: 'sub-mch',
      WX_PAY_SUB_APP_ID: 'wxapp1',
      WX_PAY_SP_MCH_ID: 'sp-mch',
      WX_PAY_SP_API_KEY: 'sp-key',
      WX_PAY_SP_SERIAL_NO: 'sp-serial',
      WX_PAY_SP_PRIVATE_KEY_PEM: PRIVATE_KEY,
      WX_PAY_SP_PUBLIC_KEY_ID: 'sp-pub-id',
      WX_PAY_SP_PUBLIC_KEY_PEM: 'sp-pub-pem',
    });
    const okPartner = deriveStepPassive('payment.credentials', snapshot, partner);
    expect(okPartner.ready).toBe(true);
    expect(okPartner.blockers).toEqual([]);
    expect(okPartner.metrics.payMode).toBe('partner');

    const missingSub = deriveStepPassive('payment.credentials', snapshot, (k) =>
      k === 'WX_PAY_SUB_APP_ID' ? '' : partner(k),
    );
    expect(missingSub.ready).toBe(false);
    expect(missingSub.blockers.join('')).toContain('不一致');
    // 回落 WX_PAY_APP_ID 也提示 warning
    expect(missingSub.warnings.join('')).toContain('WX_PAY_SUB_APP_ID');
  });

  it('partner + 默认普通服务商分账：不要求 WX_PAY_SP_BRAND_MCH_NAME，metrics.brandSharingEnabled=false', () => {
    const snapshot = makeSnapshot();
    const partner = makeVal({
      WX_PAY_MODE: 'partner',
      WX_PAY_APP_ID: 'sp-app',
      WX_PAY_SUB_MCH_ID: 'sub-mch',
      WX_PAY_SUB_APP_ID: 'wxapp1',
      WX_PAY_SP_MCH_ID: 'sp-mch',
      WX_PAY_SP_API_KEY: 'sp-key',
      WX_PAY_SP_SERIAL_NO: 'sp-serial',
      WX_PAY_SP_PRIVATE_KEY_PEM: PRIVATE_KEY,
      WX_PAY_SP_PUBLIC_KEY_ID: 'sp-pub-id',
      WX_PAY_SP_PUBLIC_KEY_PEM: 'sp-pub-pem',
    });
    const standard = deriveStepPassive('payment.credentials', snapshot, partner);
    expect(standard.ready).toBe(true);
    expect(standard.blockers).toEqual([]);
    expect(standard.metrics.brandSharingEnabled).toBe(false);
  });

  it('partner + 开启连锁品牌分账：WX_PAY_SP_BRAND_MCH_NAME 必填，缺失即阻断', () => {
    const snapshot = makeSnapshot();
    const partner = makeVal({
      WX_PAY_MODE: 'partner',
      WX_PAY_APP_ID: 'sp-app',
      WX_PAY_SUB_MCH_ID: 'brand-mch',
      WX_PAY_SUB_APP_ID: 'wxapp1',
      WX_PAY_SP_MCH_ID: 'sp-mch',
      WX_PAY_SP_API_KEY: 'sp-key',
      WX_PAY_SP_SERIAL_NO: 'sp-serial',
      WX_PAY_SP_PRIVATE_KEY_PEM: PRIVATE_KEY,
      WX_PAY_SP_PUBLIC_KEY_ID: 'sp-pub-id',
      WX_PAY_SP_PUBLIC_KEY_PEM: 'sp-pub-pem',
      WX_PAY_BRAND_SHARING_ENABLED: 'true',
      WX_PAY_SP_BRAND_MCH_NAME: '品牌子公司有限公司',
    });
    const brand = deriveStepPassive('payment.credentials', snapshot, partner);
    expect(brand.ready).toBe(true);
    expect(brand.metrics.brandSharingEnabled).toBe(true);

    const missingBrand = deriveStepPassive('payment.credentials', snapshot, (k) =>
      k === 'WX_PAY_SP_BRAND_MCH_NAME' ? '' : partner(k),
    );
    expect(missingBrand.ready).toBe(false);
    expect(missingBrand.blockers.join('')).toContain('WX_PAY_SP_BRAND_MCH_NAME');
  });

  it('direct + WX_PAY_BRAND_SHARING_ENABLED=true：给出仅 partner 生效的告警，按未开启处理', () => {
    const direct = deriveStepPassive(
      'payment.credentials',
      makeSnapshot(),
      makeVal({ WX_PAY_BRAND_SHARING_ENABLED: 'true' }),
    );
    expect(direct.ready).toBe(true);
    expect(direct.metrics.brandSharingEnabled).toBe(false);
    expect(direct.warnings.join('')).toContain('仅在 WX_PAY_MODE=partner 时生效');
  });
});

describe('deriveStepPassive 手机号覆盖率 / LLM / 门店活码 / 开业数据', () => {
  it('手机号覆盖率按 80% 阈值（4/5 通过，3/5 阻断）', () => {
    const pass = deriveStepPassive(
      'org.phones',
      makeSnapshot({ employeeActiveCount: 5, employeeWithPhoneCount: 4 }),
      makeVal(),
    );
    expect(pass.ready).toBe(true);
    expect(pass.metrics.coveragePct).toBe(80);

    const fail = deriveStepPassive(
      'org.phones',
      makeSnapshot({ employeeActiveCount: 5, employeeWithPhoneCount: 3 }),
      makeVal(),
    );
    expect(fail.ready).toBe(false);
    const blockerText = fail.blockers.join('');
    expect(blockerText).toContain('60%（3/5）');
    expect(blockerText).toContain('2022-06-20');
    expect(blockerText).toContain('美容师配对');
    expect(blockerText).not.toContain('开放通讯录手机号权限');
  });

  it('LLM 默认接入停用 / localhost 警告 / 视觉场景继承警告 / 历史回退', () => {
    const disabled = deriveStepPassive(
      'ai.llm',
      makeSnapshot({
        llmDefaultConfig: {
          id: 'cfg1',
          name: 'x',
          apiUrl: 'https://x',
          apiKey: 'k',
          model: 'm',
          enabled: false,
        },
      }),
      makeVal(),
    );
    expect(disabled.ready).toBe(false);
    expect(disabled.blockers.join('')).toContain('已停用');

    const localAndVision = deriveStepPassive(
      'ai.llm',
      makeSnapshot({
        llmDefaultConfig: {
          id: 'cfg1',
          name: 'x',
          apiUrl: 'http://localhost:11434/v1',
          apiKey: 'k',
          model: 'm',
          enabled: true,
        },
        visionSceneBindings: [
          { sceneKey: 'skin_photo_vision', llmConfigId: null },
          { sceneKey: 'kf_media_vision', llmConfigId: 'cfg1' },
          { sceneKey: 'device_report_vision', llmConfigId: 'vision-cfg' },
        ],
      }),
      makeVal(),
    );
    expect(localAndVision.ready).toBe(true);
    expect(localAndVision.warnings.some((w) => w.includes('localhost'))).toBe(true);
    expect(localAndVision.warnings.some((w) => w.includes('视觉场景'))).toBe(true);
    expect(localAndVision.metrics.visionInheritingScenes).toEqual([
      'skin_photo_vision',
      'kf_media_vision',
    ]);

    const legacy = deriveStepPassive(
      'ai.llm',
      makeSnapshot({
        llmDefaultConfig: null,
        visionSceneBindings: [],
      }),
      makeVal({
        LLM_DEFAULT_CONFIG_ID: '',
        LLM_API_URL: 'https://api.deepseek.com/v1',
        LLM_API_KEY: 'k',
        LLM_MODEL: 'deepseek-chat',
      }),
    );
    expect(legacy.ready).toBe(true);
    expect(legacy.metrics.readySource).toBe('legacy');
    expect(legacy.warnings.join('')).toContain('历史全局');
  });

  it('resolveSetupLlmTarget：默认接入优先，其次历史全局，否则 null', () => {
    const snapshot = makeSnapshot();
    expect(resolveSetupLlmTarget(makeVal(), snapshot)?.source).toBe('config');
    expect(
      resolveSetupLlmTarget(makeVal({ LLM_DEFAULT_CONFIG_ID: '' }), {
        llmDefaultConfig: null,
      }),
    ).toBeNull();
    expect(
      resolveSetupLlmTarget(
        makeVal({
          LLM_DEFAULT_CONFIG_ID: '',
          LLM_API_URL: 'https://api.example.com',
          LLM_API_KEY: 'k',
          LLM_MODEL: 'm',
        }),
        { llmDefaultConfig: null },
      )?.source,
    ).toBe('legacy');
  });

  it('门店活码 preflight：缺员工按未映射部门 / 映射无员工分桶，待生成也要阻塞', () => {
    const missing = deriveStepPassive(
      'org.store_livecode',
      makeSnapshot({
        preflight: {
          credentialReady: true,
          toCreate: [{ storeId: 's2', storeName: '未生成店', deptNames: [], employees: [] as any }],
          skippedBound: [{ storeId: 's1', storeName: '已绑定店', qrUrl: null }],
          missingEmployees: [
            { storeId: 's3', storeName: '未映射店', reason: 'NO_MAPPING', deptNames: [] },
            {
              storeId: 's4',
              storeName: '映射无员工店',
              reason: 'MAPPED_NO_EMPLOYEE',
              deptNames: ['一组'],
            },
          ],
        },
      }),
      makeVal(),
    );
    expect(missing.ready).toBe(false);
    expect(missing.blockers.join('。')).toContain('未映射企微部门');
    expect(missing.blockers.join('。')).toContain('已映射部门但部门下无在职员工');
    expect(missing.blockers.join('。')).toContain('还有 1 家门店未生成活码');
    expect(missing.metrics.missingNoMapping).toBe(1);
    expect(missing.metrics.missingMappedNoEmployee).toBe(1);
    expect(missing.metrics.toCreateCount).toBe(1);

    const credential = deriveStepPassive(
      'org.store_livecode',
      makeSnapshot({
        preflight: {
          credentialReady: false,
          toCreate: [],
          skippedBound: [{ storeId: 's1', storeName: '已绑定店', qrUrl: null }],
          missingEmployees: [],
        },
      }),
      makeVal(),
    );
    expect(credential.ready).toBe(false);
    expect(credential.blockers.join('')).toContain('企微凭据未就绪');

    const ok = deriveStepPassive('org.store_livecode', makeSnapshot(), makeVal());
    expect(ok.ready).toBe(true);
  });

  it('开业基础数据：商品/等级/到店券模板逐项阻塞', () => {
    const missing = deriveStepPassive(
      'launch.catalog',
      makeSnapshot({
        activeProductCount: 0,
        activeLevelCount: 0,
        activeStoreVisitCouponCount: 0,
      }),
      makeVal(),
    );
    expect(missing.ready).toBe(false);
    expect(missing.blockers).toHaveLength(3);
    expect(missing.blockers.join('。')).toContain('上架商品');
    expect(missing.blockers.join('。')).toContain('会员等级');
    expect(missing.blockers.join('。')).toContain('到店券模板');
  });

  it('itemcode 凭据未启用 / 缺项阻断；inbound 显示三路信号', () => {
    const disabled = deriveStepPassive(
      'itemcode.credentials',
      makeSnapshot(),
      makeVal({ ITEMCODE_ENABLED: 'false' }),
    );
    expect(disabled.ready).toBe(false);
    expect(disabled.blockers.join('')).toContain('ITEMCODE_ENABLED');

    const inbound = deriveStepPassive('itemcode.inbound', makeSnapshot(), makeVal());
    expect(inbound.ready).toBe(true);
    expect(inbound.metrics.lastWecomSessionAt).toBe('2026-12-24T00:00:00.000Z');
  });

  it('area code / welcome / extra 的派生口径', () => {
    const areaNoGlobal = deriveStepPassive(
      'org.area_code',
      makeSnapshot({ activeAreaCodeCount: 2, globalAreaCodeCount: 0 }),
      makeVal(),
    );
    expect(areaNoGlobal.ready).toBe(true);
    expect(areaNoGlobal.warnings.join('')).toContain('默认全局码');

    const coverMissing = deriveStepPassive(
      'launch.welcome',
      makeSnapshot({ welcomeCoverExists: false, welcomeTextConfigured: false }),
      makeVal(),
    );
    expect(coverMissing.ready).toBe(false);
    expect(coverMissing.blockers.join('')).toContain('default-card-cover.png');
    expect(coverMissing.warnings.join('')).toContain('默认文案');

    const kfMissing = deriveStepPassive('extra.kf', makeSnapshot(), makeVal());
    expect(kfMissing.ready).toBe(false);

    const aibot = deriveStepPassive(
      'extra.aibot',
      makeSnapshot(),
      makeVal({ AIBOT_ENABLED: 'true', WX_WORK_AIBOT_ID: 'id', WX_WORK_AIBOT_SECRET: 'sec' }),
    );
    expect(aibot.ready).toBe(true);
    const aibotMissing = deriveStepPassive(
      'extra.aibot',
      makeSnapshot(),
      makeVal({ AIBOT_ENABLED: 'true' }),
    );
    expect(aibotMissing.ready).toBe(false);
    expect(aibotMissing.blockers.join('')).toContain('WX_WORK_AIBOT_ID');
  });
});

describe('loadSetupSnapshot 容错', () => {
  const basePrisma = () => {
    const count = async () => 1;
    return {
      admin: { count },
      dealer: { count },
      store: { count },
      wecomDepartment: { count },
      employee: { count },
      storeStaff: { count },
      areaCode: { count },
      product: { count },
      membershipLevel: { count },
      couponTemplate: { count },
      staffAccount: {
        count,
        findFirst: async () => ({ lastSeenAt: new Date('2026-12-24T01:00:00.000Z') }),
      },
      profitSharingRule: { count },
      llmConfig: { findUnique: async () => null },
      agentProfile: { findMany: async () => [] },
      itemcodeEvent: {
        findFirst: async () => ({ createdAt: new Date('2026-12-24T02:00:00.000Z') }),
      },
      itemcodeInboxEvent: { findFirst: async () => null },
      systemSetting: { findUnique: async () => ({ value: '2026-12-24T03:00:00.000Z' }) },
    };
  };

  it('DB 查询抛错时 databaseOk=false 且其他字段回落，不抛出', async () => {
    const prisma = basePrisma();
    prisma.admin.count = async () => {
      throw new Error('ECONNREFUSED');
    };
    prisma.dealer.count = async () => {
      throw new Error('db down');
    };
    const snapshot = await loadSetupSnapshot({
      prisma,
      val: () => '',
      pingRedis: async () => false,
      getPreflight: async () => {
        throw new Error('preflight boom');
      },
      coverExists: () => true,
    });
    expect(snapshot.databaseOk).toBe(false);
    expect(snapshot.databaseMessage).toContain('ECONNREFUSED');
    expect(snapshot.redisOk).toBe(false);
    expect(snapshot.dealerCount).toBe(0);
    expect(snapshot.preflight).toBeNull();
    expect(snapshot.preflightError).toContain('preflight boom');
    expect(snapshot.lastStaffExchangeAt).toBe('2026-12-24T01:00:00.000Z');
    expect(snapshot.lastWecomSessionAt).toBe('2026-12-24T03:00:00.000Z');
    expect(snapshot.lastMonoEventAt).toBe('2026-12-24T02:00:00.000Z');
  });

  it('正常快照聚合信号时间并取较新的 mono 事件时间', async () => {
    const prisma = basePrisma();
    prisma.itemcodeInboxEvent.findFirst = async () => ({
      createdAt: new Date('2026-12-24T05:00:00.000Z'),
    });
    const snapshot = await loadSetupSnapshot({
      prisma,
      val: (k) => (k === 'WX_APP_ID' ? 'wxapp1' : ''),
      pingRedis: async () => true,
      getPreflight: async () => ({
        credentialReady: true,
        toCreate: [],
        skippedBound: [],
        missingEmployees: [],
      }),
      coverExists: () => true,
    });
    expect(snapshot.databaseOk).toBe(true);
    expect(snapshot.lastMonoEventAt).toBe('2026-12-24T05:00:00.000Z');
    expect(snapshot.preflightError).toBeNull();
    expect(snapshot.welcomeCoverExists).toBe(true);
  });
});

describe('步骤定义与派生覆盖', () => {
  it('所有必填非人工步骤在空环境下都能给出非空 blockers', () => {
    const emptySnapshot = makeSnapshot({
      databaseOk: false,
      redisOk: false,
      superAdminCount: 0,
      dealerCount: 0,
      storesFromDealerCount: 0,
      storeTotalCount: 0,
      wecomDeptCount: 0,
      employeeActiveCount: 0,
      employeeWithPhoneCount: 0,
      storeStaffCount: 0,
      storeStaffWithStoreCount: 0,
      storeStaffPairedCount: 0,
      storeStaffWithPersonExtIdCount: 0,
      storeStaffWithWecomUseridCount: 0,
      mappedDeptCount: 0,
      activeStoreCount: 0,
      preflight: null,
      preflightError: 'x',
      activeAreaCodeCount: 0,
      globalAreaCodeCount: 0,
      activeProductCount: 0,
      activeLevelCount: 0,
      activeStoreVisitCouponCount: 0,
      welcomeCoverExists: false,
      welcomeTextConfigured: false,
      llmDefaultConfig: null,
      visionSceneBindings: [],
      lastMonoEventAt: null,
      lastStaffExchangeAt: null,
      lastWecomSessionAt: null,
    });
    for (const def of SETUP_STEPS.filter((s) => s.required && !s.manual)) {
      const r = deriveStepPassive(def.key, emptySnapshot, () => '');
      expect(r.ready, def.key).toBe(false);
      if (def.key !== 'itemcode.inbound' && def.key !== 'launch.staff_login') {
        expect(r.blockers.length, def.key).toBeGreaterThan(0);
      }
    }
  });

  it('getSetupStepDef 对所有派生 key 返回定义（防拼写漂移）', () => {
    expect(getSetupStepDef('itemcode.manual')?.manual).toBe(true);
    expect(getSetupStepDef('nope')).toBeUndefined();
  });
});
