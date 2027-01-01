import { z } from 'zod';

/**
 * 主数据托管模式（item 234 P0）：
 *   LOCAL = 本地手工维护（默认，老系统/演示环境零影响）
 *   MONO  = 由上游 Mono 主数据同步，后台只读
 *
 * 总开关 MASTER_DATA_SOURCE + 分域覆盖 MASTER_DATA_MODE_<DOMAIN>（INHERIT 继承总开关）。
 * 永远本地不受影响：客户/订单/券/活动/内容/测肤/分账/商户进件/渠道绑定/活码/员工端钱包、
 * WecomDepartment 映射、ItemcodeCategory 倍率、本地归类 categoryId。
 */

export const MASTER_DATA_MODES = ['LOCAL', 'MONO'] as const;
export type MasterDataMode = (typeof MASTER_DATA_MODES)[number];
export const MasterDataModeSchema = z.enum(MASTER_DATA_MODES);

export const MASTER_DATA_OVERRIDES = ['INHERIT', 'LOCAL', 'MONO'] as const;
export type MasterDataOverride = (typeof MASTER_DATA_OVERRIDES)[number];

export const MASTER_DATA_DOMAINS = [
  'ORG_PERSON',
  'STORE_DEALER',
  'PRODUCT_DICT',
  'GUIDE_STORE',
] as const;
export type MasterDataDomain = (typeof MASTER_DATA_DOMAINS)[number];

/** 各域对应的分域覆盖配置 key（总开关固定 MASTER_DATA_SOURCE） */
export const MASTER_DATA_SETTING_KEYS = {
  source: 'MASTER_DATA_SOURCE',
  ORG_PERSON: 'MASTER_DATA_MODE_ORG_PERSON',
  STORE_DEALER: 'MASTER_DATA_MODE_STORE_DEALER',
  PRODUCT_DICT: 'MASTER_DATA_MODE_PRODUCT_DICT',
  GUIDE_STORE: 'MASTER_DATA_MODE_GUIDE_STORE',
} as const satisfies Record<'source' | MasterDataDomain, string>;

export const MASTER_DATA_DOMAIN_LABELS: Record<MasterDataDomain, string> = {
  ORG_PERSON: '员工 / 美容师 / 人员映射',
  STORE_DEALER: '经销商 / 门店',
  PRODUCT_DICT: '商品字典 / 商城商品联动',
  GUIDE_STORE: '美导门店',
};

export const MASTER_DATA_READONLY_ERROR_CODE = 'MASTER_DATA_READONLY';
export const MASTER_DATA_READONLY_MESSAGE =
  '该数据由上游 Mono 主数据同步维护，后台只读；请到 Mono 修改，或将主数据托管模式切回 LOCAL';

/**
 * 解析某域生效模式：显式覆盖 LOCAL/MONO 优先；INHERIT/未配置继承总开关；总开关默认 LOCAL。
 */
export function resolveMasterDataMode(
  source?: string | null,
  override?: string | null,
): MasterDataMode {
  const normalizedOverride = (override ?? '').trim().toUpperCase();
  if (normalizedOverride === 'LOCAL' || normalizedOverride === 'MONO') {
    return normalizedOverride;
  }
  return (source ?? '').trim().toUpperCase() === 'MONO' ? 'MONO' : 'LOCAL';
}

export interface MasterDataModeView {
  source: MasterDataMode;
  domains: Record<MasterDataDomain, MasterDataMode>;
}

// ============================================
// P1：模式切换预览 / 门禁 / 就绪度契约
// ============================================

/** 切换被结构性阻断（ITEMCODE 未启用/凭据缺失/字典 0 行等硬拒绝，confirm 也无法越过） */
export const MASTER_DATA_SWITCH_BLOCKED_ERROR_CODE = 'MASTER_DATA_SWITCH_BLOCKED';
/** 存在软阻断且未 confirm=true（二次确认后可强制切换） */
export const MASTER_DATA_SWITCH_NEEDS_CONFIRM_ERROR_CODE = 'MASTER_DATA_SWITCH_NEEDS_CONFIRM';

/** 切换预检三类清单：auto=可自动纳管 / local_only=仅本地行 / conflict=冲突人工清单 */
export type MasterDataPreviewCategory = 'auto' | 'local_only' | 'conflict';

export interface MasterDataPreviewItem {
  id: string;
  name: string;
  /** 身份键（externalId / personExtId / wecomUserid / phone 等） */
  key: string;
  reason?: string;
  detail?: Record<string, unknown>;
}

export interface MasterDataPreviewBucket {
  items: MasterDataPreviewItem[];
  /** 该类别总条数（items 受 limit 截断） */
  total: number;
  truncated: boolean;
}

export interface MasterDataDomainPreview {
  domain: MasterDataDomain;
  target: MasterDataMode;
  auto: MasterDataPreviewBucket;
  localOnly: MasterDataPreviewBucket;
  conflicts: MasterDataPreviewBucket;
}

export interface MasterDataSwitchPreview {
  target: MasterDataMode;
  generatedAt: string;
  domains: MasterDataDomainPreview[];
  summary: { auto: number; localOnly: number; conflicts: number };
}

/** 主数据就绪度（ItemcodeSyncStatusPage / 切换预检共用） */
export const MASTER_DATA_READINESS_STATUSES = ['ready', 'partial', 'stale', 'blocked'] as const;
export type MasterDataReadinessStatus = (typeof MASTER_DATA_READINESS_STATUSES)[number];

export const MASTER_DATA_READINESS_CHECK_STATUSES = ['ok', 'warn', 'stale', 'error'] as const;
export type MasterDataReadinessCheckStatus = (typeof MASTER_DATA_READINESS_CHECK_STATUSES)[number];

export interface MasterDataReadinessCheck {
  key: string;
  label: string;
  status: MasterDataReadinessCheckStatus;
  message: string;
  metrics?: Record<string, unknown>;
}

export interface MasterDataReadinessSuggestedAction {
  key: string;
  label: string;
  kind:
    | 'trigger_dict_full'
    | 'reconcile_person_master'
    | 'fix_itemcode'
    | 'wait_projection'
    | 'open_masterdata';
  dictType?: MasterDataDictType;
}

export interface MasterDataReadiness {
  status: MasterDataReadinessStatus;
  checkedAt: string;
  checks: MasterDataReadinessCheck[];
  blockers: string[];
  suggestedActions: MasterDataReadinessSuggestedAction[];
  metrics: Record<string, unknown>;
}

/** 三类同步字典（与 itemcode 同步游标一致） */
export const MASTER_DATA_DICT_TYPES = ['dealers', 'experts', 'products'] as const;
export type MasterDataDictType = (typeof MASTER_DATA_DICT_TYPES)[number];

export const MASTER_DATA_DICT_LABELS: Record<MasterDataDictType, string> = {
  dealers: '经销商 / 门店字典',
  experts: '美容师字典',
  products: '产品字典',
};

/** 字典增量/全量最近同步超过该小时数视为 stale（默认 2 小时，可后续调整） */
export const MASTER_DATA_DICT_STALE_HOURS = 2;
/** org.projection 最近应用超过该天数视为 stale（默认 7 天） */
export const MASTER_DATA_PROJECTION_STALE_DAYS = 7;
/** person_map 对账最近成功超过该小时数视为 stale（默认 24 小时） */
export const MASTER_DATA_RECONCILE_STALE_HOURS = 24;
/** 覆盖率告警阈值（门店 externalId 覆盖 / 美容师归属门店 / 回填率） */
export const MASTER_DATA_COVERAGE_WARN_THRESHOLD = 0.8;

/** person_map 最近一次对账结果（SystemSetting JSON，内部状态，不进平台参数目录） */
export const PERSON_MASTER_RECONCILE_STATE_KEY = 'PERSON_MASTER_RECONCILE_STATE';
export interface PersonMasterReconcileState {
  at: string;
  ok: boolean;
  pages?: number;
  scanned?: number;
  filled?: number;
  kept?: number;
  ambiguous?: number;
  noMatch?: number;
  conflict?: number;
  manualCount?: number;
  skippedReason?: string;
}

export function parsePersonMasterReconcileState(
  raw: string | null | undefined,
): PersonMasterReconcileState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.at !== 'string' || !parsed.at) return null;
    return {
      at: parsed.at,
      ok: parsed.ok === true,
      ...(typeof parsed.pages === 'number' ? { pages: parsed.pages } : {}),
      ...(typeof parsed.scanned === 'number' ? { scanned: parsed.scanned } : {}),
      ...(typeof parsed.filled === 'number' ? { filled: parsed.filled } : {}),
      ...(typeof parsed.kept === 'number' ? { kept: parsed.kept } : {}),
      ...(typeof parsed.ambiguous === 'number' ? { ambiguous: parsed.ambiguous } : {}),
      ...(typeof parsed.noMatch === 'number' ? { noMatch: parsed.noMatch } : {}),
      ...(typeof parsed.conflict === 'number' ? { conflict: parsed.conflict } : {}),
      ...(typeof parsed.manualCount === 'number' ? { manualCount: parsed.manualCount } : {}),
      ...(typeof parsed.skippedReason === 'string' ? { skippedReason: parsed.skippedReason } : {}),
    };
  } catch {
    return null;
  }
}

/** org.projection 已应用状态（revision 既有键；到达时间与 full 为 P1 扩展键） */
export const ORG_PROJECTION_APPLIED_REVISION_KEY = 'ORG_PROJECTION_APPLIED_REVISION';
export const ORG_PROJECTION_APPLIED_AT_KEY = 'ORG_PROJECTION_APPLIED_AT';
export const ORG_PROJECTION_APPLIED_FULL_KEY = 'ORG_PROJECTION_APPLIED_FULL';

/** 切换 MONO 前的门禁输入（纯函数；便于单测与 API 共用） */
export interface MasterDataSwitchGateInput {
  itemcodeEnabled: boolean;
  configGaps: string[];
  dicts: Array<{ dictType: MasterDataDictType; rows: number; lastStatus: string }>;
  /** 预检汇总：冲突数与仅本地行数 */
  conflicts: number;
  localOnly: number;
  /** 其他未就绪告警（如 stale / 未对账 / 未收到投影） */
  readinessWarnings?: string[];
}

export interface MasterDataSwitchGateResult {
  /** 结构性阻断：硬拒绝，confirm 也无法越过 */
  structuralBlockers: string[];
  /** 软阻断：未 confirm=true 时拒绝，二次确认后可强制 */
  softBlockers: string[];
}

/**
 * 软门禁口径（owner 拍板）：
 * - 结构性硬阻断：ITEMCODE 未启用 / 凭据缺失 / 任一类字典 0 行或从未成功同步（含最近同步 ERROR）；
 * - 其余（冲突、仅本地行、stale、缺投影等）归为软阻断，可由超管 confirm 强制确认。
 */
export function classifyMasterDataSwitch(
  input: MasterDataSwitchGateInput,
): MasterDataSwitchGateResult {
  const structuralBlockers: string[] = [];
  if (!input.itemcodeEnabled) {
    structuralBlockers.push(
      '一物一码对接未启用（ITEMCODE_ENABLED）：MONO 模式依赖 Mono 同步，无法切换',
    );
  }
  if (input.configGaps.length > 0) {
    structuralBlockers.push(`一物一码凭据缺失：${input.configGaps.join('、')}`);
  }
  for (const dict of input.dicts) {
    const label = MASTER_DATA_DICT_LABELS[dict.dictType] ?? dict.dictType;
    if (dict.rows === 0) {
      structuralBlockers.push(`${label}为 0 行：请先完成全量同步再切换 MONO`);
    }
    if (dict.lastStatus !== 'OK') {
      structuralBlockers.push(`${label}最近同步状态为 ${dict.lastStatus}（需先完成一次成功同步）`);
    }
  }
  const softBlockers: string[] = [];
  if (input.conflicts > 0) {
    softBlockers.push(
      `存在 ${input.conflicts} 条主数据冲突待人工确认（切换后不覆盖本地数据，需人工跟进）`,
    );
  }
  if (input.localOnly > 0) {
    softBlockers.push(
      `存在 ${input.localOnly} 条仅本地行（Mono 无对应，切换后保留并标注为仅本地）`,
    );
  }
  for (const warning of input.readinessWarnings ?? []) {
    if (warning) softBlockers.push(warning);
  }
  return { structuralBlockers, softBlockers };
}

/** 汇总所有域生效模式（get 读 SettingsService 最新值；前端只读展示与后端 guard 同口径） */
export function resolveMasterDataModes(
  read: (key: string) => string | undefined,
): MasterDataModeView {
  const source = resolveMasterDataMode(read(MASTER_DATA_SETTING_KEYS.source));
  const domains = Object.fromEntries(
    MASTER_DATA_DOMAINS.map((domain) => [
      domain,
      resolveMasterDataMode(
        read(MASTER_DATA_SETTING_KEYS.source),
        read(MASTER_DATA_SETTING_KEYS[domain]),
      ),
    ]),
  ) as Record<MasterDataDomain, MasterDataMode>;
  return { source, domains };
}
