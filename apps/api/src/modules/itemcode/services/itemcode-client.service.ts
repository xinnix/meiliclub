import { Injectable, Logger } from '@nestjs/common';
import { type ZodType } from 'zod';
import {
  AUTH_ERROR_CODES,
  BRAND_MISMATCH_CODE,
  CLAIM_CONFLICT_CODES,
  CODE_ENDPOINTS,
  DICT_ENDPOINTS,
  type ClaimRequest,
  type ClaimResult,
  type ClaimStatus,
  type DealersPage,
  type DictQuery,
  type ExpertsPage,
  type InspectRequest,
  type InspectResult,
  type ProductsPage,
  type VerifyRequest,
  type VerifyResult,
  ClaimRequestSchema,
  ClaimResultSchema,
  ClaimStatusSchema,
  DealersPageSchema,
  ExpertsPageSchema,
  InspectRequestSchema,
  InspectResultSchema,
  ProductsPageSchema,
  VerifyRequestSchema,
  VerifyResultSchema,
  ErrorBodySchema,
  STAFF_TICKET_TTL_SECONDS,
  PERSON_MAP_ENDPOINT,
  PersonMapPageSchema,
  PersonMapQuerySchema,
  type PersonMapPage,
  type PersonMapQuery,
  type DictType,
} from '@meiliclub/shared';
import { SettingsService } from '../../settings/settings.service';
import { buildSignedHeaders } from './itemcode-signing';

/** 出站超时（毫秒） */
const ITEMCODE_TIMEOUT_MS = 10_000;
/** 传输层错误重试上限（仅幂等 GET；POST 一律不自动重试，靠 claimRequestId 幂等） */
const IDEMPOTENT_RETRY_LIMIT = 1;
/** 字典遍历页数保险丝（500/页 × 200 页 = 10 万行封顶） */
export const MAX_DICT_PAGES = 200;

// ============================================
// 类型化错误：调用方按类捕获，不解析字符串
// ============================================

export class ItemcodeError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'ItemcodeError';
  }
}

/** 未启用或凭据未配置（调用前置检查失败） */
export class ItemcodeConfigError extends ItemcodeError {
  constructor(message: string) {
    super(message);
    this.name = 'ItemcodeConfigError';
  }
}

/** 401：签名/时间戳/nonce/凭据问题（SIGN_INVALID / SIGN_EXPIRED / NONCE_REUSED / UNKNOWN_APP_ID） */
export class ItemcodeAuthError extends ItemcodeError {
  constructor(code: string, message: string) {
    super(message, code, 401);
    this.name = 'ItemcodeAuthError';
  }
}

/** 403 BRAND_MISMATCH：码的品牌与凭据品牌不符 */
export class ItemcodeBrandMismatchError extends ItemcodeError {
  constructor(message: string) {
    super(message, BRAND_MISMATCH_CODE, 403);
    this.name = 'ItemcodeBrandMismatchError';
  }
}

/** 409：核销业务冲突（CLAIMED_BY_OTHER / ALREADY_SOLD / EXPIRED / QUALITY_ISSUE） */
export class ItemcodeConflictError extends ItemcodeError {
  constructor(code: string, message: string) {
    super(message, code, 409);
    this.name = 'ItemcodeConflictError';
  }
}

/** 传输层失败（网络/超时/DNS），重试耗尽后抛出 */
export class ItemcodeNetworkError extends ItemcodeError {
  constructor(message: string) {
    super(message);
    this.name = 'ItemcodeNetworkError';
  }
}

/** 其余非 200（422/429/5xx…）与响应不符合契约 */
export class ItemcodeApiError extends ItemcodeError {
  constructor(
    message: string,
    code: string | null,
    status: number | null,
    readonly detail?: unknown,
  ) {
    super(message, code, status);
    this.name = 'ItemcodeApiError';
  }
}

// ============================================
// 凭据连通性自检探针（admin 一键诊断员工票生产链路，2026-12-11）
// ============================================

/** 探针出参（ok=false 时 error 必有值；appIds 只打码，secret 永不回传） */
export interface ItemcodeProbeResult {
  ok: boolean;
  /** 打码 appId（保留前缀与末 4 位，如 mall_****a1b2） */
  appId: string;
  latencyMs: number;
  /** 本地时钟 − 中台 Date 头时钟（整秒，正=本地快）；拿不到 Date 头为 null */
  clockSkewSeconds: number | null;
  /** 时钟偏移 > 60 秒的告警文案（120 秒票会在跨机验证时过期） */
  warning: string | null;
  /** 结构化错误（NOT_CONFIGURED / mono 401 码 / NETWORK / HTTP_xxx / UNKNOWN） */
  error: { code: string; message: string } | null;
}

/** appId 打码：保留首个下划线前缀（如 mall_）与末 4 位，其余掩盖 */
function maskAppId(appId: string): string {
  const i = appId.indexOf('_');
  const prefix = i > 0 && i <= 7 ? appId.slice(0, i + 1) : '';
  return `${prefix}****${appId.slice(-4)}`;
}

/** 从响应 Date 头估时钟偏移：本地 − 中台（整秒，正=本地快）；无 Date 头/不可解析为 null（含请求往返时延的次秒级近似） */
function clockSkewFromResponse(res: Response): number | null {
  const dateHeader = res.headers?.get?.('date');
  if (!dateHeader) return null;
  const monoMs = Date.parse(dateHeader);
  if (Number.isNaN(monoMs)) return null;
  return Math.round((Date.now() - monoMs) / 1000);
}

function clockSkewWarning(skew: number | null): string | null {
  if (skew === null || Math.abs(skew) <= 60) return null;
  return `本机与中台时钟偏移约 ${Math.abs(skew)} 秒（本机${skew > 0 ? '快' : '慢'}）；超过 60 秒时 ${STAFF_TICKET_TTL_SECONDS} 秒员工票会在跨机验证时过期，请对两端校时（NTP）`;
}

interface ClientConfig {
  baseUrl: string;
  appId: string;
  secret: string;
}

interface RequestOptions<T, Q> {
  method: 'GET' | 'POST';
  path: string;
  schema: ZodType<T>;
  /** GET 查询参数（平面对象，undefined 值跳过） */
  query?: Q;
  body?: unknown;
  /** true = 传输层错误可重试一次；false = POST 非幂等，绝不自动重试 */
  idempotent: boolean;
}

@Injectable()
export class ItemcodeClientService {
  private readonly logger = new Logger(ItemcodeClientService.name);

  constructor(private readonly settings: SettingsService) {}

  /** 总开关（平台参数，默认关）。关时定时任务跳过、出站调用拒绝 */
  isEnabled(): boolean {
    return this.settings.get('ITEMCODE_ENABLED') === 'true';
  }

  /** 配置就绪检查：返回缺失项清单，空数组 = 可调用 */
  configGaps(): string[] {
    const need = ['ITEMCODE_API_URL', 'ITEMCODE_APP_ID', 'ITEMCODE_APP_SECRET'] as const;
    return need.filter((k) => !this.settings.get(k));
  }

  private config(): ClientConfig {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    return {
      baseUrl: (this.settings.get('ITEMCODE_API_URL') as string).replace(/\/+$/, ''),
      appId: this.settings.get('ITEMCODE_APP_ID') as string,
      secret: this.settings.get('ITEMCODE_APP_SECRET') as string,
    };
  }

  /**
   * 签名请求核心。rawBody 只序列化一次，同一字符串既参与签名又作为 fetch body。
   * 幂等 GET 传输失败重试一次（每次尝试都用新的 timestamp/nonce/requestId）。
   */
  private async request<T, Q extends Record<string, string | number | undefined>>(
    opts: RequestOptions<T, Q>,
  ): Promise<T> {
    const { baseUrl, appId, secret } = this.config();

    const url = new URL(baseUrl + opts.path);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      }
    }

    // 序列化一次 —— 这个字符串同时用于签名与发送
    const rawBody = opts.body === undefined ? '' : JSON.stringify(opts.body);

    let lastNetworkError: unknown = null;
    const maxAttempts = 1 + (opts.idempotent ? IDEMPOTENT_RETRY_LIMIT : 0);
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const headers: Record<string, string> = {
        ...buildSignedHeaders(secret, appId, rawBody),
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      };
      let res: Response;
      try {
        res = await fetch(url, {
          method: opts.method,
          headers,
          body: opts.body === undefined ? undefined : rawBody,
          signal: AbortSignal.timeout(ITEMCODE_TIMEOUT_MS),
        });
      } catch (e) {
        // 只捕获传输层失败（网络/超时/DNS）；业务与契约错误从 parseResponse 直接抛出
        lastNetworkError = e;
        this.logger.warn(
          `一物一码请求传输失败（第 ${attempt}/${maxAttempts} 次）${url.pathname}: ${e instanceof Error ? e.message : e}`,
        );
        continue;
      }
      return await this.parseResponse(res, opts.schema);
    }
    throw new ItemcodeNetworkError(
      `一物一码请求失败（传输层，已重试）：${url.pathname} — ${lastNetworkError instanceof Error ? lastNetworkError.message : String(lastNetworkError)}`,
    );
  }

  private async parseResponse<T>(res: Response, schema: ZodType<T>): Promise<T> {
    if (res.status === 200) {
      const json = await res.json();
      const parsed = schema.safeParse(json);
      if (!parsed.success) {
        // 响应不符合契约属于严重漂移，包装成 ApiError 带详情抛出（不静默吞、不重试）
        throw new ItemcodeApiError(
          '一物一码响应不符合契约',
          'RESPONSE_INVALID',
          200,
          parsed.error.issues.slice(0, 5),
        );
      }
      return parsed.data;
    }
    await this.raiseForStatus(res);
  }

  private async raiseForStatus(res: Response): Promise<never> {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const parsed = ErrorBodySchema.safeParse(body);
    const code = parsed.success ? parsed.data.error.code : null;
    const message = parsed.success
      ? parsed.data.error.message
      : `一物一码接口返回 HTTP ${res.status}`;

    if (res.status === 401 && code && (AUTH_ERROR_CODES as readonly string[]).includes(code)) {
      throw new ItemcodeAuthError(code, message);
    }
    if (res.status === 403 && code === BRAND_MISMATCH_CODE) {
      throw new ItemcodeBrandMismatchError(message);
    }
    if (res.status === 409 && code && (CLAIM_CONFLICT_CODES as readonly string[]).includes(code)) {
      throw new ItemcodeConflictError(code, message);
    }
    throw new ItemcodeApiError(message, code, res.status, body);
  }

  // ============================================
  // 字典接口（GET，幂等）
  // ============================================

  private static readonly PAGE_SCHEMAS = {
    dealers: DealersPageSchema,
    experts: ExpertsPageSchema,
    products: ProductsPageSchema,
  } as const;

  /** 拉取一页字典 */
  async dictPage<T extends DictType>(
    dictType: T,
    query: DictQuery = {},
  ): Promise<{ dealers: DealersPage; experts: ExpertsPage; products: ProductsPage }[T]> {
    const schema = ItemcodeClientService.PAGE_SCHEMAS[dictType];
    return this.request<DealersPage | ExpertsPage | ProductsPage, DictQuery>({
      method: 'GET',
      path: DICT_ENDPOINTS[dictType],
      schema: schema as ZodType<DealersPage | ExpertsPage | ProductsPage>,
      query,
      idempotent: true,
    }) as Promise<{ dealers: DealersPage; experts: ExpertsPage; products: ProductsPage }[T]>;
  }

  /**
   * 遍历字典分页：从游标（省略 = 全量）开始按契约游标协议翻页，yields 每一页。
   * hasMore=false 或到达 maxPages 保险丝后结束。
   */
  async *iterateDictPages(
    dictType: DictType,
    cursor: { updatedSince?: string; cursorId?: number } = {},
    pageSize = 500,
  ): AsyncGenerator<{
    items: Array<{ externalId: number; updateTime: string }>;
    hasMore: boolean;
  }> {
    let query: DictQuery = { ...cursor, pageSize };
    for (let page = 0; page < MAX_DICT_PAGES; page++) {
      const result = await this.dictPage(dictType, query);
      yield result;
      if (!result.hasMore || result.items.length === 0) return;
      const last = result.items[result.items.length - 1];
      query = { updatedSince: last.updateTime, cursorId: last.externalId, pageSize };
    }
    this.logger.warn(
      `一物一码字典 ${dictType} 达到分页保险丝上限（${MAX_DICT_PAGES} 页），本轮截断`,
    );
  }

  // ============================================
  // 人员主档增量对账（组织人员主数据收口 P0；GET + query，只读幂等）
  // ============================================

  /** 拉取一页 person_map 增量（GET，query: since/cursor/limit；接口未上线时由调用方按 404 安全跳过） */
  async personMapPage(query: PersonMapQuery = {}): Promise<PersonMapPage> {
    return this.request({
      method: 'GET',
      path: PERSON_MAP_ENDPOINT,
      schema: PersonMapPageSchema,
      query: PersonMapQuerySchema.parse(query),
      idempotent: true,
    });
  }

  // ============================================
  // 码接口
  // ============================================

  /** 查码品牌（只解密，不写验真流水；A-P1 品牌路由用） */
  async codeInspect(body: InspectRequest): Promise<InspectResult> {
    return this.request({
      method: 'POST',
      path: CODE_ENDPOINTS.inspect,
      schema: InspectResultSchema,
      body: InspectRequestSchema.parse(body),
      idempotent: true,
    });
  }

  /** 验真（中台写验真流水并触发窜货预警；A-P1 验真页用） */
  async codeVerify(body: VerifyRequest): Promise<VerifyResult> {
    return this.request({
      method: 'POST',
      path: CODE_ENDPOINTS.verify,
      schema: VerifyResultSchema,
      body: VerifyRequestSchema.parse(body),
      idempotent: true,
    });
  }

  /**
   * 核销（先核销后发分，铁律 3）。
   * 不做传输层自动重试：非幂等 POST，重试必须复用同一 claimRequestId 显式发起。
   */
  async codeClaim(body: ClaimRequest): Promise<ClaimResult> {
    return this.request({
      method: 'POST',
      path: CODE_ENDPOINTS.claim,
      schema: ClaimResultSchema,
      body: ClaimRequestSchema.parse(body),
      idempotent: false,
    });
  }

  /** 查核销（补发与对账用；claimRequestId 与 claimId 至少一个） */
  async claimGet(query: { claimRequestId?: string; claimId?: string }): Promise<ClaimStatus> {
    if (!query.claimRequestId && !query.claimId) {
      throw new ItemcodeError('claimGet 需要 claimRequestId 或 claimId');
    }
    return this.request({
      method: 'GET',
      path: CODE_ENDPOINTS.claimGet,
      schema: ClaimStatusSchema,
      query,
      idempotent: true,
    });
  }

  // ============================================
  // 凭据连通性自检探针
  // ============================================

  /**
   * 对 mono 发一次最小幂等签名 GET（dict.dealers pageSize=1，只读不写库），
   * 一键验证 ITEMCODE_ENABLED/设置齐全/URL 可达/appId+secret 与 mono 凭据一致/scope 授予。
   * 任何失败都归一为结构化 error，不抛异常。时钟偏移 >60 秒附 warning
   * （员工票 120 秒，跨机验证会过期——2026-12-11 生产加固的诊断入口）。
   */
  async probe(): Promise<ItemcodeProbeResult> {
    const started = Date.now();
    let appId = '';
    let clockSkewSeconds: number | null = null;
    const finish = (error: { code: string; message: string } | null): ItemcodeProbeResult => ({
      ok: error === null,
      appId: appId ? maskAppId(appId) : '',
      latencyMs: Date.now() - started,
      clockSkewSeconds,
      warning: error === null ? clockSkewWarning(clockSkewSeconds) : null,
      error,
    });
    try {
      const { baseUrl, appId: cfgAppId, secret } = this.config();
      appId = cfgAppId;
      let res: Response;
      try {
        res = await fetch(`${baseUrl}${DICT_ENDPOINTS.dealers}?pageSize=1`, {
          method: 'GET',
          headers: buildSignedHeaders(secret, cfgAppId, ''),
          signal: AbortSignal.timeout(ITEMCODE_TIMEOUT_MS),
        });
      } catch (e) {
        // 传输层失败（网络/超时/DNS）归一为 NetworkError，与 request() 分类一致
        throw new ItemcodeNetworkError(
          `探针请求失败：${e instanceof Error ? e.message : String(e)}`,
        );
      }
      clockSkewSeconds = clockSkewFromResponse(res);
      if (res.status !== 200) {
        await this.raiseForStatus(res); // 归一为 typed 错误，统一落入下方映射
      }
      await res.json().catch(() => null); // 排干 body；契约健康由 syncStatus 页呈现，探针只测连通
      return finish(null);
    } catch (e) {
      return finish(this.probeErrorOf(e));
    }
  }

  /** 探针错误归一：typed 错误 → {code, message}，其余 UNKNOWN */
  private probeErrorOf(e: unknown): { code: string; message: string } {
    if (e instanceof ItemcodeConfigError) return { code: 'NOT_CONFIGURED', message: e.message };
    if (e instanceof ItemcodeAuthError) return { code: e.code ?? 'AUTH', message: e.message };
    if (e instanceof ItemcodeNetworkError) return { code: 'NETWORK', message: e.message };
    if (e instanceof ItemcodeApiError) {
      return { code: e.code ?? `HTTP_${e.status ?? 'UNKNOWN'}`, message: e.message };
    }
    return { code: 'UNKNOWN', message: e instanceof Error ? e.message : String(e) };
  }
}
