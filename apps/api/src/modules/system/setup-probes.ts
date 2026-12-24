import {
  ITEMCODE_SCOPE_PROBES,
  SETUP_PROBE_ERROR_HINTS,
  getSetupProbeErrorHint,
  type SetupProbeResult,
  type SetupStepDef,
} from '@meiliclub/shared';
import { buildSignedHeaders } from '../itemcode/services/itemcode-signing';
import { resolveLlmTargetFromParts, type SetupLlmTarget } from './setup-status.util';

/** 探针结果缓存：成功 5 分钟、失败 30 秒（避免重复点击反复外呼，同时失败可快速重试） */
const PROBE_OK_TTL_MS = 5 * 60_000;
const PROBE_FAIL_TTL_MS = 30_000;
/** 单次 mast 请求超时 */
const PROBE_FETCH_TIMEOUT_MS = 10_000;
const LLM_CHAT_TIMEOUT_MS = 15_000;
/** mono scope 探活并发 */
const SCOPE_PROBE_CONCURRENCY = 5;

interface ProbeCacheEntry {
  result: SetupProbeResult;
  expiresAt: number;
  settingsVersion: number;
}

const probeCache = new Map<string, ProbeCacheEntry>();

/** 仅供测试重置探针缓存 */
export function __resetSetupProbeCacheForTest() {
  probeCache.clear();
}

/** 返回与当前 settingsVersion 匹配且未过期的缓存结果（cached=true） */
export function getCachedSetupProbes(
  settingsVersion: number,
  now: () => number = Date.now,
): SetupProbeResult[] {
  const ts = now();
  const out: SetupProbeResult[] = [];
  for (const entry of probeCache.values()) {
    if (entry.settingsVersion !== settingsVersion) continue;
    if (entry.expiresAt <= ts) continue;
    out.push({ ...entry.result, cached: true });
  }
  return out;
}

// ============================================
// 探针依赖（便于单测注入替身）
// ============================================

export interface SetupItemcodeProbeLike {
  ok: boolean;
  appId: string;
  latencyMs: number;
  clockSkewSeconds: number | null;
  warning: string | null;
  error: { code: string; message: string } | null;
}

export interface SetupProbeDeps {
  prisma: any;
  settings: {
    get(key: string): string | undefined;
  };
  wechat: { getAccessToken(): Promise<string> };
  wecomApi: {
    getAccessToken(corpId: string, secret: string): Promise<string>;
    listDepartments(accessToken: string, departmentId?: number): Promise<any>;
  };
  itemcodeClient: {
    isEnabled(): boolean;
    configGaps(): string[];
    probe(): Promise<SetupItemcodeProbeLike>;
    dictPage(
      type: 'dealers',
      query?: Record<string, unknown>,
    ): Promise<{
      items: Array<{ name?: string } & Record<string, unknown>>;
      hasMore: boolean;
    }>;
  };
  preflight: () => Promise<{
    credentialReady: boolean;
    toCreate: Array<{ storeName: string }>;
    skippedBound: Array<{ storeName: string }>;
    missingEmployees: Array<{
      storeName: string;
      reason: 'MAPPED_NO_EMPLOYEE' | 'NO_MAPPING';
      deptNames: string[];
    }>;
  }>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface ProbeExecutionInput {
  deps: SetupProbeDeps;
  val: (key: string) => string;
  settingsVersion: number;
  nowMs: number;
}

const getFetch = (deps: SetupProbeDeps): typeof fetch => deps.fetchImpl ?? fetch;

function okResult(
  probeKey: string,
  started: number,
  nowMs: number,
  settingsVersion: number,
  summary: string,
  detail?: Record<string, unknown>,
): SetupProbeResult {
  return {
    probeKey,
    ok: true,
    summary,
    ...(detail ? { detail } : {}),
    error: null,
    durationMs: Math.max(0, nowMs - started),
    checkedAt: new Date(nowMs).toISOString(),
    cached: false,
    settingsVersion,
  };
}

function failResult(
  probeKey: string,
  started: number,
  nowMs: number,
  settingsVersion: number,
  code: string,
  message: string,
  detail?: Record<string, unknown>,
): SetupProbeResult {
  const hint = getSetupProbeErrorHint(code);
  return {
    probeKey,
    ok: false,
    summary: message,
    ...(detail ? { detail } : {}),
    error: { code, message, ...(hint ? { hint } : {}) },
    durationMs: Math.max(0, nowMs - started),
    checkedAt: new Date(nowMs).toISOString(),
    cached: false,
    settingsVersion,
  };
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** 从企微错误 message（「... (errcode: N)」）提取 errcode 并映射为可翻译错误码 */
function wecomErrorCode(e: unknown, fallback: string): string {
  const msg = errMsg(e);
  const m = msg.match(/errcode:\s*(-?\d+)/);
  if (m) {
    const code = `WECOM_ERRCODE_${m[1]}`;
    if (SETUP_PROBE_ERROR_HINTS[code]) return code;
  }
  return fallback;
}

// ============================================
// 各探针实现
// ============================================

async function probeMiniappToken(
  input: ProbeExecutionInput,
  started: number,
): Promise<SetupProbeResult> {
  const { deps, val, nowMs, settingsVersion } = input;
  const probeKey = 'miniapp.token';
  if (!val('WX_APP_ID') || !val('WX_APP_SECRET')) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      'MINIAPP_NOT_CONFIGURED',
      '小程序凭据未配置：缺少 WX_APP_ID / WX_APP_SECRET',
    );
  }
  try {
    const token = await deps.wechat.getAccessToken();
    return okResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      `access_token 获取成功（${token.slice(0, 8)}…）`,
      {
        appId: val('WX_APP_ID'),
      },
    );
  } catch (e) {
    return failResult(probeKey, started, nowMs, settingsVersion, 'MINIAPP_TOKEN_FAILED', errMsg(e));
  }
}

async function probeWecomOrg(
  input: ProbeExecutionInput,
  started: number,
): Promise<SetupProbeResult> {
  const { deps, val, nowMs, settingsVersion } = input;
  const probeKey = 'wecom.org';
  const corpId = val('WX_WORK_CORP_ID');
  const secret = val('WX_WORK_SECRET');
  if (!corpId || !secret) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      'WECOM_NOT_CONFIGURED',
      '企微凭据未配置：缺少 WX_WORK_CORP_ID / WX_WORK_SECRET',
    );
  }
  let token: string;
  try {
    token = await deps.wecomApi.getAccessToken(corpId, secret);
  } catch (e) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      wecomErrorCode(e, 'WECOM_GETTOKEN_FAILED'),
      errMsg(e),
    );
  }
  const rootRaw = val('WX_WORK_STAFF_DEPARTMENT_ID');
  const rootDeptId = rootRaw && /^\d+$/.test(rootRaw) ? Number(rootRaw) : undefined;
  try {
    const res = await deps.wecomApi.listDepartments(token, rootDeptId);
    const depts: Array<{ name?: string; id?: number }> = Array.isArray(res?.department)
      ? res.department
      : [];
    const detail = {
      rootDeptId: rootDeptId ?? null,
      departmentCount: depts.length,
      sampleDepartments: depts.slice(0, 5).map((d) => d.name ?? d.id),
    };
    if (depts.length === 0) {
      return failResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        'WECOM_DEPARTMENTS_EMPTY',
        `gettoken 成功但根部门（${rootDeptId ?? '全量'}）下没有可见部门：请检查应用可见范围与 WX_WORK_STAFF_DEPARTMENT_ID`,
        detail,
      );
    }
    return okResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      `gettoken 成功，根部门（${rootDeptId ?? '全量'}）下部门数 ${depts.length}`,
      detail,
    );
  } catch (e) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      wecomErrorCode(e, 'WECOM_DEPARTMENTS_EMPTY'),
      errMsg(e),
    );
  }
}

async function probeItemcodeConnectivity(
  input: ProbeExecutionInput,
  started: number,
): Promise<SetupProbeResult> {
  const { deps, nowMs, settingsVersion } = input;
  const probeKey = 'itemcode.probe';
  try {
    const r = await deps.itemcodeClient.probe();
    const detail = {
      appId: r.appId,
      latencyMs: r.latencyMs,
      clockSkewSeconds: r.clockSkewSeconds,
      warning: r.warning,
    };
    if (r.ok) {
      const skewText = r.clockSkewSeconds === null ? '未知' : `${r.clockSkewSeconds}s`;
      return okResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        `签名连通正常（延迟 ${r.latencyMs}ms，时钟偏移 ${skewText}）${r.warning ? `；${r.warning}` : ''}`,
        detail,
      );
    }
    const code = r.error?.code ?? 'UNKNOWN';
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      code,
      r.error?.message ?? '探针失败',
      detail,
    );
  } catch (e) {
    return failResult(probeKey, started, nowMs, settingsVersion, 'UNKNOWN', errMsg(e));
  }
}

interface ScopeItemOutcome {
  scope: string;
  label: string;
  method: 'GET' | 'POST';
  path: string;
  outcome: 'granted' | 'denied' | 'error';
  status: number | null;
  code?: string;
  message?: string;
}

async function parseErrorBody(res: Response): Promise<{ code: string | null; message: string }> {
  try {
    const body: any = await res.json();
    const code = typeof body?.error?.code === 'string' ? body.error.code : null;
    const message =
      typeof body?.error?.message === 'string' ? body.error.message : `HTTP ${res.status}`;
    return { code, message };
  } catch {
    return { code: null, message: `HTTP ${res.status}` };
  }
}

async function probeItemcodeScopes(
  input: ProbeExecutionInput,
  started: number,
): Promise<SetupProbeResult> {
  const { deps, val, nowMs, settingsVersion } = input;
  const probeKey = 'itemcode.scopes';
  const gaps = deps.itemcodeClient.configGaps();
  if (!deps.itemcodeClient.isEnabled() || gaps.length > 0) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      'NOT_CONFIGURED',
      !deps.itemcodeClient.isEnabled()
        ? '一物一码对接未启用（ITEMCODE_ENABLED 未开启）'
        : `一物一码对接缺少配置：${gaps.join(', ')}`,
    );
  }
  const baseUrl = val('ITEMCODE_API_URL').replace(/\/+$/, '');
  const appId = val('ITEMCODE_APP_ID');
  const secret = val('ITEMCODE_APP_SECRET');
  const fetchImpl = getFetch(deps);

  const probeOne = async (
    def: (typeof ITEMCODE_SCOPE_PROBES)[number],
  ): Promise<ScopeItemOutcome> => {
    const base = {
      scope: def.scope,
      label: def.label,
      method: def.method,
      path: def.path,
    };
    const rawBody = def.method === 'POST' ? '{}' : '';
    const headers: Record<string, string> = {
      ...buildSignedHeaders(secret, appId, rawBody),
      ...(def.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    };
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${def.path}`, {
        method: def.method,
        headers,
        body: def.method === 'POST' ? rawBody : undefined,
        signal: AbortSignal.timeout(PROBE_FETCH_TIMEOUT_MS),
      });
    } catch (e) {
      return { ...base, outcome: 'error', status: null, code: 'NETWORK', message: errMsg(e) };
    }
    if (res.status === 200) {
      return { ...base, outcome: 'granted', status: 200 };
    }
    if (res.status === 401) {
      const err = await parseErrorBody(res);
      return {
        ...base,
        outcome: 'error',
        status: 401,
        code: err.code ?? 'SIGN_INVALID',
        message: err.message,
      };
    }
    if (res.status === 403) {
      const err = await parseErrorBody(res);
      if (err.code === 'BRAND_MISMATCH') {
        return {
          ...base,
          outcome: 'error',
          status: 403,
          code: 'BRAND_MISMATCH',
          message: err.message,
        };
      }
      return {
        ...base,
        outcome: 'denied',
        status: 403,
        code: err.code ?? 'SCOPE_DENIED',
        message: err.message,
      };
    }
    if (res.status === 422 || (res.status === 400 && def.method !== 'GET')) {
      const err = await parseErrorBody(res);
      // 参数校验失败 = scope 已通过（无副作用探活核心判定）
      if (!err.code || err.code === 'INVALID_PARAM') {
        return {
          ...base,
          outcome: 'granted',
          status: res.status,
          code: 'INVALID_PARAM',
          message: 'scope 已授权（参数校验拦截，无写入）',
        };
      }
      return {
        ...base,
        outcome: 'granted',
        status: res.status,
        code: err.code,
        message: err.message,
      };
    }
    if (res.status === 404) {
      const err = await parseErrorBody(res);
      return {
        ...base,
        outcome: 'error',
        status: 404,
        code: err.code ?? 'NOT_FOUND',
        message: err.message,
      };
    }
    const err = await parseErrorBody(res);
    if (res.status >= 500) {
      return {
        ...base,
        outcome: 'error',
        status: res.status,
        code: err.code ?? 'INTERNAL_ERROR',
        message: err.message,
      };
    }
    return {
      ...base,
      outcome: 'error',
      status: res.status,
      code: err.code ?? `HTTP_${res.status}`,
      message: err.message,
    };
  };

  const items: ScopeItemOutcome[] = new Array(ITEMCODE_SCOPE_PROBES.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < ITEMCODE_SCOPE_PROBES.length) {
      const idx = cursor++;
      items[idx] = await probeOne(ITEMCODE_SCOPE_PROBES[idx]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(SCOPE_PROBE_CONCURRENCY, ITEMCODE_SCOPE_PROBES.length) }, () =>
      worker(),
    ),
  );

  const granted = items.filter((i) => i.outcome === 'granted');
  const denied = items.filter((i) => i.outcome === 'denied');
  const errors = items.filter((i) => i.outcome === 'error');
  const detail = {
    total: items.length,
    grantedCount: granted.length,
    deniedScopes: denied.map((d) => d.scope),
    items,
  };

  if (denied.length === 0 && errors.length === 0) {
    return okResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      `${items.length} 项开放通道 scope 全部已授权`,
      detail,
    );
  }

  // 鉴权 / 网络类错误优先于 scope 缺失（否则会误报缺 scope）
  const fatalCodePriority = (code: string | undefined): boolean =>
    !!code &&
    (code.startsWith('SIGN_') ||
      code === 'UNKNOWN_APP_ID' ||
      code === 'NONCE_REUSED' ||
      code === 'BRAND_MISMATCH' ||
      code === 'NETWORK' ||
      code === 'NOT_CONFIGURED' ||
      code === 'INTERNAL_ERROR' ||
      code.startsWith('HTTP_5'));

  const fatal = errors.find((e) => fatalCodePriority(e.code));
  if (fatal) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      fatal.code ?? 'UNKNOWN',
      fatal.message ?? '探测失败',
      detail,
    );
  }
  if (denied.length > 0) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      'SCOPE_DENIED',
      `缺少 ${denied.length} 项 scope：${denied.map((d) => d.scope).join('、')}`,
      detail,
    );
  }
  const firstError = errors[0];
  return failResult(
    probeKey,
    started,
    nowMs,
    settingsVersion,
    firstError.code ?? 'UNKNOWN',
    firstError.message ?? '探测异常',
    detail,
  );
}

async function probeItemcodeDict(
  input: ProbeExecutionInput,
  started: number,
): Promise<SetupProbeResult> {
  const { deps, nowMs, settingsVersion } = input;
  const probeKey = 'itemcode.dict';
  const gaps = deps.itemcodeClient.configGaps();
  if (!deps.itemcodeClient.isEnabled() || gaps.length > 0) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      'NOT_CONFIGURED',
      !deps.itemcodeClient.isEnabled()
        ? '一物一码对接未启用（ITEMCODE_ENABLED 未开启）'
        : `一物一码对接缺少配置：${gaps.join(', ')}`,
    );
  }
  try {
    const page = await deps.itemcodeClient.dictPage('dealers', { pageSize: 1 });
    const count = page.items?.length ?? 0;
    const detail = {
      sampleCount: count,
      hasMore: page.hasMore,
      sampleName: page.items?.[0]?.name ?? null,
    };
    if (count === 0) {
      return failResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        'DICT_EMPTY',
        '中台 dealers 字典为空（pageSize=1 返回 0 行）：请确认中台已维护经销商数据，或凭据品牌范围是否正确',
        detail,
      );
    }
    return okResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      `dealers 字典非空（抽样 1 条${page.items[0]?.name ? `：${page.items[0].name}` : ''}）`,
      detail,
    );
  } catch (e: any) {
    const code = typeof e?.code === 'string' && e.code ? e.code : 'UNKNOWN';
    return failResult(probeKey, started, nowMs, settingsVersion, code, errMsg(e));
  }
}

async function resolveProbeLlmTarget(
  input: ProbeExecutionInput,
): Promise<{ target: SetupLlmTarget | null; reason: string | null }> {
  const { deps, val } = input;
  const defaultId = val('LLM_DEFAULT_CONFIG_ID');
  let cfg: any = null;
  if (defaultId) {
    try {
      cfg = await deps.prisma.llmConfig.findUnique({
        where: { id: defaultId },
        select: { id: true, name: true, apiUrl: true, apiKey: true, model: true, enabled: true },
      });
    } catch {
      cfg = null;
    }
  }
  const target = resolveLlmTargetFromParts({
    defaultConfigId: defaultId,
    llmDefaultConfig: cfg,
    legacyApiUrl: val('LLM_API_URL'),
    legacyApiKey: val('LLM_API_KEY'),
    legacyModel: val('LLM_MODEL'),
  });
  if (target) return { target, reason: null };
  const reason = defaultId
    ? 'LLM 默认接入指向的 LlmConfig 不存在、已停用或配置不全'
    : 'LLM 未配置：请在「系统设置 → AI 与模型接入」添加启用的 LlmConfig 并选择默认接入';
  return { target: null, reason };
}

async function probeAiModels(
  input: ProbeExecutionInput,
  started: number,
): Promise<SetupProbeResult> {
  const { deps, nowMs, settingsVersion } = input;
  const probeKey = 'ai.models';
  const { target, reason } = await resolveProbeLlmTarget(input);
  if (!target) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      'LLM_NOT_READY',
      reason ?? 'LLM 未就绪',
    );
  }
  const fetchImpl = getFetch(deps);
  try {
    const res = await fetchImpl(`${target.apiUrl.replace(/\/+$/, '')}/models`, {
      headers: { Authorization: `Bearer ${target.apiKey}` },
      signal: AbortSignal.timeout(PROBE_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return failResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        'LLM_MODELS_FAILED',
        `拉取模型列表失败：HTTP ${res.status} ${text.slice(0, 120)}`,
        { configName: target.name, host: target.apiUrl },
      );
    }
    const data: any = await res.json();
    const models: string[] = (Array.isArray(data?.data) ? data.data : [])
      .map((m: any) => m?.id)
      .filter((id: unknown): id is string => typeof id === 'string');
    const detail = {
      configName: target.name,
      host: target.apiUrl,
      count: models.length,
      models: models.slice(0, 20),
      configuredModel: target.model,
    };
    if (models.length === 0) {
      return failResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        'LLM_MODELS_FAILED',
        '上游 /models 返回空列表：请确认 apiUrl 是否 OpenAI 兼容（应返回 { data: [{ id }] }）',
        detail,
      );
    }
    const hasConfigured = models.includes(target.model);
    return okResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      `模型列表可用：${models.length} 个模型${hasConfigured ? '（默认模型在列表中）' : `（注意：默认模型 ${target.model} 不在列表中）`}`,
      detail,
    );
  } catch (e) {
    return failResult(probeKey, started, nowMs, settingsVersion, 'LLM_MODELS_FAILED', errMsg(e));
  }
}

async function probeAiChat(input: ProbeExecutionInput, started: number): Promise<SetupProbeResult> {
  const { deps, nowMs, settingsVersion } = input;
  const probeKey = 'ai.chat';
  const { target, reason } = await resolveProbeLlmTarget(input);
  if (!target) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      'LLM_NOT_READY',
      reason ?? 'LLM 未就绪',
    );
  }
  const fetchImpl = getFetch(deps);
  try {
    const res = await fetchImpl(`${target.apiUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${target.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: target.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 16,
        stream: false,
      }),
      signal: AbortSignal.timeout(LLM_CHAT_TIMEOUT_MS),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return failResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        'LLM_CHAT_FAILED',
        `最小对话失败：HTTP ${res.status} ${text.slice(0, 160)}`,
        { configName: target.name, model: target.model },
      );
    }
    const data: any = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim() === '') {
      return failResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        'LLM_CHAT_FAILED',
        '上游返回空回复或响应不符合 OpenAI 兼容格式（缺少 choices[0].message.content）',
        { configName: target.name, model: target.model },
      );
    }
    const reply = content.trim();
    return okResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      `最小对话成功（模型 ${data?.model ?? target.model}，回复「${reply.slice(0, 30)}」）`,
      {
        configName: target.name,
        model: data?.model ?? target.model,
        reply: reply.slice(0, 100),
      },
    );
  } catch (e) {
    return failResult(probeKey, started, nowMs, settingsVersion, 'LLM_CHAT_FAILED', errMsg(e));
  }
}

async function probeLivecodePreflight(
  input: ProbeExecutionInput,
  started: number,
): Promise<SetupProbeResult> {
  const { deps, nowMs, settingsVersion } = input;
  const probeKey = 'org.livecode_preflight';
  try {
    const pf = await deps.preflight();
    const noMapping = pf.missingEmployees.filter((m) => m.reason === 'NO_MAPPING');
    const mappedNoEmp = pf.missingEmployees.filter((m) => m.reason === 'MAPPED_NO_EMPLOYEE');
    const detail = {
      credentialReady: pf.credentialReady,
      toCreateCount: pf.toCreate.length,
      boundCount: pf.skippedBound.length,
      missingTotal: pf.missingEmployees.length,
      missingNoMapping: noMapping.length,
      missingMappedNoEmployee: mappedNoEmp.length,
      missingEmployees: pf.missingEmployees.slice(0, 20).map((m) => ({
        storeName: m.storeName,
        reason: m.reason,
        deptNames: m.deptNames,
      })),
    };
    if (!pf.credentialReady) {
      return failResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        'LIVE_CODE_CREDENTIAL_NOT_READY',
        '企微凭据未就绪：请先完成「小程序与企微」阶段',
        detail,
      );
    }
    if (pf.missingEmployees.length > 0 || pf.toCreate.length > 0) {
      return failResult(
        probeKey,
        started,
        nowMs,
        settingsVersion,
        'LIVE_CODE_PREFLIGHT_BLOCKED',
        `预检未通过：待生成 ${pf.toCreate.length} 家 / 缺员工 ${pf.missingEmployees.length} 家（未映射部门 ${noMapping.length}，映射无员工 ${mappedNoEmp.length}）/ 已绑定 ${pf.skippedBound.length} 家`,
        detail,
      );
    }
    return okResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      `预检通过：已绑定 ${pf.skippedBound.length} 家门店活码，无待生成、无缺员工`,
      detail,
    );
  } catch (e) {
    return failResult(
      probeKey,
      started,
      nowMs,
      settingsVersion,
      'LIVE_CODE_PREFLIGHT_BLOCKED',
      `预检失败：${errMsg(e)}`,
    );
  }
}

async function executeProbe(
  probeKey: string,
  input: ProbeExecutionInput,
  started: number,
): Promise<SetupProbeResult> {
  try {
    switch (probeKey) {
      case 'miniapp.token':
        return await probeMiniappToken(input, started);
      case 'wecom.org':
        return await probeWecomOrg(input, started);
      case 'itemcode.probe':
        return await probeItemcodeConnectivity(input, started);
      case 'itemcode.scopes':
        return await probeItemcodeScopes(input, started);
      case 'itemcode.dict':
        return await probeItemcodeDict(input, started);
      case 'ai.models':
        return await probeAiModels(input, started);
      case 'ai.chat':
        return await probeAiChat(input, started);
      case 'org.livecode_preflight':
        return await probeLivecodePreflight(input, started);
      default:
        return failResult(
          probeKey,
          started,
          input.nowMs,
          input.settingsVersion,
          'UNKNOWN_PROBE',
          `未知探针: ${probeKey}`,
        );
    }
  } catch (e) {
    return failResult(probeKey, started, input.nowMs, input.settingsVersion, 'UNKNOWN', errMsg(e));
  }
}

// ============================================
// 对外：执行一组探针（显式点击才调用；带缓存）
// ============================================

export interface RunSetupProbesParams {
  stepDef: Pick<SetupStepDef, 'key' | 'probes'>;
  /** 指定只跑某个探针；省略 = 跑步骤定义的探针全集 */
  probeKeys?: string[];
  deps: SetupProbeDeps;
}

export async function runSetupProbes(params: RunSetupProbesParams): Promise<SetupProbeResult[]> {
  const { stepDef, deps } = params;
  const nowFn = deps.now ?? Date.now;
  const settingsVersion = (deps.settings as any).getVersion?.() ?? 0;
  const definedKeys = stepDef.probes ?? [];
  const keys = (params.probeKeys ?? definedKeys).filter((k) => definedKeys.includes(k));
  const val = (key: string) => (deps.settings.get(key) ?? '').trim();

  const results = await Promise.all(
    keys.map(async (probeKey) => {
      const nowMs = nowFn();
      const cached = probeCache.get(probeKey);
      if (cached && cached.settingsVersion === settingsVersion && cached.expiresAt > nowMs) {
        return { ...cached.result, cached: true };
      }
      const result = await executeProbe(probeKey, { deps, val, settingsVersion, nowMs }, nowMs);
      const freshNow = nowFn();
      // 执行耗时后重算 checkedAt/duration 更贴近真实：保持执行时记录，缓存 TTL 从完成时刻算
      probeCache.set(probeKey, {
        result,
        expiresAt: freshNow + (result.ok ? PROBE_OK_TTL_MS : PROBE_FAIL_TTL_MS),
        settingsVersion,
      });
      return result;
    }),
  );
  return results;
}
