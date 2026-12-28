import { Injectable, Logger } from '@nestjs/common';
import type { ZodType } from 'zod';
import {
  QUERY_ENDPOINTS,
  type QueryType,
  StaffQuerySchema,
  type StaffQuery,
  CustomerActivityQuerySchema,
  type CustomerActivityQuery,
  type StoreMetricsQuery,
  StoreMetricsResponseSchema,
  type StoreMetricsResponse,
  GuideOverviewQuerySchema,
  GuideOverviewResponseSchema,
  type GuideOverviewResponse,
  GuideStoresQuerySchema,
  GuideStoresResponseSchema,
  type GuideStoresResponse,
  OPEN_WRITE_ENDPOINTS,
  GuideSetStoresRequestSchema,
  GuideSetStoresResponseSchema,
  type GuideSetStoresResponse,
  GuideSetGuidesRequestSchema,
  GuideSetGuidesResponseSchema,
  type GuideSetGuidesResponse,
  STAFF_BIND_WECOM_IDENTITY_ENDPOINT,
  StaffBindWecomIdentityRequestSchema,
  StaffBindWecomIdentityResponseSchema,
  type StaffBindWecomIdentityRequest,
  type StaffBindWecomIdentityResponse,
  NOTIFY_STAFF_WECOM_ENDPOINT,
  NotifyStaffWecomRequestSchema,
  NotifyStaffWecomResponseSchema,
  type NotifyStaffWecomRequest,
  type NotifyStaffWecomResponse,
} from '@meiliclub/shared';
import { SettingsService } from '../../settings/settings.service';
import { buildSignedHeaders } from '../../itemcode/services/itemcode-signing';
import {
  ItemcodeApiError,
  ItemcodeAuthError,
  ItemcodeConfigError,
  ItemcodeNetworkError,
} from '../../itemcode/services/itemcode-client.service';

/** 出站超时（与 itemcode-client 同档） */
const MONO_TIMEOUT_MS = 10_000;
/** 幂等 GET 传输失败重试一次（与 itemcode-client 同语义） */
const RETRY_LIMIT = 1;

/** mono 员工范围查询响应（mono MallOpenQueryService.paged 的形状） */
export interface MonoQueryPage {
  page: number;
  size: number;
  total: number;
  rows: Record<string, unknown>[];
}

/**
 * mono overview 聚合响应（GET /open/mall/query/overview，单对象）。
 * 数值字段缺失/非法一律 null——P1 metrics 按 null 跳过该格，不造 0；
 * myPerformanceMonth/mySalePoints 为 mono 侧 P1 扩展（仅 SELF_GUID/SELF_EXPERT 非 null），
 * 老 mono 未上线时自然为 null。
 */
export interface MonoOverview {
  stockTotal: number | null;
  warningCount: number | null;
  transfersInFlight: number | null;
  soldTotal: number | null;
  soldToday: number | null;
  myPerformanceMonth: number | null;
  mySalePoints: number | null;
}

/**
 * 一物一码员工范围只读查询客户端（staff 工具专用，GET-only）。
 *
 * 复用 itemcode 模块的出站签名（buildSignedHeaders）与配置（平台参数 itemcode 组，
 * 签票/字典/查询同一套凭据）；查询走 /open/mall/query/* 契约端点，
 * staffUserId 由调用方（工具层）从会话注入——**绝不由模型侧传参**。
 * 错误分级沿用 Itemcode* 类（本文件不另造类，调用方按类捕获转可读文案）。
 */
@Injectable()
export class StaffMonoClientService {
  private readonly logger = new Logger(StaffMonoClientService.name);

  constructor(private readonly settings: SettingsService) {}

  /** 开关判断：SystemSetting 存字符串，仅 'true' 视为启用（'false' 不可按 truthy 处理） */
  private isEnabled(): boolean {
    return this.settings.get('ITEMCODE_ENABLED') === 'true';
  }

  /** 配置就绪检查：返回缺失项清单，空数组 = 可调用 */
  configGaps(): string[] {
    const need = ['ITEMCODE_API_URL', 'ITEMCODE_APP_ID', 'ITEMCODE_APP_SECRET'] as const;
    return need.filter((k) => !this.settings.get(k));
  }

  /**
   * 员工范围查询。extra 里的范围类参数（dealerId 等）一律不透传——
   * mono 侧按操作人服务端解析范围（StaffQuerySchema 虽有 dealerId，工具层永不填）。
   */
  async query(
    type: QueryType,
    staffUserId: number,
    extra?: { keyword?: string; page?: number; size?: number },
  ): Promise<MonoQueryPage> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const query: StaffQuery = StaffQuerySchema.parse({
      staffUserId,
      keyword: extra?.keyword,
      page: extra?.page,
      size: extra?.size,
    });
    return this.fetchPage(QUERY_ENDPOINTS[type], query);
  }

  /**
   * M3-C 顾客活动查询（GET /open/mall/query/customer_activity）：
   * 手机号由调用方服务端解析注入（本方法的调用点都在服务层，模型侧只见 customerId），
   * 签名通道传输；mono 侧按操作人解析范围，越界报 SCOPE_DENIED。
   */
  async queryCustomerActivity(
    staffUserId: number,
    phone: string,
    extra?: { page?: number; size?: number },
  ): Promise<MonoQueryPage> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const query: CustomerActivityQuery = CustomerActivityQuerySchema.parse({
      staffUserId,
      phone,
      page: extra?.page,
      size: extra?.size,
    });
    return this.fetchPage(QUERY_ENDPOINTS.customer_activity, query);
  }

  /**
   * P1 今天页速览：工作台概览聚合（GET /open/mall/query/overview，单对象非分页）。
   * 范围仍由操作人服务端解析（staffUserId 仅作操作人标识透传）。
   * 响应缺字段（含 myPerformanceMonth/mySalePoints 扩展未上线）→ null，调用方跳过该格。
   */
  async queryOverview(staffUserId: number): Promise<MonoOverview> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const query: StaffQuery = StaffQuerySchema.parse({ staffUserId, page: 1, size: 1 });
    const { status, json } = await this.fetchWithRetry(QUERY_ENDPOINTS.overview, query);
    if (status === 200) {
      const body = (json ?? {}) as Record<string, unknown>;
      const num = (v: unknown): number | null => {
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };
      return {
        stockTotal: num(body.stockTotal),
        warningCount: num(body.warningCount),
        transfersInFlight: num(body.transfersInFlight),
        soldTotal: num(body.soldTotal),
        soldToday: num(body.soldToday),
        myPerformanceMonth: num(body.myPerformanceMonth),
        mySalePoints: num(body.mySalePoints),
      };
    }
    this.throwForErrorBody(status, json, QUERY_ENDPOINTS.overview);
  }

  /**
   * 经销商美导巡店看板（item 103，GET /open/mall/query/guide_overview）。
   * 单对象非分页；days 缺省 30，dealerId 不传不拼；范围由 mono 按操作人解析
   * （DEALER 越权传 dealerId → 403 SCOPE_DENIED）。200 响应严格按契约 parse，
   * 解析失败抛 ItemcodeApiError('RESPONSE_INVALID')；非 200 走错误分级。
   */
  async queryGuideOverview(
    staffUserId: number,
    opts?: { days?: number; dealerId?: number; includeUnbound?: boolean },
  ): Promise<GuideOverviewResponse> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const query = GuideOverviewQuerySchema.parse({
      staffUserId,
      days: opts?.days,
      dealerId: opts?.dealerId,
      includeUnbound: opts?.includeUnbound,
    });
    const { status, json } = await this.fetchWithRetry(QUERY_ENDPOINTS.guide_overview, {
      staffUserId: query.staffUserId,
      days: query.days,
      dealerId: query.dealerId,
      includeUnbound: query.includeUnbound === true ? 'true' : undefined,
    });
    if (status === 200) {
      const parsed = GuideOverviewResponseSchema.safeParse(json ?? {});
      if (!parsed.success) {
        throw new ItemcodeApiError('一物一码查询响应不符合契约', 'RESPONSE_INVALID', 200, json);
      }
      return parsed.data;
    }
    this.throwForErrorBody(status, json, QUERY_ENDPOINTS.guide_overview);
  }

  /**
   * 美导服务门店只读查询（item 124，GET /open/mall/query/guide_stores）。
   * 管理端只读（无员工 staff 票）：凭据 scope=query:guide_stores 即授权，按 HQ 视角
   * 返回全量美导与有效下辖门店；dealerId / keyword 可选过滤。200 响应严格按契约
   * parse，解析失败抛 ItemcodeApiError('RESPONSE_INVALID')；非 200 走错误分级
   * （403 SCOPE_DENIED → ItemcodeScopeError、401 → ItemcodeAuthError、其余 Api）。
   */
  async queryGuideStores(opts?: {
    dealerId?: number;
    keyword?: string;
  }): Promise<GuideStoresResponse> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const query = GuideStoresQuerySchema.parse({
      dealerId: opts?.dealerId,
      keyword: opts?.keyword,
    });
    const { status, json } = await this.fetchWithRetry(QUERY_ENDPOINTS.guide_stores, {
      dealerId: query.dealerId,
      keyword: query.keyword,
    });
    if (status === 200) {
      const parsed = GuideStoresResponseSchema.safeParse(json ?? {});
      if (!parsed.success) {
        throw new ItemcodeApiError('一物一码查询响应不符合契约', 'RESPONSE_INVALID', 200, json);
      }
      return parsed.data;
    }
    this.throwForErrorBody(status, json, QUERY_ENDPOINTS.guide_stores);
  }

  /**
   * item 113：替换某美导下辖门店（POST /open/mall/guide/set_stores）。
   * 签名 POST（rawBody 序列化一次既签名又发送），非幂等不重试；mono 侧按操作人
   * 解析范围，越权 403 SCOPE_DENIED、无效实体 422 INVALID_PARAM。
   */
  async setGuideStores(
    staffUserId: number,
    guideExtId: number,
    storeExtIds: number[],
  ): Promise<GuideSetStoresResponse> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const body = GuideSetStoresRequestSchema.parse({ staffUserId, guideExtId, storeExtIds });
    return this.postSigned(
      OPEN_WRITE_ENDPOINTS.guide_set_stores,
      body,
      GuideSetStoresResponseSchema,
    );
  }

  /**
   * item 113：替换某门店管辖美导（POST /open/mall/guide/set_guides）。
   * 语义与错误映射同 setGuideStores。
   */
  async setStoreGuides(
    staffUserId: number,
    storeExtId: number,
    guideExtIds: number[],
  ): Promise<GuideSetGuidesResponse> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const body = GuideSetGuidesRequestSchema.parse({ staffUserId, storeExtId, guideExtIds });
    return this.postSigned(
      OPEN_WRITE_ENDPOINTS.guide_set_guides,
      body,
      GuideSetGuidesResponseSchema,
    );
  }

  /**
   * 企微身份绑定写回（POST /open/mall/staff/bind_wecom_identity）：
   * 由 meiliclub 的企微 OAuth2 授权回调调用，把 wecomUserId + 手机号（及本地匹配到
   * 的 expert/guide id）写回 mono 人员主档。业务失败（ok=false + reason）仍为 HTTP 200，
   * 照常按契约解析返回给调用方映射页面文案；非 200 走错误分级（401/403/5xx）。
   */
  async bindWecomIdentity(
    request: StaffBindWecomIdentityRequest,
  ): Promise<StaffBindWecomIdentityResponse> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const body = StaffBindWecomIdentityRequestSchema.parse(request);
    return this.postSigned(
      STAFF_BIND_WECOM_IDENTITY_ENDPOINT,
      body,
      StaffBindWecomIdentityResponseSchema,
    );
  }

  /**
   * 员工企微通知统一推送（POST /open/mall/notify/staff-wecom）：
   * 通知中心在 NOTIFY_WECOM_DELIVERY_MODE=mono 时经中台集团企微应用统一推送；
   * 复用开放通道签名 POST 与错误分级（401 Auth / 403 Scope / 其余 Api / 传输 Network）。
   */
  async sendStaffWecomNotify(input: NotifyStaffWecomRequest): Promise<NotifyStaffWecomResponse> {
    if (!this.isEnabled()) {
      throw new ItemcodeConfigError('一物一码对接未启用（ITEMCODE_ENABLED 未开启）');
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      throw new ItemcodeConfigError(`一物一码对接缺少配置：${gaps.join(', ')}`);
    }
    const body = NotifyStaffWecomRequestSchema.parse(input);
    return this.postSigned(NOTIFY_STAFF_WECOM_ENDPOINT, body, NotifyStaffWecomResponseSchema);
  }

  /** 签名 POST（写接口；rawBody 只序列化一次，契约同 itemcode-client POST） */
  private async postSigned<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
    const baseUrl = (this.settings.get('ITEMCODE_API_URL') as string).replace(/\/+$/, '');
    const appId = this.settings.get('ITEMCODE_APP_ID') as string;
    const secret = this.settings.get('ITEMCODE_APP_SECRET') as string;
    const url = new URL(baseUrl + path);
    const rawBody = JSON.stringify(body);

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          ...buildSignedHeaders(secret, appId, rawBody),
          'Content-Type': 'application/json',
        },
        body: rawBody,
        signal: AbortSignal.timeout(MONO_TIMEOUT_MS),
      });
    } catch (e) {
      throw new ItemcodeNetworkError(
        `一物一码写请求失败（传输层）：${path} — ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (res.status === 200) {
      const parsed = schema.safeParse(json ?? {});
      if (!parsed.success) {
        throw new ItemcodeApiError('一物一码写响应不符合契约', 'RESPONSE_INVALID', 200, json);
      }
      return parsed.data;
    }
    this.throwForErrorBody(res.status, json, path);
  }

  /**
   * 门店健康度 mono 域指标（H1+H2，GET /open/mall/query/store_metrics）。
   * 快照任务专用「失败不 block」语义：未启用/缺配置/传输失败/超时/非 200/响应坏
   * 一律 log warn 后返回 null，由调用方（staff-store-health）把相关门店的 mono 域指标
   * 记 missing 照常出分——绝不 throw 拖垮整批快照。
   * dealerExternalIds 按 GET 单键逗号连接传输（shared StoreMetricsQuerySchema 注释约定）。
   */
  async queryStoreMetrics(query: StoreMetricsQuery): Promise<StoreMetricsResponse | null> {
    if (!this.isEnabled()) {
      this.logger.warn('[staff-mono] store_metrics 拉取跳过：一物一码对接未启用');
      return null;
    }
    const gaps = this.configGaps();
    if (gaps.length > 0) {
      this.logger.warn(`[staff-mono] store_metrics 拉取跳过：缺少配置 ${gaps.join(', ')}`);
      return null;
    }
    const q: Record<string, string | number | undefined> = {
      dateStart: query.dateStart,
      dateEnd: query.dateEnd,
      ...(query.dealerExternalIds?.length
        ? { dealerExternalIds: query.dealerExternalIds.join(',') }
        : {}),
    };
    try {
      const { status, json } = await this.fetchWithRetry(QUERY_ENDPOINTS.store_metrics, q);
      if (status !== 200) {
        this.logger.warn(
          `[staff-mono] store_metrics 拉取失败：HTTP ${status}（mono 域指标记 missing）`,
        );
        return null;
      }
      // 契约层 .nullish()/.catch 全兜底：解析基本不会抛；仍兜一层防未知形态
      return StoreMetricsResponseSchema.parse(json ?? {});
    } catch (e) {
      this.logger.warn(
        `[staff-mono] store_metrics 拉取异常（mono 域指标记 missing）: ${e instanceof Error ? e.message : e}`,
      );
      return null;
    }
  }

  /** 分页查询出站（inventory/transfers/customer_activity 共用）：传输重试 + 分页形状校验 */
  private async fetchPage(
    path: string,
    query: Record<string, string | number | undefined>,
  ): Promise<MonoQueryPage> {
    const { status, json } = await this.fetchWithRetry(path, query);
    if (status === 200) {
      const page = (json ?? null) as MonoQueryPage | null;
      if (!page || !Array.isArray(page.rows)) {
        throw new ItemcodeApiError('一物一码查询响应不符合契约', 'RESPONSE_INVALID', 200, json);
      }
      return page;
    }
    this.throwForErrorBody(status, json, path);
  }

  /** 签名 GET + 传输重试（inventory/transfers/customer_activity/overview 共用出站段） */
  private async fetchWithRetry(
    path: string,
    query: Record<string, string | number | undefined>,
  ): Promise<{ status: number; json: unknown }> {
    const baseUrl = (this.settings.get('ITEMCODE_API_URL') as string).replace(/\/+$/, '');
    const appId = this.settings.get('ITEMCODE_APP_ID') as string;
    const secret = this.settings.get('ITEMCODE_APP_SECRET') as string;

    const url = new URL(baseUrl + path);
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }

    let lastNetworkError: unknown = null;
    const maxAttempts = 1 + RETRY_LIMIT;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let res: Response;
      let json: unknown = null;
      try {
        // GET：rawBody = 空串（契约：无 body 对空串取 SHA256）
        res = await fetch(url, {
          method: 'GET',
          headers: buildSignedHeaders(secret, appId, ''),
          signal: AbortSignal.timeout(MONO_TIMEOUT_MS),
        });
      } catch (e) {
        lastNetworkError = e;
        this.logger.warn(
          `[staff-mono] 查询传输失败（第 ${attempt}/${maxAttempts} 次）${url.pathname}: ${e instanceof Error ? e.message : e}`,
        );
        continue;
      }
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      return { status: res.status, json };
    }
    throw new ItemcodeNetworkError(
      `一物一码查询失败（传输层，已重试）：${path} — ${lastNetworkError instanceof Error ? lastNetworkError.message : String(lastNetworkError)}`,
    );
  }

  /** 错误体按契约 {error:{code,message}} 分级抛出（fetchPage/queryOverview 共用） */
  private throwForErrorBody(status: number, body: unknown, path: string): never {
    const errBody = body as { error?: { code?: string; message?: string } } | null;
    const code = errBody?.error?.code ?? null;
    const message = errBody?.error?.message ?? `一物一码查询返回 HTTP ${status}`;

    if (status === 401) {
      throw new ItemcodeAuthError(code ?? 'AUTH', message);
    }
    // 403 范围类：SCOPE_DENIED / SCOPE_NOT_FOUND（QUERY_ERROR_CODES）
    if (status === 403) {
      const e = new ItemcodeApiError(message, code, 403, body);
      e.name = 'ItemcodeScopeError';
      throw e;
    }
    throw new ItemcodeApiError(message, code, status, body ?? path);
  }
}
