import { TRPCError } from '@trpc/server';
import {
  MASTER_DATA_COVERAGE_WARN_THRESHOLD,
  MASTER_DATA_DICT_LABELS,
  MASTER_DATA_DICT_STALE_HOURS,
  MASTER_DATA_DICT_TYPES,
  MASTER_DATA_PROJECTION_STALE_DAYS,
  MASTER_DATA_RECONCILE_STALE_HOURS,
  MASTER_DATA_SETTING_KEYS,
  MASTER_DATA_SWITCH_BLOCKED_ERROR_CODE,
  MASTER_DATA_SWITCH_NEEDS_CONFIRM_ERROR_CODE,
  ORG_PROJECTION_APPLIED_AT_KEY,
  ORG_PROJECTION_APPLIED_FULL_KEY,
  ORG_PROJECTION_APPLIED_REVISION_KEY,
  PERSON_MASTER_RECONCILE_STATE_KEY,
  classifyMasterDataSwitch,
  isSuperAdminUser,
  parsePersonMasterReconcileState,
  resolveMasterDataModes,
  type MasterDataDictType,
  type MasterDataDomain,
  type MasterDataDomainPreview,
  type MasterDataMode,
  type MasterDataModeView,
  type MasterDataOverride,
  type MasterDataPreviewBucket,
  type MasterDataPreviewItem,
  type MasterDataReadiness,
  type MasterDataReadinessCheck,
  type MasterDataReadinessSuggestedAction,
  type MasterDataSwitchPreview,
} from '@meiliclub/shared';
import { BusinessException } from '../../core/exceptions';
import { normalizePhone, normalizeWecomUserid } from '../../scripts/person-master-backfill';
import { PrismaService } from '../../prisma/prisma.service';
import type { SettingsService } from '../settings/settings.service';

/** 预览明细默认条数上限（防爆；计数仍为全量） */
const PREVIEW_DEFAULT_LIMIT = 50;
const PREVIEW_MAX_LIMIT = 200;

export interface MasterDataActor {
  id?: string;
  email?: string;
  username?: string;
  roles?: Array<{ slug?: string | null } | null> | null;
  permissions?: string[];
}

export interface MasterDataEventEmitterLike {
  emit(input: {
    type: string;
    source?: string;
    payload?: unknown;
    occurredAt?: Date;
  }): Promise<unknown>;
}

export interface MasterDataPreviewOptions {
  domain?: MasterDataDomain;
  limit?: number;
}

export interface MasterDataSwitchInput {
  target: MasterDataMode;
  confirm?: boolean;
  /** 可同时写入分域覆盖（INHERIT/LOCAL/MONO）；不传则保持现有分域覆盖不变 */
  overrides?: Partial<Record<MasterDataDomain, MasterDataOverride>>;
}

export interface MasterDataSwitchResult {
  success: true;
  target: MasterDataMode;
  modes: MasterDataModeView;
  warnings: string[];
  previewSummary: MasterDataSwitchPreview['summary'] | null;
  forced: boolean;
}

export interface MasterDataStatusView {
  modes: MasterDataModeView;
  isSuperAdmin: boolean;
  canSwitch: boolean;
}

interface BucketAcc {
  items: MasterDataPreviewItem[];
  total: number;
}

function makeBucket(acc: BucketAcc, limit: number): MasterDataPreviewBucket {
  return {
    items: acc.items.slice(0, limit),
    total: acc.total,
    truncated: acc.total > limit,
  };
}

function createBuckets() {
  const auto: BucketAcc = { items: [], total: 0 };
  const localOnly: BucketAcc = { items: [], total: 0 };
  const conflicts: BucketAcc = { items: [], total: 0 };
  const push = (acc: BucketAcc, item: MasterDataPreviewItem, limit: number) => {
    acc.total++;
    if (acc.items.length < limit) acc.items.push(item);
  };
  return { auto, localOnly, conflicts, push };
}

const ITEMCODE_REQUIRED_KEYS = ['ITEMCODE_API_URL', 'ITEMCODE_APP_ID', 'ITEMCODE_APP_SECRET'];
const PRISMA_DICT_TYPE: Record<MasterDataDictType, 'DEALERS' | 'EXPERTS' | 'PRODUCTS'> = {
  dealers: 'DEALERS',
  experts: 'EXPERTS',
  products: 'PRODUCTS',
};

/** 校验 overrides 的域与取值 */
function normalizeOverrides(
  overrides: Partial<Record<MasterDataDomain, MasterDataOverride>> | undefined,
): Record<string, string> {
  if (!overrides) return {};
  const allowedModes = new Set(['INHERIT', 'LOCAL', 'MONO']);
  const allowedDomains = new Set(
    Object.keys(MASTER_DATA_SETTING_KEYS).filter((k) => k !== 'source'),
  );
  const out: Record<string, string> = {};
  for (const [domain, mode] of Object.entries(overrides)) {
    if (!allowedDomains.has(domain)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: `未知主数据域：${domain}` });
    }
    if (mode == null) continue;
    const normalized = String(mode).toUpperCase();
    if (!allowedModes.has(normalized)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: `非法分域模式：${String(mode)}` });
    }
    out[MASTER_DATA_SETTING_KEYS[domain as MasterDataDomain]] = normalized;
  }
  return out;
}

async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch {
    return fallback;
  }
}

const toMs = (v: string | null | undefined): number | null => {
  if (!v) return null;
  const ts = new Date(v).getTime();
  return Number.isNaN(ts) ? null : ts;
};

/**
 * 主数据托管模式 P1 服务：
 * - status：当前模式 + 当前用户是否超管/可切换；
 * - previewSwitch：切换前只读预检 diff（ORG_PERSON / STORE_DEALER 三类清单；PRODUCT_DICT 本地商品标注）；
 * - switchMode：超管显式断言 + 软门禁（结构性硬阻断 / 其余需 confirm 二次确认）+ 写 SystemSetting 即时生效 + Event 审计；
 * - readiness：同步就绪度派生（itemcode/字典/person_map/org.projection/覆盖率）。
 *
 * 匹配口径复用既有实现（不发明新匹配）：
 *   - 人员：personExtId → wecomUserid → 唯一 phone（对齐 person-master-backfill / org-projection）；
 *   - 美容师：StoreStaff.externalId（一物一码 user_expert.id）→ 门店 externalId；
 *   - 门店/经销商：Dealer.externalId / Store.externalId。
 */
export class MasterDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: Pick<SettingsService, 'get' | 'setMany'>,
    private readonly events: MasterDataEventEmitterLike,
  ) {}

  private val = (key: string): string => (this.settings.get(key) ?? '').trim();

  private getAllModes(): MasterDataModeView {
    return resolveMasterDataModes((key) => this.settings.get(key));
  }

  status(actor: MasterDataActor | null | undefined): MasterDataStatusView {
    const isSuper = isSuperAdminUser(actor ?? null);
    return { modes: this.getAllModes(), isSuperAdmin: isSuper, canSwitch: isSuper };
  }

  // ============================================
  // 预检 diff
  // ============================================

  async previewSwitch(
    target: MasterDataMode,
    opts: MasterDataPreviewOptions = {},
  ): Promise<MasterDataSwitchPreview> {
    const limit = Math.min(Math.max(opts.limit ?? PREVIEW_DEFAULT_LIMIT, 1), PREVIEW_MAX_LIMIT);
    const domainsToRun: MasterDataDomain[] = opts.domain
      ? [opts.domain]
      : ['ORG_PERSON', 'STORE_DEALER', 'PRODUCT_DICT', 'GUIDE_STORE'];
    const domains: MasterDataDomainPreview[] = [];
    for (const domain of domainsToRun) {
      if (domain === 'ORG_PERSON') domains.push(await this.previewOrgPerson(target, limit));
      else if (domain === 'STORE_DEALER')
        domains.push(await this.previewStoreDealer(target, limit));
      else if (domain === 'PRODUCT_DICT')
        domains.push(await this.previewProductDict(target, limit));
      else domains.push(emptyDomainPreview(domain, target));
    }
    const summary = domains.reduce(
      (acc, d) => ({
        auto: acc.auto + d.auto.total,
        localOnly: acc.localOnly + d.localOnly.total,
        conflicts: acc.conflicts + d.conflicts.total,
      }),
      { auto: 0, localOnly: 0, conflicts: 0 },
    );
    return { target, generatedAt: new Date().toISOString(), domains, summary };
  }

  private async previewOrgPerson(
    target: MasterDataMode,
    limit: number,
  ): Promise<MasterDataDomainPreview> {
    const [employees, storeStaffs, stores] = await Promise.all([
      safe(
        this.prisma.employee.findMany({
          select: {
            id: true,
            name: true,
            phone: true,
            wecomUserid: true,
            personExtId: true,
            isActive: true,
          },
          orderBy: { createdAt: 'asc' },
        }),
        [] as any[],
      ),
      safe(
        this.prisma.storeStaff.findMany({
          select: {
            id: true,
            name: true,
            phone: true,
            externalId: true,
            storeId: true,
            storeExternalId: true,
            employeeId: true,
            personExtId: true,
            wecomUserid: true,
          },
          orderBy: { externalId: 'asc' },
        }),
        [] as any[],
      ),
      safe(
        this.prisma.store.findMany({
          select: { id: true, name: true, externalId: true },
        }),
        [] as any[],
      ),
    ]);

    const employeeById = new Map<string, any>(employees.map((e) => [e.id, e]));
    const storeById = new Map<string, any>(stores.map((s) => [s.id, s]));
    const employeesByPersonExtId = new Map<number, any[]>();
    const employeesByWecom = new Map<string, any[]>();
    const employeesByPhone = new Map<string, any[]>();
    const addTo = <K>(map: Map<K, any[]>, key: K, value: any) => {
      const list = map.get(key);
      if (list) list.push(value);
      else map.set(key, [value]);
    };
    for (const e of employees) {
      if (e.personExtId != null) addTo(employeesByPersonExtId, e.personExtId, e);
      const wecom = normalizeWecomUserid(e.wecomUserid);
      if (wecom) addTo(employeesByWecom, wecom, e);
      const phone = normalizePhone(e.phone);
      if (phone) addTo(employeesByPhone, phone, e);
    }

    const staffByEmployeeId = new Map<string, any[]>();
    for (const s of storeStaffs) {
      if (s.employeeId) addTo(staffByEmployeeId, s.employeeId, s);
    }

    const { auto, localOnly, conflicts, push } = createBuckets();

    // 1) StoreStaff ↔ Employee 匹配/冲突
    for (const s of storeStaffs) {
      const base = {
        id: s.id,
        name: s.name,
        key: `externalId=${s.externalId}`,
      };
      const reasons: string[] = [];
      const phone = normalizePhone(s.phone);
      const wecom = normalizeWecomUserid(s.wecomUserid);

      if (phone && (employeesByPhone.get(phone)?.length ?? 0) > 1) {
        reasons.push(
          `同手机号多命中：${employeesByPhone.get(phone)!.length} 个员工共用手机号（歧义，不猜）`,
        );
      }
      const extMatch =
        s.personExtId != null ? (employeesByPersonExtId.get(s.personExtId) ?? []) : [];
      const wecomMatch = wecom ? (employeesByWecom.get(wecom) ?? []) : [];
      if (s.personExtId != null && extMatch.length > 1) {
        reasons.push(`personExtId=${s.personExtId} 被 ${extMatch.length} 个员工占用`);
      }
      if (wecom && wecomMatch.length > 1) {
        reasons.push(`wecomUserid=${wecom} 被 ${wecomMatch.length} 个员工占用`);
      }
      if (
        !s.employeeId &&
        extMatch.length === 1 &&
        wecomMatch.length === 1 &&
        extMatch[0].id !== wecomMatch[0].id
      ) {
        reasons.push(
          `personExtId 与 wecomUserid 指向不同员工：personExtId=${s.personExtId}→${extMatch[0].name}，wecomUserid=${wecom}→${wecomMatch[0].name}`,
        );
      }
      const paired = s.employeeId ? employeeById.get(s.employeeId) : null;
      if (s.employeeId && !paired) {
        reasons.push('已配对员工不存在（employeeId 指向缺失员工）');
      }
      if (paired) {
        if (
          s.personExtId != null &&
          paired.personExtId != null &&
          s.personExtId !== paired.personExtId
        ) {
          reasons.push(
            `手工配对与投影不一致：美容师 personExtId=${s.personExtId}，已配对员工 personExtId=${paired.personExtId}`,
          );
        }
        if (wecom && paired.wecomUserid && wecom !== paired.wecomUserid) {
          reasons.push(
            `wecomUserid 被占用：美容师 wecomUserid=${wecom}，已配对员工为 ${paired.wecomUserid}`,
          );
        }
        if (s.personExtId != null) {
          const holders = employeesByPersonExtId.get(s.personExtId) ?? [];
          if (holders.length > 0 && !holders.some((h) => h.id === paired.id)) {
            reasons.push(
              `personExtId 不一致：美容师 personExtId=${s.personExtId} 匹配到其他员工（${holders[0].name}）`,
            );
          }
        }
        if (wecom) {
          const holders = employeesByWecom.get(wecom) ?? [];
          if (holders.length > 0 && !holders.some((h) => h.id === paired.id)) {
            reasons.push(`wecomUserid 被占用：${wecom} 已被其他员工（${holders[0].name}）占用`);
          }
        }
      }
      if (s.storeId) {
        const store = storeById.get(s.storeId);
        if (
          s.storeExternalId != null &&
          store?.externalId != null &&
          store.externalId !== s.storeExternalId
        ) {
          reasons.push(
            `门店归属差异：美容师 storeExternalId=${s.storeExternalId}，本地门店 externalId=${store.externalId}`,
          );
        }
      } else if (s.storeExternalId != null) {
        reasons.push(
          `门店归属差异：美容师 storeExternalId=${s.storeExternalId} 但未关联本地门店（门店未同步或字典不一致）`,
        );
      }

      if (reasons.length > 0) {
        push(conflicts, { ...base, reason: reasons.join('；') }, limit);
        continue;
      }

      let matchedEmployee: any = null;
      if (s.personExtId != null) {
        const list = employeesByPersonExtId.get(s.personExtId) ?? [];
        if (list.length === 1) matchedEmployee = list[0];
      }
      if (!matchedEmployee && wecom) {
        const list = employeesByWecom.get(wecom) ?? [];
        if (list.length === 1) matchedEmployee = list[0];
      }
      if (!matchedEmployee && phone) {
        const list = employeesByPhone.get(phone) ?? [];
        if (list.length === 1) matchedEmployee = list[0];
      }
      if (matchedEmployee || s.personExtId != null || wecom) {
        push(
          auto,
          {
            ...base,
            reason: matchedEmployee
              ? `可自动纳管：匹配员工 ${matchedEmployee.name}（${matchedEmployee.id}）`
              : s.personExtId != null
                ? `可自动纳管：personExtId=${s.personExtId}`
                : `可自动纳管：wecomUserid=${wecom}`,
          },
          limit,
        );
      } else {
        push(
          localOnly,
          {
            ...base,
            reason:
              'Mono 无对应：无 personExtId / wecomUserid / 可用手机号可匹配，切换后保留只读并标注为仅本地',
          },
          limit,
        );
      }
    }

    // 2) Employee 行
    for (const e of employees) {
      const base = {
        id: e.id,
        name: e.name,
        key: `wecomUserid=${e.wecomUserid ?? ''}`,
      };
      const reasons: string[] = [];
      const phone = normalizePhone(e.phone);
      if (phone && (employeesByPhone.get(phone)?.length ?? 0) > 1) {
        reasons.push(`同手机号多命中：${employeesByPhone.get(phone)!.length} 个员工共用手机号`);
      }
      if (e.personExtId != null && (employeesByPersonExtId.get(e.personExtId)?.length ?? 0) > 1) {
        reasons.push(`personExtId=${e.personExtId} 被多个员工占用`);
      }
      for (const s of staffByEmployeeId.get(e.id) ?? []) {
        if (s.personExtId != null && e.personExtId != null && s.personExtId !== e.personExtId) {
          reasons.push(
            `与配对美容师（externalId=${s.externalId}）主键不一致：美容师 personExtId=${s.personExtId}`,
          );
        }
        const staffWecom = normalizeWecomUserid(s.wecomUserid);
        if (staffWecom && e.wecomUserid && staffWecom !== e.wecomUserid) {
          reasons.push(
            `wecomUserid 被占用：配对美容师（externalId=${s.externalId}）wecomUserid=${staffWecom}`,
          );
        }
      }
      if (reasons.length > 0) {
        push(conflicts, { ...base, reason: reasons.join('；') }, limit);
        continue;
      }

      const matchedStaff =
        storeStaffs.find(
          (s) =>
            (e.personExtId != null && s.personExtId === e.personExtId) ||
            (!!normalizeWecomUserid(e.wecomUserid) &&
              normalizeWecomUserid(s.wecomUserid) === normalizeWecomUserid(e.wecomUserid)) ||
            (!!phone && normalizePhone(s.phone) === phone),
        ) ?? null;
      if (e.personExtId != null || matchedStaff) {
        push(
          auto,
          {
            ...base,
            reason:
              e.personExtId != null
                ? `可自动纳管：personExtId=${e.personExtId}`
                : `可自动纳管：按企微 userid/手机号关联美容师 externalId=${matchedStaff?.externalId}`,
          },
          limit,
        );
      } else {
        push(
          localOnly,
          {
            ...base,
            reason:
              'Mono 无对应：无 personExtId 且无美容师主键/手机号关联，切换后保留只读并标注为仅本地',
          },
          limit,
        );
      }
    }

    return {
      domain: 'ORG_PERSON',
      target,
      auto: makeBucket(auto, limit),
      localOnly: makeBucket(localOnly, limit),
      conflicts: makeBucket(conflicts, limit),
    };
  }

  private async previewStoreDealer(
    target: MasterDataMode,
    limit: number,
  ): Promise<MasterDataDomainPreview> {
    const [dealers, stores, storeStaffs] = await Promise.all([
      safe(
        this.prisma.dealer.findMany({
          select: { id: true, name: true, externalId: true, isActive: true },
          orderBy: { externalId: 'asc' },
        }),
        [] as any[],
      ),
      safe(
        this.prisma.store.findMany({
          select: {
            id: true,
            name: true,
            externalId: true,
            dealerId: true,
            deletedAt: true,
          },
          orderBy: { createdAt: 'asc' },
        }),
        [] as any[],
      ),
      safe(
        this.prisma.storeStaff.findMany({
          select: { id: true, externalId: true, storeId: true, storeExternalId: true, name: true },
        }),
        [] as any[],
      ),
    ]);

    const { auto, localOnly, conflicts, push } = createBuckets();

    for (const d of dealers) {
      push(
        auto,
        {
          id: d.id,
          name: d.name,
          key: `externalId=${d.externalId}`,
          reason: '可自动纳管：经销商 externalId 非空（Mono 同步行）',
        },
        limit,
      );
    }

    const staffByStoreId = new Map<string, any[]>();
    for (const s of storeStaffs) {
      if (!s.storeId) continue;
      const list = staffByStoreId.get(s.storeId);
      if (list) list.push(s);
      else staffByStoreId.set(s.storeId, [s]);
    }

    for (const store of stores) {
      const base = {
        id: store.id,
        name: store.name,
        key: store.externalId != null ? `externalId=${store.externalId}` : `storeId=${store.id}`,
      };
      if (store.externalId == null) {
        push(
          localOnly,
          {
            ...base,
            reason: 'Mono 无对应：本地手工门店（externalId 为空），保留本地可编辑并标注为仅本地',
          },
          limit,
        );
        continue;
      }
      const reasons: string[] = [];
      if (store.deletedAt == null && store.dealerId == null) {
        reasons.push('门店归属差异：同步门店未归属本地经销商（dealerId 为空）');
      }
      for (const s of staffByStoreId.get(store.id) ?? []) {
        if (s.storeExternalId != null && s.storeExternalId !== store.externalId) {
          reasons.push(
            `门店归属差异：美容师 externalId=${s.externalId} 的 storeExternalId=${s.storeExternalId} 与门店 externalId=${store.externalId} 不一致`,
          );
        }
      }
      if (reasons.length > 0) {
        push(conflicts, { ...base, reason: reasons.join('；') }, limit);
      } else {
        push(
          auto,
          {
            ...base,
            reason: '可自动纳管：Store.externalId 非空（Mono 同步行）',
          },
          limit,
        );
      }
    }

    return {
      domain: 'STORE_DEALER',
      target,
      auto: makeBucket(auto, limit),
      localOnly: makeBucket(localOnly, limit),
      conflicts: makeBucket(conflicts, limit),
    };
  }

  private async previewProductDict(
    target: MasterDataMode,
    limit: number,
  ): Promise<MasterDataDomainPreview> {
    const products = await safe(
      this.prisma.product.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true, itemcodeExternalId: true },
        orderBy: { sort: 'asc' },
      }),
      [] as any[],
    );
    const { auto, localOnly, conflicts, push } = createBuckets();
    for (const p of products) {
      if (p.itemcodeExternalId != null) {
        push(
          auto,
          {
            id: p.id,
            name: p.name,
            key: `itemcodeExternalId=${p.itemcodeExternalId}`,
            reason: '可自动纳管：同步商品受管字段（名称/售价/封面/上下架）随 Mono 只读',
          },
          limit,
        );
      } else {
        push(
          localOnly,
          {
            id: p.id,
            name: p.name,
            key: `productId=${p.id}`,
            reason: 'Mono 无对应：本地商品（itemcodeExternalId 为空），不受 Mono 托管',
          },
          limit,
        );
      }
    }
    return {
      domain: 'PRODUCT_DICT',
      target,
      auto: makeBucket(auto, limit),
      localOnly: makeBucket(localOnly, limit),
      conflicts: makeBucket(conflicts, limit),
    };
  }

  // ============================================
  // 模式切换（仅超管 + 软门禁 + 审计）
  // ============================================

  async switchMode(
    actor: MasterDataActor | null | undefined,
    input: MasterDataSwitchInput,
  ): Promise<MasterDataSwitchResult> {
    if (!isSuperAdminUser(actor ?? null)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: '仅超级管理员（super_admin）可切换主数据托管模式',
      });
    }
    const target = input.target;
    if (target !== 'LOCAL' && target !== 'MONO') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: `非法目标模式：${String(target)}` });
    }
    const overrideValues = normalizeOverrides(input.overrides);
    const previous = this.getAllModes();

    let previewSummary: MasterDataSwitchResult['previewSummary'] = null;
    const warnings: string[] = [];
    let forced = false;
    let auditSoftBlockers: string[] = [];

    if (target === 'MONO') {
      const [preview, readiness, dictCursorRows, dictRowCounts] = await Promise.all([
        this.previewSwitch('MONO', { limit: 1 }),
        this.readiness(),
        safe(this.prisma.itemcodeSyncCursor.findMany(), [] as any[]),
        Promise.all([
          safe(this.prisma.dealer.count(), 0),
          safe(this.prisma.storeStaff.count(), 0),
          safe(this.prisma.itemcodeProduct.count(), 0),
        ]),
      ]);
      const rowsByType: Record<MasterDataDictType, number> = {
        dealers: dictRowCounts[0],
        experts: dictRowCounts[1],
        products: dictRowCounts[2],
      };
      const dicts = MASTER_DATA_DICT_TYPES.map((dictType) => {
        const row = dictCursorRows.find((c: any) => c.dictType === PRISMA_DICT_TYPE[dictType]);
        return {
          dictType,
          rows: rowsByType[dictType],
          lastStatus: row?.lastStatus ?? 'NEVER',
        };
      });
      const configGaps = ITEMCODE_REQUIRED_KEYS.filter((key) => !this.val(key));
      // 结构性项之外的未就绪检查（stale / 未对账 / 未收到投影 / 覆盖率）归为软阻断
      const structuralCheckKeys = new Set([
        'itemcode.credentials',
        ...MASTER_DATA_DICT_TYPES.map((d) => `dict.${d}`),
      ]);
      const readinessWarnings = readiness.checks
        .filter((c) => c.status !== 'ok' && !structuralCheckKeys.has(c.key))
        .map((c) => `${c.label}：${c.message}`);

      const gate = classifyMasterDataSwitch({
        itemcodeEnabled: this.val('ITEMCODE_ENABLED') === 'true',
        configGaps,
        dicts,
        conflicts: preview.summary.conflicts,
        localOnly: preview.summary.localOnly,
        readinessWarnings,
      });

      if (gate.structuralBlockers.length > 0) {
        throw new BusinessException({
          message: `无法切换为 MONO（结构性阻断）：${gate.structuralBlockers.join('；')}`,
          errorCode: MASTER_DATA_SWITCH_BLOCKED_ERROR_CODE,
          statusCode: 409,
          details: {
            kind: 'structural',
            structuralBlockers: gate.structuralBlockers,
            softBlockers: gate.softBlockers,
          },
        });
      }
      if (gate.softBlockers.length > 0 && !input.confirm) {
        throw new BusinessException({
          message: `切换为 MONO 前需二次确认以下未就绪项：${gate.softBlockers.join('；')}`,
          errorCode: MASTER_DATA_SWITCH_NEEDS_CONFIRM_ERROR_CODE,
          statusCode: 409,
          details: {
            kind: 'soft',
            structuralBlockers: [],
            softBlockers: gate.softBlockers,
            previewSummary: preview.summary,
          },
        });
      }
      forced = gate.softBlockers.length > 0 && input.confirm === true;
      auditSoftBlockers = gate.softBlockers;
      previewSummary = preview.summary;
    } else {
      // MONO→LOCAL：允许随时回退，不动数据，仅警告同步管道覆盖风险
      const itemcodeSyncOn = this.val('ITEMCODE_ENABLED') === 'true';
      const wecomOrgSyncOn = this.val('WECOM_ORG_SYNC_ENABLED') === 'true';
      if (itemcodeSyncOn || wecomOrgSyncOn) {
        const pipes = [
          itemcodeSyncOn ? '一物一码字典同步（ITEMCODE_ENABLED）' : null,
          wecomOrgSyncOn ? '企微组织同步（WECOM_ORG_SYNC_ENABLED）' : null,
        ].filter(Boolean);
        warnings.push(
          `同步管道仍开启（${pipes.join('、')}）：切回 LOCAL 后的本地修改会被下次同步覆盖；数据不删除、不回滚`,
        );
      }
    }

    await this.settings.setMany('masterdata', {
      [MASTER_DATA_SETTING_KEYS.source]: target,
      ...overrideValues,
    });
    const modes = this.getAllModes();
    const at = new Date().toISOString();
    await this.events.emit({
      type: 'masterdata.mode_changed',
      source: 'system',
      occurredAt: new Date(at),
      payload: {
        operatorId: actor?.id ?? null,
        operatorEmail: actor?.email ?? null,
        at,
        target,
        previous,
        next: modes,
        ...(previewSummary ? { previewSummary } : {}),
        forced,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(auditSoftBlockers.length > 0 ? { softBlockers: auditSoftBlockers } : {}),
      },
    });

    return { success: true, target, modes, warnings, previewSummary, forced };
  }

  // ============================================
  // 同步就绪度
  // ============================================

  async readiness(): Promise<MasterDataReadiness> {
    const now = new Date();
    const nowMs = now.getTime();
    const checks: MasterDataReadinessCheck[] = [];
    const suggestedActions: MasterDataReadinessSuggestedAction[] = [];

    // 1) ITEMCODE 开关与凭据
    const enabled = this.val('ITEMCODE_ENABLED') === 'true';
    const gaps = ITEMCODE_REQUIRED_KEYS.filter((key) => !this.val(key));
    if (!enabled) {
      checks.push({
        key: 'itemcode.credentials',
        label: '一物一码凭据与开关',
        status: 'error',
        message: '一物一码对接未启用（ITEMCODE_ENABLED）：字典同步与 person_map 对账不会运行',
        metrics: { enabled: false, configGaps: gaps },
      });
      suggestedActions.push({
        key: 'fix-itemcode',
        label: '前往配置一物一码凭据',
        kind: 'fix_itemcode',
      });
    } else if (gaps.length > 0) {
      checks.push({
        key: 'itemcode.credentials',
        label: '一物一码凭据与开关',
        status: 'error',
        message: `一物一码凭据缺失：${gaps.join('、')}`,
        metrics: { enabled: true, configGaps: gaps },
      });
      suggestedActions.push({
        key: 'fix-itemcode',
        label: '前往配置一物一码凭据',
        kind: 'fix_itemcode',
      });
    } else {
      checks.push({
        key: 'itemcode.credentials',
        label: '一物一码凭据与开关',
        status: 'ok',
        message: 'ITEMCODE_ENABLED 已开启且凭据齐全',
        metrics: { enabled: true, configGaps: [] },
      });
    }

    // 2) 三类字典同步状态与最近同步时间
    const cursorRows = await safe(this.prisma.itemcodeSyncCursor.findMany(), [] as any[]);
    const [dealerRows, storeStaffRows, productDictRows] = await Promise.all([
      safe(this.prisma.dealer.count(), 0),
      safe(this.prisma.storeStaff.count(), 0),
      safe(this.prisma.itemcodeProduct.count(), 0),
    ]);
    const rowsByType: Record<MasterDataDictType, number> = {
      dealers: dealerRows,
      experts: storeStaffRows,
      products: productDictRows,
    };
    const dictSummaries: Array<Record<string, unknown>> = [];
    for (const dictType of MASTER_DATA_DICT_TYPES) {
      const label = MASTER_DATA_DICT_LABELS[dictType];
      const row = cursorRows.find((c: any) => c.dictType === PRISMA_DICT_TYPE[dictType]);
      const lastStatus: string = row?.lastStatus ?? 'NEVER';
      const lastSyncMs = Math.max(
        toMs(row?.lastIncrSyncAt ? new Date(row.lastIncrSyncAt).toISOString() : null) ?? 0,
        toMs(row?.lastFullCheckAt ? new Date(row.lastFullCheckAt).toISOString() : null) ?? 0,
      );
      const lastSyncAt = lastSyncMs > 0 ? new Date(lastSyncMs).toISOString() : null;
      const staleMs = MASTER_DATA_DICT_STALE_HOURS * 3600_000;
      const stale = lastSyncMs > 0 && nowMs - lastSyncMs > staleMs;
      const rows = rowsByType[dictType];
      let status: MasterDataReadinessCheck['status'] = 'ok';
      let message = `${label}最近同步正常（${rows} 行）`;
      if (lastStatus !== 'OK') {
        status = 'error';
        message = `${label}最近同步状态为 ${lastStatus}（${row?.lastError ?? '尚未成功同步'}）`;
      } else if (rows === 0) {
        status = 'error';
        message = `${label}为 0 行：请执行全量同步`;
      } else if (stale) {
        status = 'stale';
        message = `${label}最近同步于 ${lastSyncAt}，已超过 ${MASTER_DATA_DICT_STALE_HOURS} 小时未更新`;
      }
      const metrics = { dictType, rows, lastStatus, lastSyncAt, lastError: row?.lastError ?? null };
      dictSummaries.push(metrics);
      checks.push({ key: `dict.${dictType}`, label: `${label}同步`, status, message, metrics });
      if (status !== 'ok') {
        suggestedActions.push({
          key: `dict-${dictType}-full`,
          label: `全量同步${label}`,
          kind: 'trigger_dict_full',
          dictType,
        });
      }
    }

    // 3) person_map 最近一次对账
    const reconcileState = parsePersonMasterReconcileState(
      this.val(PERSON_MASTER_RECONCILE_STATE_KEY),
    );
    if (!reconcileState) {
      checks.push({
        key: 'person_map',
        label: '人员主映射对账（person_map）',
        status: 'warn',
        message: '尚未执行过 person_map 对账（点击「人员主档对账」完成一次）',
      });
      suggestedActions.push({
        key: 'reconcile-person-map',
        label: '执行人员主档对账',
        kind: 'reconcile_person_master',
      });
    } else {
      const atMs = toMs(reconcileState.at) ?? 0;
      const stale = atMs > 0 && nowMs - atMs > MASTER_DATA_RECONCILE_STALE_HOURS * 3600_000;
      const manualCount = reconcileState.manualCount ?? 0;
      let status: MasterDataReadinessCheck['status'] = 'ok';
      let message = `最近对账成功于 ${reconcileState.at}：扫描 ${reconcileState.scanned ?? 0}，补空 ${reconcileState.filled ?? 0}，人工清单 ${manualCount} 条`;
      if (!reconcileState.ok) {
        status = 'error';
        message = `最近一次对账未成功：${reconcileState.skippedReason ?? '未知原因'}`;
      } else if (stale) {
        status = 'stale';
        message = `${message}；已超过 ${MASTER_DATA_RECONCILE_STALE_HOURS} 小时未对账`;
      } else if (manualCount > 0) {
        status = 'warn';
        message = `${message}（存在多命中/无命中/冲突，需人工确认）`;
      }
      checks.push({
        key: 'person_map',
        label: '人员主映射对账（person_map）',
        status,
        message,
        metrics: {
          at: reconcileState.at,
          scanned: reconcileState.scanned ?? 0,
          filled: reconcileState.filled ?? 0,
          manualCount,
          conflict: reconcileState.conflict ?? 0,
        },
      });
      if (status !== 'ok') {
        suggestedActions.push({
          key: 'reconcile-person-map',
          label: '执行人员主档对账',
          kind: 'reconcile_person_master',
        });
      }
    }

    // 4) org.projection 已应用 revision 与最近到达时间
    const revision = this.val(ORG_PROJECTION_APPLIED_REVISION_KEY);
    const appliedAt = this.val(ORG_PROJECTION_APPLIED_AT_KEY) || null;
    const appliedFullRaw = this.val(ORG_PROJECTION_APPLIED_FULL_KEY);
    const appliedFull = appliedFullRaw === '' ? null : appliedFullRaw === 'true';
    if (!revision) {
      checks.push({
        key: 'org_projection',
        label: 'org.projection 组织人员投影',
        status: 'warn',
        message: '尚未收到 Mono org.projection 投影（确认 Mono 已开启组织人员投影推送）',
        metrics: { revision: null, appliedAt: null, full: null },
      });
      suggestedActions.push({
        key: 'wait-projection',
        label: '等待 Mono org.projection 首次全量投影',
        kind: 'wait_projection',
      });
    } else {
      const appliedMs = toMs(appliedAt) ?? 0;
      const stale =
        appliedMs > 0 && nowMs - appliedMs > MASTER_DATA_PROJECTION_STALE_DAYS * 86400_000;
      let status: MasterDataReadinessCheck['status'] = 'ok';
      let message = `已应用 revision=${revision}${appliedAt ? `，最近到达 ${appliedAt}` : ''}${appliedFull === false ? '（最近一次为非全量 full=false）' : ''}`;
      if (stale) {
        status = 'stale';
        message = `${message}；已超过 ${MASTER_DATA_PROJECTION_STALE_DAYS} 天未收到新投影`;
      } else if (appliedFull === false) {
        status = 'warn';
        message = `${message}；尚未收到 full=true 的全量投影`;
      }
      checks.push({
        key: 'org_projection',
        label: 'org.projection 组织人员投影',
        status,
        message,
        metrics: { revision, appliedAt, full: appliedFull },
      });
      if (status !== 'ok') {
        suggestedActions.push({
          key: 'wait-projection',
          label: '等待 Mono org.projection 全量投影',
          kind: 'wait_projection',
        });
      }
    }

    // 5) 覆盖率
    const [
      storeTotal,
      storeWithExternalId,
      storeStaffCount,
      storeStaffWithStore,
      storeStaffPaired,
      storeStaffWithPersonExtId,
      storeStaffWithWecomUserid,
    ] = await Promise.all([
      safe(this.prisma.store.count({ where: { deletedAt: null } }), 0),
      safe(this.prisma.store.count({ where: { deletedAt: null, externalId: { not: null } } }), 0),
      safe(this.prisma.storeStaff.count(), 0),
      safe(this.prisma.storeStaff.count({ where: { storeId: { not: null } } }), 0),
      safe(this.prisma.storeStaff.count({ where: { employeeId: { not: null } } }), 0),
      safe(this.prisma.storeStaff.count({ where: { personExtId: { not: null } } }), 0),
      safe(
        this.prisma.storeStaff.count({
          where: { wecomUserid: { not: null }, NOT: { wecomUserid: '' } },
        }),
        0,
      ),
    ]);
    const ratio = (num: number, den: number) => (den > 0 ? num / den : 0);
    const coverage = {
      storeExternalIdCoverage: ratio(storeWithExternalId, storeTotal),
      storeStaffStoreRate: ratio(storeStaffWithStore, storeStaffCount),
      storeStaffPairingRate: ratio(storeStaffPaired, storeStaffCount),
      personExtIdRate: ratio(storeStaffWithPersonExtId, storeStaffCount),
      wecomUseridRate: ratio(storeStaffWithWecomUserid, storeStaffCount),
    };
    const counts = {
      storeTotal,
      storeWithExternalId,
      storeStaffCount,
      storeStaffWithStore,
      storeStaffPaired,
      storeStaffWithPersonExtId,
      storeStaffWithWecomUserid,
    };
    const lowCoverage: string[] = [];
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    if (storeTotal > 0 && coverage.storeExternalIdCoverage < MASTER_DATA_COVERAGE_WARN_THRESHOLD) {
      lowCoverage.push(`门店 externalId 覆盖率 ${pct(coverage.storeExternalIdCoverage)}`);
    }
    if (storeStaffCount > 0 && coverage.storeStaffStoreRate < MASTER_DATA_COVERAGE_WARN_THRESHOLD) {
      lowCoverage.push(`美容师归属门店率 ${pct(coverage.storeStaffStoreRate)}`);
    }
    if (storeStaffCount > 0 && coverage.personExtIdRate < MASTER_DATA_COVERAGE_WARN_THRESHOLD) {
      lowCoverage.push(`美容师 personExtId 回填率 ${pct(coverage.personExtIdRate)}`);
    }
    if (storeStaffCount > 0 && coverage.wecomUseridRate < MASTER_DATA_COVERAGE_WARN_THRESHOLD) {
      lowCoverage.push(`美容师 wecomUserid 回填率 ${pct(coverage.wecomUseridRate)}`);
    }
    const coverageStatus: MasterDataReadinessCheck['status'] =
      lowCoverage.length > 0 ? 'warn' : 'ok';
    checks.push({
      key: 'coverage',
      label: '主数据覆盖率',
      status: coverageStatus,
      message:
        lowCoverage.length > 0
          ? `覆盖率低于 ${pct(MASTER_DATA_COVERAGE_WARN_THRESHOLD)}：${lowCoverage.join('、')}`
          : `覆盖率达标：门店 externalId ${pct(coverage.storeExternalIdCoverage)}、美容师归属门店 ${pct(coverage.storeStaffStoreRate)}、配对 ${pct(coverage.storeStaffPairingRate)}、personExtId ${pct(coverage.personExtIdRate)}、wecomUserid ${pct(coverage.wecomUseridRate)}`,
      metrics: { ...counts, ...coverage },
    });
    if (coverageStatus !== 'ok') {
      suggestedActions.push({
        key: 'open-masterdata',
        label: '查看主数据托管模式与切换预检',
        kind: 'open_masterdata',
      });
    }

    const hasError = checks.some((c) => c.status === 'error');
    const hasStale = checks.some((c) => c.status === 'stale');
    const hasWarn = checks.some((c) => c.status === 'warn');
    const status: MasterDataReadiness['status'] = hasError
      ? 'blocked'
      : hasStale
        ? 'stale'
        : hasWarn
          ? 'partial'
          : 'ready';
    const blockers = checks.filter((c) => c.status !== 'ok').map((c) => `${c.label}：${c.message}`);

    return {
      status,
      checkedAt: now.toISOString(),
      checks,
      blockers,
      suggestedActions,
      metrics: { dicts: dictSummaries, coverage: { ...counts, ...coverage } },
    };
  }
}

function emptyDomainPreview(
  domain: MasterDataDomain,
  target: MasterDataMode,
): MasterDataDomainPreview {
  return {
    domain,
    target,
    auto: { items: [], total: 0, truncated: false },
    localOnly: { items: [], total: 0, truncated: false },
    conflicts: { items: [], total: 0, truncated: false },
  };
}
