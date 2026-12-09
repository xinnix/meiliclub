import { Injectable, Logger } from '@nestjs/common';
import {
  QUERY_ENDPOINTS,
  type QueryType,
  StaffQuerySchema,
  type StaffQuery,
  CustomerActivityQuerySchema,
  type CustomerActivityQuery,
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
    if (!this.settings.get('ITEMCODE_ENABLED')) {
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
    if (!this.settings.get('ITEMCODE_ENABLED')) {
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
    if (!this.settings.get('ITEMCODE_ENABLED')) {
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
