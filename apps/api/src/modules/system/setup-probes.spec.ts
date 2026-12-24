import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSetupStepDef, type SetupStepDef } from '@meiliclub/shared';
import {
  __resetSetupProbeCacheForTest,
  getCachedSetupProbes,
  runSetupProbes,
  type SetupProbeDeps,
} from './setup-probes';

const DEFAULT_SETTINGS: Record<string, string> = {
  WX_APP_ID: 'wxapp1',
  WX_APP_SECRET: 'wxsecret',
  WX_WORK_CORP_ID: 'corp1',
  WX_WORK_SECRET: 'wecomsecret',
  WX_WORK_STAFF_DEPARTMENT_ID: '1',
  ITEMCODE_API_URL: 'https://itemcode.example.com/api',
  ITEMCODE_APP_ID: 'mall_app1',
  ITEMCODE_APP_SECRET: 'itemcode-secret',
  ITEMCODE_ENABLED: 'true',
  LLM_DEFAULT_CONFIG_ID: 'cfg1',
};

interface MockOverrides {
  settings?: Record<string, string>;
  version?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
  wechat?: Partial<SetupProbeDeps['wechat']>;
  wecomApi?: Partial<SetupProbeDeps['wecomApi']>;
  itemcodeClient?: Partial<SetupProbeDeps['itemcodeClient']>;
  preflight?: SetupProbeDeps['preflight'];
  llmConfig?: Record<string, unknown> | null;
}

function makeDeps(o: MockOverrides = {}): SetupProbeDeps {
  const settingsValues = { ...DEFAULT_SETTINGS, ...(o.settings ?? {}) };
  return {
    prisma: {
      llmConfig: {
        findUnique: vi.fn(async () => o.llmConfig ?? null),
      },
    },
    settings: {
      get: (k: string) => settingsValues[k],
      getVersion: () => o.version ?? 1,
    } as SetupProbeDeps['settings'],
    wechat: {
      getAccessToken: vi.fn(async () => 'token-abc-123456'),
      ...o.wechat,
    },
    wecomApi: {
      getAccessToken: vi.fn(async () => 'wecom-token'),
      listDepartments: vi.fn(async () => ({
        department: [
          { id: 1, name: '总部' },
          { id: 2, name: '滨江店' },
        ],
      })),
      ...o.wecomApi,
    },
    itemcodeClient: {
      isEnabled: vi.fn(() => settingsValues.ITEMCODE_ENABLED === 'true'),
      configGaps: vi.fn(() =>
        ['ITEMCODE_API_URL', 'ITEMCODE_APP_ID', 'ITEMCODE_APP_SECRET'].filter(
          (k) => !settingsValues[k],
        ),
      ),
      probe: vi.fn(async () => ({
        ok: true,
        appId: 'mall_****pp1',
        latencyMs: 42,
        clockSkewSeconds: 1,
        warning: null,
        error: null,
      })),
      dictPage: vi.fn(async () => ({
        items: [{ name: '滨江店' }],
        hasMore: false,
      })),
      ...o.itemcodeClient,
    } as SetupProbeDeps['itemcodeClient'],
    preflight:
      o.preflight ??
      (async () => ({
        credentialReady: true,
        toCreate: [],
        skippedBound: [{ storeName: '滨江店' }],
        missingEmployees: [],
      })),
    fetchImpl: o.fetchImpl,
    now: o.now,
  };
}

const stepDef = (key: string): SetupStepDef => getSetupStepDef(key)!;

beforeEach(() => {
  __resetSetupProbeCacheForTest();
});

describe('miniapp.token 探针', () => {
  it('成功返回 ok', async () => {
    const results = await runSetupProbes({
      stepDef: stepDef('miniapp.access'),
      deps: makeDeps(),
    });
    expect(results).toHaveLength(1);
    expect(results[0].ok).toBe(true);
    expect(results[0].summary).toContain('access_token');
  });

  it('缺配置 → MINIAPP_NOT_CONFIGURED 带 hint；上游抛错 → MINIAPP_TOKEN_FAILED', async () => {
    const missing = await runSetupProbes({
      stepDef: stepDef('miniapp.access'),
      deps: makeDeps({ settings: { WX_APP_SECRET: '' } }),
    });
    expect(missing[0].ok).toBe(false);
    expect(missing[0].error?.code).toBe('MINIAPP_NOT_CONFIGURED');
    expect(missing[0].error?.hint).toBeTruthy();

    __resetSetupProbeCacheForTest();
    const failed = await runSetupProbes({
      stepDef: stepDef('miniapp.access'),
      deps: makeDeps({
        wechat: {
          getAccessToken: async () => {
            throw new Error('invalid appsecret (errcode: 40125)');
          },
        },
      }),
    });
    expect(failed[0].error?.code).toBe('MINIAPP_TOKEN_FAILED');
    expect(failed[0].error?.message).toContain('40125');
  });
});

describe('wecom.org 探针', () => {
  it('gettoken + 根部门部门数 > 0 → ok', async () => {
    const [r] = await runSetupProbes({
      stepDef: stepDef('wecom.access'),
      deps: makeDeps(),
    });
    expect(r.ok).toBe(true);
    expect(r.summary).toContain('部门数 2');
    expect(r.detail?.rootDeptId).toBe(1);
  });

  it('gettoken errcode 60020 映射为 WECOM_ERRCODE_60020 并带可信 IP 指引', async () => {
    const [r] = await runSetupProbes({
      stepDef: stepDef('wecom.access'),
      deps: makeDeps({
        wecomApi: {
          getAccessToken: async () => {
            throw new Error(
              '获取企业微信 access_token 失败: not allow to access from your ip (errcode: 60020)',
            );
          },
        },
      }),
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('WECOM_ERRCODE_60020');
    expect(r.error?.hint).toContain('可信 IP');
  });

  it('部门列表为空 → WECOM_DEPARTMENTS_EMPTY', async () => {
    const [r] = await runSetupProbes({
      stepDef: stepDef('wecom.access'),
      deps: makeDeps({
        wecomApi: { listDepartments: async () => ({ department: [] }) },
      }),
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('WECOM_DEPARTMENTS_EMPTY');
  });
});

describe('itemcode 探针', () => {
  it('itemcode.probe 透传客户端探针结果并翻译错误码', async () => {
    const ok = await runSetupProbes({
      stepDef: stepDef('itemcode.credentials'),
      probeKeys: ['itemcode.probe'],
      deps: makeDeps(),
    });
    expect(ok[0].ok).toBe(true);
    expect(ok[0].summary).toContain('签名连通正常');

    __resetSetupProbeCacheForTest();
    const fail = await runSetupProbes({
      stepDef: stepDef('itemcode.credentials'),
      probeKeys: ['itemcode.probe'],
      deps: makeDeps({
        itemcodeClient: {
          probe: async () => ({
            ok: false,
            appId: '',
            latencyMs: 5,
            clockSkewSeconds: null,
            warning: null,
            error: { code: 'SIGN_INVALID', message: 'sign invalid' },
          }),
        },
      }),
    });
    expect(fail[0].ok).toBe(false);
    expect(fail[0].error?.code).toBe('SIGN_INVALID');
    expect(fail[0].error?.hint).toContain('ITEMCODE_APP_SECRET');
  });

  it('itemcode.scopes：422 INVALID_PARAM 视为 scope 已授权，14 项全通过', async () => {
    const fetchImpl = vi.fn(async (url: any) => {
      if (String(url).includes('/open/mall/dict/dealers')) {
        return new Response(JSON.stringify({ items: [], hasMore: false }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ error: { code: 'INVALID_PARAM', message: 'invalid' } }),
        { status: 422 },
      );
    }) as unknown as typeof fetch;
    const [r] = await runSetupProbes({
      stepDef: stepDef('itemcode.credentials'),
      probeKeys: ['itemcode.scopes'],
      deps: makeDeps({ fetchImpl }),
    });
    expect(r.ok).toBe(true);
    expect(r.summary).toContain('14 项');
    expect((r.detail as any).grantedCount).toBe(14);
    expect(fetchImpl).toHaveBeenCalledTimes(14);
    // 写接口必须以 POST + '{}' 发送（与签名 rawBody 一致）
    const setStoresCall = (fetchImpl as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('/open/mall/guide/set_stores'),
    );
    expect(setStoresCall[1].method).toBe('POST');
    expect(setStoresCall[1].body).toBe('{}');
    expect(setStoresCall[1].headers['Content-Type']).toBe('application/json');
  });

  it('itemcode.scopes：403 SCOPE_DENIED 汇总缺失 scope；401 SIGN_INVALID 优先报鉴权错误', async () => {
    const deniedFetch = vi.fn(async (url: any) => {
      if (String(url).includes('/open/mall/guide/set_stores')) {
        return new Response(
          JSON.stringify({ error: { code: 'SCOPE_DENIED', message: 'missing scope' } }),
          { status: 403 },
        );
      }
      if (String(url).includes('/open/mall/dict/dealers')) {
        return new Response(JSON.stringify({ items: [], hasMore: false }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ error: { code: 'INVALID_PARAM', message: 'invalid' } }),
        { status: 422 },
      );
    }) as unknown as typeof fetch;
    const [denied] = await runSetupProbes({
      stepDef: stepDef('itemcode.credentials'),
      probeKeys: ['itemcode.scopes'],
      deps: makeDeps({ fetchImpl: deniedFetch }),
    });
    expect(denied.ok).toBe(false);
    expect(denied.error?.code).toBe('SCOPE_DENIED');
    expect(denied.error?.message).toContain('write:guide_stores');
    expect(denied.error?.hint).toContain('mono');

    __resetSetupProbeCacheForTest();
    const authFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: 'SIGN_INVALID', message: 'bad sign' } }), {
          status: 401,
        }),
    ) as unknown as typeof fetch;
    const [authErr] = await runSetupProbes({
      stepDef: stepDef('itemcode.credentials'),
      probeKeys: ['itemcode.scopes'],
      deps: makeDeps({ fetchImpl: authFetch }),
    });
    expect(authErr.ok).toBe(false);
    expect(authErr.error?.code).toBe('SIGN_INVALID');
    expect(authErr.error?.hint).toContain('ITEMCODE_APP_SECRET');
  });

  it('itemcode.scopes 未启用或缺少配置 → NOT_CONFIGURED（不外呼）', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const [r] = await runSetupProbes({
      stepDef: stepDef('itemcode.credentials'),
      probeKeys: ['itemcode.scopes'],
      deps: makeDeps({
        settings: { ITEMCODE_ENABLED: 'false' },
        fetchImpl,
      }),
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('NOT_CONFIGURED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('itemcode.dict：dealers 为空 → DICT_EMPTY；非空 → ok', async () => {
    const empty = await runSetupProbes({
      stepDef: stepDef('itemcode.credentials'),
      probeKeys: ['itemcode.dict'],
      deps: makeDeps({
        itemcodeClient: { dictPage: async () => ({ items: [], hasMore: false }) },
      }),
    });
    expect(empty[0].ok).toBe(false);
    expect(empty[0].error?.code).toBe('DICT_EMPTY');

    __resetSetupProbeCacheForTest();
    const ok = await runSetupProbes({
      stepDef: stepDef('itemcode.credentials'),
      probeKeys: ['itemcode.dict'],
      deps: makeDeps(),
    });
    expect(ok[0].ok).toBe(true);
    expect(ok[0].summary).toContain('滨江店');
  });
});

describe('AI 探针', () => {
  const llmCfg = {
    id: 'cfg1',
    name: 'DeepSeek 官方',
    apiUrl: 'https://llm.example.com/v1',
    apiKey: 'sk-test',
    model: 'deepseek-chat',
    enabled: true,
  };

  it('ai.models：返回模型列表且包含默认模型', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }),
          { status: 200 },
        ),
    ) as unknown as typeof fetch;
    const [r] = await runSetupProbes({
      stepDef: stepDef('ai.llm'),
      probeKeys: ['ai.models'],
      deps: makeDeps({ llmConfig: llmCfg, fetchImpl }),
    });
    expect(r.ok).toBe(true);
    expect(r.summary).toContain('2 个模型');
    expect(r.summary).toContain('默认模型在列表中');
  });

  it('ai.chat：最小对话成功；上游 401 → LLM_CHAT_FAILED', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ model: 'deepseek-chat', choices: [{ message: { content: 'pong' } }] }),
          { status: 200 },
        ),
    ) as unknown as typeof fetch;
    const [ok] = await runSetupProbes({
      stepDef: stepDef('ai.llm'),
      probeKeys: ['ai.chat'],
      deps: makeDeps({ llmConfig: llmCfg, fetchImpl }),
    });
    expect(ok.ok).toBe(true);
    expect(ok.summary).toContain('pong');
    const call = (fetchImpl as any).mock.calls[0];
    expect(String(call[0])).toBe('https://llm.example.com/v1/chat/completions');
    expect(JSON.parse(call[1].body).model).toBe('deepseek-chat');

    __resetSetupProbeCacheForTest();
    const badFetch = vi.fn(
      async () => new Response('unauthorized', { status: 401 }),
    ) as unknown as typeof fetch;
    const [failed] = await runSetupProbes({
      stepDef: stepDef('ai.llm'),
      probeKeys: ['ai.chat'],
      deps: makeDeps({ llmConfig: llmCfg, fetchImpl: badFetch }),
    });
    expect(failed.ok).toBe(false);
    expect(failed.error?.code).toBe('LLM_CHAT_FAILED');
  });

  it('默认接入未就绪 → LLM_NOT_READY（不外呼）', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const [r] = await runSetupProbes({
      stepDef: stepDef('ai.llm'),
      probeKeys: ['ai.models'],
      deps: makeDeps({ llmConfig: null, fetchImpl }),
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('LLM_NOT_READY');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('org.livecode_preflight 探针', () => {
  it('预检通过 → ok；缺员工/待生成 → LIVE_CODE_PREFLIGHT_BLOCKED；凭证未就绪 → LIVE_CODE_CREDENTIAL_NOT_READY', async () => {
    const [ok] = await runSetupProbes({
      stepDef: stepDef('org.store_livecode'),
      deps: makeDeps(),
    });
    expect(ok.ok).toBe(true);
    expect(ok.summary).toContain('已绑定 1 家');

    __resetSetupProbeCacheForTest();
    const [blocked] = await runSetupProbes({
      stepDef: stepDef('org.store_livecode'),
      deps: makeDeps({
        preflight: async () => ({
          credentialReady: true,
          toCreate: [{ storeName: '待生成店' }],
          skippedBound: [],
          missingEmployees: [
            { storeName: '未映射店', reason: 'NO_MAPPING', deptNames: [] },
            { storeName: '无员工店', reason: 'MAPPED_NO_EMPLOYEE', deptNames: ['一组'] },
          ],
        }),
      }),
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.error?.code).toBe('LIVE_CODE_PREFLIGHT_BLOCKED');
    expect(blocked.error?.message).toContain('待生成 1 家');
    expect(blocked.error?.message).toContain('缺员工 2 家');

    __resetSetupProbeCacheForTest();
    const [noCred] = await runSetupProbes({
      stepDef: stepDef('org.store_livecode'),
      deps: makeDeps({
        preflight: async () => ({
          credentialReady: false,
          toCreate: [],
          skippedBound: [],
          missingEmployees: [],
        }),
      }),
    });
    expect(noCred.error?.code).toBe('LIVE_CODE_CREDENTIAL_NOT_READY');
  });
});

describe('探针缓存与参数校验', () => {
  it('第二次调用命中缓存（cached=true）；settingsVersion 变化或过期后重新执行', async () => {
    let now = 1_000_000;
    let version = 1;
    const deps = makeDeps({ now: () => now });
    (deps.settings as any).getVersion = () => version;
    const first = await runSetupProbes({ stepDef: stepDef('miniapp.access'), deps });
    expect(first[0].cached).toBe(false);
    const second = await runSetupProbes({ stepDef: stepDef('miniapp.access'), deps });
    expect(second[0].cached).toBe(true);
    expect(deps.wechat.getAccessToken as any).toHaveBeenCalledTimes(1);

    version = 2;
    const third = await runSetupProbes({ stepDef: stepDef('miniapp.access'), deps });
    expect(third[0].cached).toBe(false);
    expect(deps.wechat.getAccessToken as any).toHaveBeenCalledTimes(2);

    now += 5 * 60_000 + 1;
    const fourth = await runSetupProbes({ stepDef: stepDef('miniapp.access'), deps });
    expect(fourth[0].cached).toBe(false);
    expect(deps.wechat.getAccessToken as any).toHaveBeenCalledTimes(3);
  });

  it('getCachedSetupProbes 只返回当前版本且未过期结果', async () => {
    const now = 1_000_000;
    const deps = makeDeps({ now: () => now });
    await runSetupProbes({ stepDef: stepDef('miniapp.access'), deps });
    expect(getCachedSetupProbes(1, () => now)).toHaveLength(1);
    expect(getCachedSetupProbes(2, () => now)).toHaveLength(0);
    expect(getCachedSetupProbes(1, () => now + 5 * 60_000 + 1)).toHaveLength(0);
  });

  it('只允许执行步骤定义内的探针 key；未定义的 probeKey 被过滤为空结果', async () => {
    const deps = makeDeps();
    const out = await runSetupProbes({
      stepDef: stepDef('miniapp.access'),
      probeKeys: ['wecom.org'],
      deps,
    });
    expect(out).toEqual([]);
  });

  it('未知探针在 executeProbe 兜底为 UNKNOWN_PROBE', async () => {
    const out = await runSetupProbes({
      stepDef: { key: 'x', probes: ['nope.probe'] },
      deps: makeDeps(),
    });
    expect(out[0].ok).toBe(false);
    expect(out[0].error?.code).toBe('UNKNOWN_PROBE');
  });
});
