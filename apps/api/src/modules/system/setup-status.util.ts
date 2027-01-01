import {
  LlmSceneKeyLabels,
  MASTER_DATA_COVERAGE_WARN_THRESHOLD,
  MASTER_DATA_PROJECTION_STALE_DAYS,
  MASTER_DATA_RECONCILE_STALE_HOURS,
  ORG_PROJECTION_APPLIED_AT_KEY,
  ORG_PROJECTION_APPLIED_FULL_KEY,
  ORG_PROJECTION_APPLIED_REVISION_KEY,
  PERSON_MASTER_RECONCILE_STATE_KEY,
  parsePersonMasterReconcileState,
  SETUP_CORE_STAGE_TOTAL,
  SETUP_PHONE_COVERAGE_THRESHOLD,
  SETUP_STAGES,
  SETUP_STEPS,
  SETUP_VISION_SCENE_KEYS,
  SETUP_WIZARD_SIGNAL_WECOM_SESSION_KEY,
  getSetupStageDef,
  getSetupStepDef,
  type SetupNextStep,
  type SetupProbeResult,
  type SetupStageResult,
  type SetupStageStatus,
  type SetupStatusResult,
  type SetupStepResult,
  type SetupStepStatus,
  type SetupWizardState,
} from '@meiliclub/shared';
import type { StoreBatchPreflight } from '../livecode/services/store-livecode-batch.service';
import { checkWechatPayPrivateKey, type PayMode } from './system-report.util';
import { isLocalLlmEndpoint, llmEndpointHost } from '../../shared/utils/llm-endpoint';

// ============================================
// 被动快照（只读 DB / 文件 / Redis，不外呼）
// ============================================

export interface SetupLlmConfigLite {
  id: string;
  name: string;
  apiUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
}

export interface SetupPassiveSnapshot {
  databaseOk: boolean;
  databaseMessage: string;
  redisOk: boolean;
  redisMessage: string;
  superAdminCount: number;
  dealerCount: number;
  storesFromDealerCount: number;
  storeTotalCount: number;
  wecomDeptCount: number;
  employeeActiveCount: number;
  employeeWithPhoneCount: number;
  storeStaffCount: number;
  storeStaffWithStoreCount: number;
  storeStaffPairedCount: number;
  storeStaffWithPersonExtIdCount: number;
  storeStaffWithWecomUseridCount: number;
  mappedDeptCount: number;
  activeStoreCount: number;
  preflight: StoreBatchPreflight | null;
  preflightError: string | null;
  activeAreaCodeCount: number;
  globalAreaCodeCount: number;
  activeProductCount: number;
  activeLevelCount: number;
  activeStoreVisitCouponCount: number;
  welcomeCoverExists: boolean;
  welcomeTextConfigured: boolean;
  staffAccountCount: number;
  staffAccountWithWecomCount: number;
  profitSharingRuleCount: number;
  llmDefaultConfig: SetupLlmConfigLite | null;
  embeddingBoundConfig: SetupLlmConfigLite | null;
  asrBoundConfig: SetupLlmConfigLite | null;
  visionSceneBindings: Array<{ sceneKey: string; llmConfigId: string | null }>;
  lastMonoEventAt: string | null;
  lastStaffExchangeAt: string | null;
  lastWecomSessionAt: string | null;
}

export interface SetupSnapshotDeps {
  prisma: any;
  val: (key: string) => string;
  pingRedis: () => Promise<boolean>;
  getPreflight: () => Promise<StoreBatchPreflight>;
  coverExists: () => boolean;
  now?: () => Date;
}

async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch {
    return fallback;
  }
}

const toIso = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** 被动快照加载：所有查询独立容错，单表/单服务失败不拖垮整个 setupStatus */
export async function loadSetupSnapshot(deps: SetupSnapshotDeps): Promise<SetupPassiveSnapshot> {
  const prisma = deps.prisma;
  const val = deps.val;

  // DB 连通性用第一个只读查询判断
  let databaseOk = true;
  let databaseMessage = '连接正常';
  let superAdminCount = 0;
  try {
    superAdminCount = await prisma.admin.count({
      where: {
        isActive: true,
        deletedAt: null,
        roles: { some: { role: { slug: 'super_admin' } } },
      },
    });
  } catch (e: any) {
    databaseOk = false;
    databaseMessage = `连接失败：${e?.message ?? e}`;
  }

  const redis = await safe(
    deps.pingRedis().then((ok) => ({ ok, message: ok ? '连接正常' : '未连接' })),
    { ok: false, message: '连接失败' },
  );

  const preflightResult = await safe(
    deps
      .getPreflight()
      .then((preflight) => ({ preflight, error: null as string | null }))
      .catch((e: any) => ({ preflight: null, error: e?.message ?? String(e) })),
    { preflight: null, error: '预检失败' },
  );

  const llmDefaultId = val('LLM_DEFAULT_CONFIG_ID');
  const embeddingId = val('EMBEDDING_LLM_CONFIG_ID');
  const asrId = val('ASR_LLM_CONFIG_ID');
  const llmSelect = {
    id: true,
    name: true,
    apiUrl: true,
    apiKey: true,
    model: true,
    enabled: true,
  };

  const [
    dealerCount,
    storesFromDealerCount,
    storeTotalCount,
    wecomDeptCount,
    employeeActiveCount,
    employeeWithPhoneCount,
    storeStaffCount,
    storeStaffWithStoreCount,
    storeStaffPairedCount,
    storeStaffWithPersonExtIdCount,
    storeStaffWithWecomUseridCount,
    mappedDeptCount,
    activeStoreCount,
    activeAreaCodeCount,
    globalAreaCodeCount,
    activeProductCount,
    activeLevelCount,
    activeStoreVisitCouponCount,
    staffAccountCount,
    staffAccountWithWecomCount,
    profitSharingRuleCount,
    llmDefaultConfig,
    embeddingBoundConfig,
    asrBoundConfig,
    visionProfiles,
    lastItemcodeEvent,
    lastItemcodeInboxEvent,
    lastStaffAccount,
    wecomSessionSetting,
  ] = await Promise.all([
    safe(prisma.dealer.count(), 0),
    safe(prisma.store.count({ where: { deletedAt: null, externalId: { not: null } } }), 0),
    safe(prisma.store.count({ where: { deletedAt: null } }), 0),
    safe(prisma.wecomDepartment.count(), 0),
    safe(prisma.employee.count({ where: { isActive: true } }), 0),
    safe(
      prisma.employee.count({
        where: { isActive: true, phone: { not: null }, NOT: { phone: '' } },
      }),
      0,
    ),
    safe(prisma.storeStaff.count(), 0),
    safe(prisma.storeStaff.count({ where: { storeId: { not: null } } }), 0),
    safe(prisma.storeStaff.count({ where: { employeeId: { not: null } } }), 0),
    safe(prisma.storeStaff.count({ where: { personExtId: { not: null } } }), 0),
    safe(
      prisma.storeStaff.count({
        where: { wecomUserid: { not: null }, NOT: { wecomUserid: '' } },
      }),
      0,
    ),
    safe(prisma.wecomDepartment.count({ where: { storeId: { not: null } } }), 0),
    safe(prisma.store.count({ where: { deletedAt: null, status: 'ACTIVE' } }), 0),
    safe(prisma.areaCode.count({ where: { status: 'ACTIVE' } }), 0),
    safe(prisma.areaCode.count({ where: { status: 'ACTIVE', memberStores: { none: {} } } }), 0),
    safe(prisma.product.count({ where: { status: 'ACTIVE', deletedAt: null } }), 0),
    safe(prisma.membershipLevel.count({ where: { isActive: true } }), 0),
    safe(
      prisma.couponTemplate.count({
        where: { status: 'ACTIVE', kind: 'STORE_VISIT', deletedAt: null },
      }),
      0,
    ),
    safe(prisma.staffAccount.count(), 0),
    safe(
      prisma.staffAccount.count({
        where: { isActive: true, wecomUserid: { not: null }, NOT: { wecomUserid: '' } },
      }),
      0,
    ),
    safe(prisma.profitSharingRule.count({ where: { enabled: true } }), 0),
    llmDefaultId
      ? safe(prisma.llmConfig.findUnique({ where: { id: llmDefaultId }, select: llmSelect }), null)
      : Promise.resolve(null),
    embeddingId
      ? safe(prisma.llmConfig.findUnique({ where: { id: embeddingId }, select: llmSelect }), null)
      : Promise.resolve(null),
    asrId
      ? safe(prisma.llmConfig.findUnique({ where: { id: asrId }, select: llmSelect }), null)
      : Promise.resolve(null),
    safe(
      prisma.agentProfile.findMany({
        where: { sceneKey: { in: [...SETUP_VISION_SCENE_KEYS] } },
        select: { sceneKey: true, llmConfigId: true },
      }),
      [] as Array<{ sceneKey: string; llmConfigId: string | null }>,
    ),
    safe(
      prisma.itemcodeEvent.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      null,
    ),
    safe(
      prisma.itemcodeInboxEvent.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      }),
      null,
    ),
    safe(
      prisma.staffAccount.findFirst({
        orderBy: { lastSeenAt: 'desc' },
        select: { lastSeenAt: true },
      }),
      null,
    ),
    safe(
      prisma.systemSetting.findUnique({
        where: { key: SETUP_WIZARD_SIGNAL_WECOM_SESSION_KEY },
        select: { value: true },
      }),
      null,
    ),
  ]);

  let welcomeCoverExists = false;
  try {
    welcomeCoverExists = deps.coverExists();
  } catch {
    welcomeCoverExists = false;
  }

  const monoEventIsos = [
    toIso(lastItemcodeEvent?.createdAt),
    toIso(lastItemcodeInboxEvent?.createdAt),
  ].filter((v): v is string => !!v);
  const lastMonoEventAt = monoEventIsos.length > 0 ? monoEventIsos.sort().slice(-1)[0] : null;

  return {
    databaseOk,
    databaseMessage,
    redisOk: redis.ok,
    redisMessage: redis.message,
    superAdminCount,
    dealerCount,
    storesFromDealerCount,
    storeTotalCount,
    wecomDeptCount,
    employeeActiveCount,
    employeeWithPhoneCount,
    storeStaffCount,
    storeStaffWithStoreCount,
    storeStaffPairedCount,
    storeStaffWithPersonExtIdCount,
    storeStaffWithWecomUseridCount,
    mappedDeptCount,
    activeStoreCount,
    preflight: preflightResult.preflight,
    preflightError: preflightResult.error,
    activeAreaCodeCount,
    globalAreaCodeCount,
    activeProductCount,
    activeLevelCount,
    activeStoreVisitCouponCount,
    welcomeCoverExists,
    welcomeTextConfigured: !!val('WELCOME_MESSAGE_TEXT'),
    staffAccountCount,
    staffAccountWithWecomCount,
    profitSharingRuleCount,
    llmDefaultConfig: llmDefaultConfig ?? null,
    embeddingBoundConfig: embeddingBoundConfig ?? null,
    asrBoundConfig: asrBoundConfig ?? null,
    visionSceneBindings: (visionProfiles ?? []).map((p: any) => ({
      sceneKey: p.sceneKey,
      llmConfigId: p.llmConfigId ?? null,
    })),
    lastMonoEventAt,
    lastStaffExchangeAt: toIso(lastStaffAccount?.lastSeenAt),
    lastWecomSessionAt:
      typeof wecomSessionSetting?.value === 'string' && wecomSessionSetting.value
        ? wecomSessionSetting.value
        : null,
  };
}

// ============================================
// 默认 LLM 目标解析（被动派生 + 主动探针共用）
// ============================================

export interface SetupLlmTarget {
  configId: string | null;
  name: string;
  apiUrl: string;
  apiKey: string;
  model: string;
  source: 'config' | 'legacy';
}

export function resolveLlmTargetFromParts(params: {
  defaultConfigId: string;
  llmDefaultConfig: SetupLlmConfigLite | null;
  legacyApiUrl: string;
  legacyApiKey: string;
  legacyModel: string;
}): SetupLlmTarget | null {
  if (params.defaultConfigId) {
    const cfg = params.llmDefaultConfig;
    if (!cfg || !cfg.enabled || !cfg.apiUrl || !cfg.apiKey || !cfg.model) return null;
    return {
      configId: cfg.id,
      name: cfg.name,
      apiUrl: cfg.apiUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      source: 'config',
    };
  }
  if (params.legacyApiUrl && params.legacyApiKey && params.legacyModel) {
    return {
      configId: null,
      name: '历史全局 LLM 配置',
      apiUrl: params.legacyApiUrl,
      apiKey: params.legacyApiKey,
      model: params.legacyModel,
      source: 'legacy',
    };
  }
  return null;
}

export function resolveSetupLlmTarget(
  val: (key: string) => string,
  snapshot: Pick<SetupPassiveSnapshot, 'llmDefaultConfig'>,
): SetupLlmTarget | null {
  return resolveLlmTargetFromParts({
    defaultConfigId: val('LLM_DEFAULT_CONFIG_ID'),
    llmDefaultConfig: snapshot.llmDefaultConfig,
    legacyApiUrl: val('LLM_API_URL'),
    legacyApiKey: val('LLM_API_KEY'),
    legacyModel: val('LLM_MODEL'),
  });
}

// ============================================
// 每步被动派生
// ============================================

interface PassiveResult {
  ready: boolean;
  metrics: Record<string, unknown>;
  blockers: string[];
  warnings: string[];
}

const MISSING_WECOM_LABELS: Array<[string, string]> = [
  ['WX_WORK_CORP_ID', '企业 ID（WX_WORK_CORP_ID）'],
  ['WX_WORK_SECRET', '自建应用 Secret（WX_WORK_SECRET）'],
  ['WX_WORK_AGENT_ID', '自建应用 AgentId（WX_WORK_AGENT_ID）'],
  ['WX_WORK_CALLBACK_TOKEN', '回调 Token（WX_WORK_CALLBACK_TOKEN）'],
  ['WX_WORK_CALLBACK_AES_KEY', '回调 EncodingAESKey（WX_WORK_CALLBACK_AES_KEY）'],
  ['WX_WORK_STAFF_DEPARTMENT_ID', '员工根部门 ID（WX_WORK_STAFF_DEPARTMENT_ID）'],
];

const PAY_LABELS: Record<string, string> = {
  WX_PAY_APP_ID: '支付 AppID（WX_PAY_APP_ID）',
  WX_PAY_MCH_ID: '商户号（WX_PAY_MCH_ID）',
  WX_PAY_API_KEY: 'APIv3 密钥（WX_PAY_API_KEY）',
  WX_PAY_SERIAL_NO: '商户证书序列号（WX_PAY_SERIAL_NO）',
  WX_PAY_PUBLIC_KEY_ID: '微信支付公钥 ID（WX_PAY_PUBLIC_KEY_ID）',
  WX_PAY_PUBLIC_KEY_PEM: '微信支付公钥 PEM（WX_PAY_PUBLIC_KEY_PEM）',
  WX_PAY_SUB_MCH_ID: '特约商户号（WX_PAY_SUB_MCH_ID）',
  WX_PAY_SP_BRAND_MCH_NAME: '品牌（服务商）商户全称（WX_PAY_SP_BRAND_MCH_NAME）',
  WX_PAY_SP_MCH_ID: '服务商商户号（WX_PAY_SP_MCH_ID）',
  WX_PAY_SP_API_KEY: '服务商 APIv3 密钥（WX_PAY_SP_API_KEY）',
  WX_PAY_SP_SERIAL_NO: '服务商证书序列号（WX_PAY_SP_SERIAL_NO）',
  WX_PAY_SP_PUBLIC_KEY_ID: '服务商支付公钥 ID（WX_PAY_SP_PUBLIC_KEY_ID）',
  WX_PAY_SP_PUBLIC_KEY_PEM: '服务商支付公钥 PEM（WX_PAY_SP_PUBLIC_KEY_PEM）',
};

const localUrlWarning = (apiUrl: string) =>
  apiUrl && isLocalLlmEndpoint(apiUrl)
    ? `接入地址指向本机（${llmEndpointHost(apiUrl)}）：仅模型服务与 API 同机部署时可用，跨机部署请改为内网/公网地址`
    : null;

function derivePayment(
  snapshot: SetupPassiveSnapshot,
  val: (key: string) => string,
): PassiveResult {
  const payMode: PayMode = val('WX_PAY_MODE').toLowerCase() === 'partner' ? 'partner' : 'direct';
  const rawBrandSharingEnabled = val('WX_PAY_BRAND_SHARING_ENABLED').toLowerCase() === 'true';
  // 仅 partner 模式生效；direct 模式下按未开启处理（与分账引擎门禁同口径）
  const brandSharingEnabled = payMode === 'partner' && rawBrandSharingEnabled;
  const warnings: string[] = [];
  const blockers: string[] = [];
  const missing: string[] = [];

  const requireOneOf = (keys: string[], label: string) => {
    if (keys.some((k) => !!val(k))) return;
    missing.push(label);
  };

  if (payMode === 'direct') {
    if (rawBrandSharingEnabled) {
      warnings.push(
        'WX_PAY_BRAND_SHARING_ENABLED=true 仅在 WX_PAY_MODE=partner 时生效，direct 模式下按未开启处理',
      );
    }
    for (const key of [
      'WX_PAY_APP_ID',
      'WX_PAY_MCH_ID',
      'WX_PAY_API_KEY',
      'WX_PAY_SERIAL_NO',
      'WX_PAY_PUBLIC_KEY_ID',
    ]) {
      if (!val(key)) missing.push(PAY_LABELS[key] ?? key);
    }
    requireOneOf(['WX_PAY_PRIVATE_KEY_PEM', 'WX_PAY_PRIVATE_KEY_PATH'], '商户私钥（PEM 或路径）');
    requireOneOf(
      ['WX_PAY_PUBLIC_KEY_PEM', 'WX_PAY_PUBLIC_KEY_PATH'],
      '微信支付公钥 PEM（或公钥/平台证书路径）',
    );
  } else {
    const partnerRequiredKeys = [
      'WX_PAY_APP_ID',
      'WX_PAY_SUB_MCH_ID',
      'WX_PAY_SP_MCH_ID',
      'WX_PAY_SP_API_KEY',
      'WX_PAY_SP_SERIAL_NO',
      'WX_PAY_SP_PUBLIC_KEY_ID',
      ...(brandSharingEnabled ? ['WX_PAY_SP_BRAND_MCH_NAME'] : []),
    ];
    for (const key of partnerRequiredKeys) {
      if (!val(key)) missing.push(PAY_LABELS[key] ?? key);
    }
    requireOneOf(
      ['WX_PAY_SP_PRIVATE_KEY_PEM', 'WX_PAY_SP_PRIVATE_KEY_PATH'],
      '服务商私钥（PEM 或路径）',
    );
    requireOneOf(
      ['WX_PAY_SP_PUBLIC_KEY_PEM', 'WX_PAY_SP_PUBLIC_KEY_PATH'],
      '服务商支付公钥 PEM（或公钥/平台证书路径）',
    );
    if (!val('WX_PAY_SUB_APP_ID')) {
      warnings.push(
        '未单独配置 WX_PAY_SUB_APP_ID，将回落到 WX_PAY_APP_ID；若特约商户与小程序不同主体请补 WX_PAY_SUB_APP_ID',
      );
    }
  }

  if (missing.length > 0) {
    blockers.push(`缺少必填项：${missing.join('、')}`);
  }

  // AppID 一致性（与系统体检 buildConstraintChecks 同口径：partner 比对 sub_appid || wepay_app_id）
  const wepayAppId = val('WX_PAY_APP_ID');
  const payAppIdForMini =
    payMode === 'partner' ? val('WX_PAY_SUB_APP_ID') || wepayAppId : wepayAppId;
  const miniAppId = val('WX_APP_ID');
  const appIdComparable = !!payAppIdForMini && !!miniAppId;
  const appIdMatch = appIdComparable && payAppIdForMini === miniAppId;
  if (appIdComparable && !appIdMatch) {
    blockers.push(
      `支付 AppID（${payAppIdForMini}）与小程序 AppID（${miniAppId}）不一致：JSAPI 下单要求两者一致`,
    );
  } else if (!appIdComparable) {
    warnings.push('尚未配置支付 AppID 或小程序 AppID，暂无法校验一致性');
  }

  const privateKeyCheck = checkWechatPayPrivateKey(
    payMode === 'partner'
      ? {
          payMode: 'partner',
          pem: val('WX_PAY_SP_PRIVATE_KEY_PEM'),
          filePath: val('WX_PAY_SP_PRIVATE_KEY_PATH'),
        }
      : {
          payMode: 'direct',
          pem: val('WX_PAY_PRIVATE_KEY_PEM'),
          filePath: val('WX_PAY_PRIVATE_KEY_PATH'),
        },
  );
  if (privateKeyCheck.configured && !privateKeyCheck.ok) {
    blockers.push(privateKeyCheck.message);
  }

  return {
    ready: blockers.length === 0,
    metrics: {
      payMode,
      brandSharingEnabled,
      missing,
      appIdMatch,
      privateKeyConfigured: privateKeyCheck.configured,
      privateKeyOk: privateKeyCheck.ok,
      privateKeyMessage: privateKeyCheck.message,
    },
    blockers,
    warnings,
  };
}

export function deriveStepPassive(
  stepKey: string,
  snapshot: SetupPassiveSnapshot,
  val: (key: string) => string,
): PassiveResult {
  const ok = (metrics: Record<string, unknown> = {}): PassiveResult => ({
    ready: true,
    metrics,
    blockers: [],
    warnings: [],
  });
  const no = (
    blockers: string[],
    metrics: Record<string, unknown> = {},
    warnings: string[] = [],
  ): PassiveResult => ({ ready: false, metrics, blockers, warnings });

  switch (stepKey) {
    case 'foundation.infra': {
      const blockers: string[] = [];
      if (!snapshot.databaseOk) blockers.push(`数据库连接失败：${snapshot.databaseMessage}`);
      if (!snapshot.redisOk)
        blockers.push('Redis 未连接：分布式锁/缓存/限流不可用，请检查 REDIS_* 配置');
      return blockers.length === 0
        ? ok({ databaseOk: true, redisOk: true })
        : no(blockers, {
            databaseOk: snapshot.databaseOk,
            databaseMessage: snapshot.databaseMessage,
            redisOk: snapshot.redisOk,
            redisMessage: snapshot.redisMessage,
          });
    }
    case 'foundation.super_admin': {
      if (snapshot.superAdminCount > 0) return ok({ superAdminCount: snapshot.superAdminCount });
      return no(['尚未创建启用中的超级管理员账号（需至少 1 个）'], {
        superAdminCount: 0,
      });
    }
    case 'foundation.public_url': {
      const url = val('PUBLIC_API_URL');
      const blockers: string[] = [];
      if (!url) blockers.push('未配置 PUBLIC_API_URL：请填写公网 API 地址（https://）');
      else if (!url.startsWith('https://'))
        blockers.push('PUBLIC_API_URL 必须以 https:// 开头（微信回调与 JS-SDK 签名要求）');
      else if (/^https:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(url)) {
        blockers.push('PUBLIC_API_URL 不能指向 localhost / 127.0.0.1（微信侧无法访问）');
      }
      return blockers.length === 0
        ? ok({ publicApiUrl: url, serverUrl: val('SERVER_URL') })
        : no(blockers, { publicApiUrl: url || null });
    }
    case 'foundation.miniapp_basic': {
      const missing: string[] = [];
      if (!val('WX_APP_ID')) missing.push('小程序 AppID（WX_APP_ID）');
      if (!val('WX_APP_SECRET')) missing.push('小程序 AppSecret（WX_APP_SECRET）');
      if (missing.length === 0) {
        return ok({ appId: val('WX_APP_ID'), appSecretConfigured: true });
      }
      return no([`缺少必填项：${missing.join('、')}`], {
        appId: val('WX_APP_ID') || null,
        appSecretConfigured: !!val('WX_APP_SECRET'),
      });
    }
    case 'miniapp.access': {
      const missing: string[] = [];
      if (!val('WX_APP_ID')) missing.push('WX_APP_ID');
      if (!val('WX_APP_SECRET')) missing.push('WX_APP_SECRET');
      return missing.length === 0
        ? ok({ appId: val('WX_APP_ID') })
        : no([`小程序凭据未配置：${missing.join('、')}`], { appId: val('WX_APP_ID') || null });
    }
    case 'wecom.access': {
      const missing = MISSING_WECOM_LABELS.filter(([k]) => !val(k)).map(([, label]) => label);
      const metrics = {
        corpId: val('WX_WORK_CORP_ID') || null,
        staffDeptId: val('WX_WORK_STAFF_DEPARTMENT_ID') || null,
      };
      return missing.length === 0
        ? ok(metrics)
        : no([`缺少必填项：${missing.join('、')}`], metrics);
    }
    case 'itemcode.credentials': {
      const missing: string[] = [];
      if (!val('ITEMCODE_API_URL')) missing.push('中台 API 地址（ITEMCODE_API_URL）');
      if (!val('ITEMCODE_APP_ID')) missing.push('AppID（ITEMCODE_APP_ID）');
      if (!val('ITEMCODE_APP_SECRET')) missing.push('AppSecret（ITEMCODE_APP_SECRET）');
      if (!val('ITEMCODE_BRAND_ID')) missing.push('品牌 ID（ITEMCODE_BRAND_ID）');
      const enabled = val('ITEMCODE_ENABLED') === 'true';
      const blockers: string[] = [];
      if (missing.length > 0) blockers.push(`缺少必填项：${missing.join('、')}`);
      if (!enabled) blockers.push('ITEMCODE_ENABLED 未开启：请打开「启用一物一码对接」开关并保存');
      const warnings: string[] = [];
      const apiUrl = val('ITEMCODE_API_URL');
      if (apiUrl && !apiUrl.replace(/\/+$/, '').endsWith('/api')) {
        warnings.push(
          '如中台开放接口部署在 /api 前缀下（默认部署），ITEMCODE_API_URL 需以 /api 结尾，否则探测会 404',
        );
      }
      const metrics = {
        apiUrl: apiUrl || null,
        appId: val('ITEMCODE_APP_ID') || null,
        brandId: val('ITEMCODE_BRAND_ID') || null,
        enabled,
      };
      return blockers.length === 0 ? ok(metrics) : no(blockers, metrics, warnings);
    }
    case 'itemcode.inbound': {
      const metrics = {
        lastMonoEventAt: snapshot.lastMonoEventAt,
        lastStaffExchangeAt: snapshot.lastStaffExchangeAt,
        lastWecomSessionAt: snapshot.lastWecomSessionAt,
      };
      const anySignal = !!(
        snapshot.lastMonoEventAt ||
        snapshot.lastStaffExchangeAt ||
        snapshot.lastWecomSessionAt
      );
      return anySignal ? ok(metrics) : { ready: false, metrics, blockers: [], warnings: [] };
    }
    case 'org.dealers': {
      const metrics = {
        dealerCount: snapshot.dealerCount,
        storesFromDealerCount: snapshot.storesFromDealerCount,
      };
      if (snapshot.dealerCount === 0) {
        return no(['尚未同步中台经销商与门店：点击「同步中台经销商与门店」'], metrics);
      }
      if (snapshot.storesFromDealerCount === 0) {
        return no(
          ['经销商已同步但门店为空：请确认中台已维护门店（isStore）及其上级经销商，再执行全量同步'],
          metrics,
        );
      }
      return ok(metrics);
    }
    case 'org.person_map': {
      const state = parsePersonMasterReconcileState(val(PERSON_MASTER_RECONCILE_STATE_KEY));
      const metrics = {
        reconcileAt: state?.at ?? null,
        scanned: state?.scanned ?? 0,
        filled: state?.filled ?? 0,
        manualCount: state?.manualCount ?? 0,
        conflict: state?.conflict ?? 0,
      };
      if (!state) {
        return no(
          [
            '尚未执行人员主映射对账（person_map）：点击「人员主档对账」或调用 itemcode.reconcilePersonMaster',
          ],
          metrics,
        );
      }
      if (!state.ok) {
        return no([`最近一次人员主映射对账未成功：${state.skippedReason ?? '未知原因'}`], metrics);
      }
      const warnings: string[] = [];
      const manualCount = state.manualCount ?? 0;
      if (manualCount > 0) {
        warnings.push(
          `对账结果有 ${manualCount} 条人工清单（多命中/无命中/冲突）：请到「系统设置 → 一物一码同步状态」人工核对`,
        );
      }
      const atMs = new Date(state.at).getTime();
      if (!Number.isNaN(atMs) && Date.now() - atMs > MASTER_DATA_RECONCILE_STALE_HOURS * 3600_000) {
        warnings.push(
          `最近对账时间 ${state.at} 已超过 ${MASTER_DATA_RECONCILE_STALE_HOURS} 小时：建议重新执行对账`,
        );
      }
      return { ready: true, metrics, blockers: [], warnings };
    }
    case 'org.projection': {
      const revision = val(ORG_PROJECTION_APPLIED_REVISION_KEY);
      const appliedAt = val(ORG_PROJECTION_APPLIED_AT_KEY) || null;
      const appliedFullRaw = val(ORG_PROJECTION_APPLIED_FULL_KEY);
      const appliedFull = appliedFullRaw === '' ? null : appliedFullRaw === 'true';
      const metrics = { revision: revision || null, appliedAt, full: appliedFull };
      if (!revision) {
        return no(
          [
            '尚未收到 Mono org.projection 投影：请确认 Mono 已开启组织人员投影推送，并等待首次全量（full=true）',
          ],
          metrics,
        );
      }
      if (appliedFull !== true) {
        return no(
          [`已应用 org.projection revision=${revision}，但尚未收到 full=true 的首次全量投影`],
          metrics,
        );
      }
      const warnings: string[] = [];
      const appliedMs = appliedAt ? new Date(appliedAt).getTime() : NaN;
      if (
        !Number.isNaN(appliedMs) &&
        Date.now() - appliedMs > MASTER_DATA_PROJECTION_STALE_DAYS * 86400_000
      ) {
        warnings.push(
          `最近一次 org.projection 到达于 ${appliedAt}，已超过 ${MASTER_DATA_PROJECTION_STALE_DAYS} 天：请确认 Mono 推送管道仍在运行`,
        );
      }
      return { ready: true, metrics, blockers: [], warnings };
    }
    case 'org.coverage': {
      const storeTotal = snapshot.storeTotalCount;
      const storeWithExternalId = snapshot.storesFromDealerCount;
      const staffTotal = snapshot.storeStaffCount;
      const staffWithStore = snapshot.storeStaffWithStoreCount;
      const staffWithPersonExtId = snapshot.storeStaffWithPersonExtIdCount;
      const staffWithWecomUserid = snapshot.storeStaffWithWecomUseridCount;
      const ratio = (num: number, den: number) => (den > 0 ? num / den : 0);
      const coverage = {
        storeExternalIdCoverage: ratio(storeWithExternalId, storeTotal),
        storeStaffStoreRate: ratio(staffWithStore, staffTotal),
        personExtIdRate: ratio(staffWithPersonExtId, staffTotal),
        wecomUseridRate: ratio(staffWithWecomUserid, staffTotal),
      };
      const pct = (v: number) => Math.round(v * 100);
      const metrics = {
        storeTotalCount: storeTotal,
        storesFromDealerCount: storeWithExternalId,
        storeStaffCount: staffTotal,
        storeStaffWithStoreCount: staffWithStore,
        storeStaffWithPersonExtIdCount: staffWithPersonExtId,
        storeStaffWithWecomUseridCount: staffWithWecomUserid,
        storeExternalIdCoveragePct: pct(coverage.storeExternalIdCoverage),
        storeStaffStoreRatePct: pct(coverage.storeStaffStoreRate),
        personExtIdRatePct: pct(coverage.personExtIdRate),
        wecomUseridRatePct: pct(coverage.wecomUseridRate),
        thresholdPct: pct(MASTER_DATA_COVERAGE_WARN_THRESHOLD),
      };
      const blockers: string[] = [];
      const threshold = MASTER_DATA_COVERAGE_WARN_THRESHOLD;
      const thresholdPct = pct(threshold);
      if (storeTotal === 0) {
        blockers.push('尚无门店数据：请先完成第①步同步中台经销商与门店');
      } else if (coverage.storeExternalIdCoverage < threshold) {
        blockers.push(
          `门店 externalId 覆盖率 ${pct(coverage.storeExternalIdCoverage)}%（${storeWithExternalId}/${storeTotal}），低于 ${thresholdPct}%：多为本地手工门店，请确认是否已全量同步中台字典`,
        );
      }
      if (staffTotal === 0) {
        blockers.push('尚无美容师数据：请先完成第②步同步中台专家');
      } else {
        if (coverage.storeStaffStoreRate < threshold) {
          blockers.push(
            `美容师归属门店率 ${pct(coverage.storeStaffStoreRate)}%（${staffWithStore}/${staffTotal}），低于 ${thresholdPct}%`,
          );
        }
        if (coverage.personExtIdRate < threshold) {
          blockers.push(
            `美容师 personExtId 回填率 ${pct(coverage.personExtIdRate)}%（${staffWithPersonExtId}/${staffTotal}），低于 ${thresholdPct}%：请先执行第③步人员主映射对账`,
          );
        }
        if (coverage.wecomUseridRate < threshold) {
          blockers.push(
            `美容师 wecomUserid 回填率 ${pct(coverage.wecomUseridRate)}%（${staffWithWecomUserid}/${staffTotal}），低于 ${thresholdPct}%`,
          );
        }
      }
      if (blockers.length > 0) return no(blockers, metrics);
      return ok(metrics);
    }
    case 'org.wecom_org': {
      const metrics = {
        wecomDeptCount: snapshot.wecomDeptCount,
        employeeActiveCount: snapshot.employeeActiveCount,
      };
      const blockers: string[] = [];
      if (snapshot.wecomDeptCount === 0)
        blockers.push('尚未同步企微部门：点击「同步企微组织与员工」');
      if (snapshot.employeeActiveCount === 0)
        blockers.push('尚无在职员工：点击「同步企微组织与员工」');
      return blockers.length === 0 ? ok(metrics) : no(blockers, metrics);
    }
    case 'org.phones': {
      const active = snapshot.employeeActiveCount;
      const withPhone = snapshot.employeeWithPhoneCount;
      const coverage = active > 0 ? withPhone / active : 0;
      const coveragePct = Math.round(coverage * 100);
      const metrics = {
        employeeActiveCount: active,
        employeeWithPhoneCount: withPhone,
        coveragePct,
        thresholdPct: Math.round(SETUP_PHONE_COVERAGE_THRESHOLD * 100),
      };
      if (active === 0)
        return no(
          [
            '尚无在职员工：请携带 Mono org.projection 投影（第④步）或应急执行第⑥步「同步企微组织与员工」',
          ],
          metrics,
        );
      if (coverage < SETUP_PHONE_COVERAGE_THRESHOLD) {
        return no(
          [
            `员工手机号覆盖率 ${coveragePct}%（${withPhone}/${active}），低于 ${Math.round(SETUP_PHONE_COVERAGE_THRESHOLD * 100)}%：企微读取成员接口未返回手机号（2022-06-20 后新建的自建应用不会返回且无后台开关，也可能是成员未填或不在应用可见范围）；请到「渠道组织 → 美容师配对」Tab 使用「维护员工手机号」手工维护，或确认成员已填手机号并在应用可见范围内`,
          ],
          metrics,
        );
      }
      return ok(metrics);
    }
    case 'org.experts': {
      const metrics = {
        storeStaffCount: snapshot.storeStaffCount,
        storeStaffWithStoreCount: snapshot.storeStaffWithStoreCount,
        storeStaffPairedCount: snapshot.storeStaffPairedCount,
      };
      if (snapshot.storeStaffCount === 0) {
        return no(['尚未同步中台专家（美容师）：点击「同步中台专家」'], metrics);
      }
      if (snapshot.storeStaffWithStoreCount === 0) {
        return no(
          [
            'StoreStaff 均未关联门店（storeId 为空）：请先完成第①步「同步中台经销商与门店」，再重新执行专家全量同步',
          ],
          metrics,
        );
      }
      return ok(metrics);
    }
    case 'org.dept_mapping': {
      const metrics = {
        wecomDeptCount: snapshot.wecomDeptCount,
        mappedDeptCount: snapshot.mappedDeptCount,
      };
      if (snapshot.wecomDeptCount === 0) {
        return no(
          [
            '尚无企微部门：请确认 Mono org.projection 已投影部门，或应急执行第⑥步「同步企微组织与员工」',
          ],
          metrics,
        );
      }
      if (snapshot.mappedDeptCount === 0) {
        return no(['尚未做企微部门 ↔ 门店映射：点击「去配置映射」'], metrics);
      }
      return ok(metrics);
    }
    case 'org.pairing': {
      const metrics = {
        storeStaffCount: snapshot.storeStaffCount,
        storeStaffPairedCount: snapshot.storeStaffPairedCount,
      };
      if (snapshot.storeStaffCount === 0) {
        return no(['尚无中台美容师：请先完成第②步同步中台专家'], metrics);
      }
      if (snapshot.storeStaffPairedCount === 0) {
        return no(['尚未配对任何美容师：点击「自动配对」或到「美容师配对」页手工指认'], metrics);
      }
      return ok(metrics);
    }
    case 'org.store_livecode': {
      const pf = snapshot.preflight;
      const base = {
        activeStoreCount: snapshot.activeStoreCount,
      };
      if (!pf) {
        return no([`门店活码预检失败：${snapshot.preflightError ?? '未知错误'}`], base);
      }
      const noMapping = pf.missingEmployees.filter((m) => m.reason === 'NO_MAPPING');
      const mappedNoEmp = pf.missingEmployees.filter((m) => m.reason === 'MAPPED_NO_EMPLOYEE');
      const blockers: string[] = [];
      const metrics = {
        ...base,
        credentialReady: pf.credentialReady,
        boundCount: pf.skippedBound.length,
        toCreateCount: pf.toCreate.length,
        missingNoMapping: noMapping.length,
        missingMappedNoEmployee: mappedNoEmp.length,
        missingTotal: pf.missingEmployees.length,
        missingEmployees: pf.missingEmployees.slice(0, 20).map((m) => ({
          storeName: m.storeName,
          reason: m.reason,
          deptNames: m.deptNames,
        })),
        toCreateStores: pf.toCreate.slice(0, 20).map((b) => b.storeName),
      };
      if (!pf.credentialReady) {
        blockers.push('企微凭据未就绪：请先完成「小程序与企微」阶段的企微凭据配置');
      }
      if (snapshot.activeStoreCount === 0) {
        blockers.push('尚无启用中的门店：请先完成第①步同步中台经销商与门店');
      }
      if (noMapping.length > 0) {
        blockers.push(
          `有 ${noMapping.length} 家门店未映射企微部门且无配对员工（如 ${noMapping
            .slice(0, 3)
            .map((m) => m.storeName)
            .join('、')}）：请先完成第⑧步部门映射或第⑨步配对`,
        );
      }
      if (mappedNoEmp.length > 0) {
        blockers.push(
          `有 ${mappedNoEmp.length} 家门店已映射部门但部门下无在职员工（如 ${mappedNoEmp
            .slice(0, 3)
            .map((m) => m.storeName)
            .join('、')}）：请检查部门映射与在职员工`,
        );
      }
      if (pf.toCreate.length > 0) {
        blockers.push(`还有 ${pf.toCreate.length} 家门店未生成活码：点击「批量生成门店活码」`);
      }
      if (pf.skippedBound.length === 0 && pf.toCreate.length === 0) {
        blockers.push('尚未绑定任何门店活码：请先完成前置后执行批量生成');
      }
      return blockers.length === 0 ? ok(metrics) : no(blockers, metrics);
    }
    case 'org.area_code': {
      const metrics = {
        activeAreaCodeCount: snapshot.activeAreaCodeCount,
        globalAreaCodeCount: snapshot.globalAreaCodeCount,
      };
      if (snapshot.activeAreaCodeCount === 0) {
        return no(['尚无启用中的区域码：到「区域码」创建至少 1 个区域码（含默认全局码）'], metrics);
      }
      const warnings: string[] = [];
      if (snapshot.globalAreaCodeCount === 0) {
        warnings.push(
          '所有启用区域码都限定了门店范围：建议保留一个不限门店的默认全局码，用于跨区域顾客兜底匹配',
        );
      }
      return { ready: true, metrics, blockers: [], warnings };
    }
    case 'payment.credentials': {
      return derivePayment(snapshot, val);
    }
    case 'ai.llm': {
      const defaultId = val('LLM_DEFAULT_CONFIG_ID');
      const cfg = snapshot.llmDefaultConfig;
      const legacyReady = !!(val('LLM_API_URL') && val('LLM_API_KEY') && val('LLM_MODEL'));
      const target = resolveSetupLlmTarget(val, snapshot);
      const metrics: Record<string, unknown> = {
        defaultConfigId: defaultId || null,
        defaultConfigName: cfg?.name ?? null,
        defaultConfigHost: cfg?.apiUrl ? llmEndpointHost(cfg.apiUrl) : null,
        defaultConfigEnabled: cfg?.enabled ?? null,
        readySource: target?.source ?? 'none',
      };
      const warnings: string[] = [];
      const blockers: string[] = [];
      if (target) {
        const localWarn = localUrlWarning(target.apiUrl);
        if (localWarn) warnings.push(localWarn);
        if (target.source === 'legacy') {
          warnings.push(
            '当前走历史全局 LLM_* 配置：建议在「系统设置 → AI 与模型接入」添加接入并在本步选择「对话默认接入」完成收敛',
          );
        }
      } else if (defaultId) {
        blockers.push(
          cfg
            ? '「对话默认接入」指向的 LlmConfig 已停用或缺少地址/密钥/模型：请到「系统设置 → AI 与模型接入」修复该接入，或在本步重新选择'
            : '「对话默认接入」指向的 LlmConfig 不存在（可能已删除）：请在本步重新选择默认接入',
        );
      } else {
        blockers.push(
          'LLM 未配置：请到「系统设置 → AI 与模型接入」添加启用的 LlmConfig，并在本步选择默认接入',
        );
      }
      // 视觉场景不应继承纯文本默认模型
      const visionInheriting = snapshot.visionSceneBindings.filter(
        (vb) => !vb.llmConfigId || vb.llmConfigId === defaultId,
      );
      if (visionInheriting.length > 0) {
        const labels = visionInheriting.map((vb) => {
          const key = vb.sceneKey as keyof typeof LlmSceneKeyLabels;
          return LlmSceneKeyLabels[key] ?? vb.sceneKey;
        });
        warnings.push(
          `视觉场景（${labels.join('、')}）将继承默认对话模型：请在「Agent 场景与工具」为它们单独绑定支持图片输入的视觉模型`,
        );
      }
      metrics.visionInheritingScenes = visionInheriting.map((v) => v.sceneKey);
      return blockers.length === 0
        ? { ready: true, metrics, blockers, warnings }
        : no(blockers, metrics, warnings);
    }
    case 'launch.catalog': {
      const metrics = {
        activeProductCount: snapshot.activeProductCount,
        activeLevelCount: snapshot.activeLevelCount,
        activeStoreVisitCouponCount: snapshot.activeStoreVisitCouponCount,
      };
      const blockers: string[] = [];
      if (snapshot.activeProductCount === 0) {
        blockers.push('尚无上架商品（ACTIVE）：到「商品与服务」上架至少 1 个商品');
      }
      if (snapshot.activeLevelCount === 0) {
        blockers.push('尚无启用中的会员等级：到「积分与等级 → 会员等级」创建至少 1 个等级');
      }
      if (snapshot.activeStoreVisitCouponCount === 0) {
        blockers.push('尚无启用中的到店券模板（STORE_VISIT）：到「卡券中心 → 券模板管理」创建');
      }
      return blockers.length === 0 ? ok(metrics) : no(blockers, metrics);
    }
    case 'launch.welcome': {
      const warnings: string[] = [];
      if (!snapshot.welcomeTextConfigured) {
        warnings.push(
          '尚未自定义欢迎语（WELCOME_MESSAGE_TEXT），当前使用内置默认文案；可跳转「加好友欢迎语」预览与修改',
        );
      }
      const metrics = {
        welcomeCoverExists: snapshot.welcomeCoverExists,
        welcomeTextConfigured: snapshot.welcomeTextConfigured,
      };
      if (!snapshot.welcomeCoverExists) {
        return no(
          [
            '默认欢迎卡片封面不存在（uploads/images/default-card-cover.png）：确认 apps/api/assets/default-card-cover.png 随部署包发布后重启 API',
          ],
          metrics,
          warnings,
        );
      }
      return { ready: true, metrics, blockers: [], warnings };
    }
    case 'launch.staff_login': {
      const metrics = {
        staffAccountCount: snapshot.staffAccountCount,
        staffAccountWithWecomCount: snapshot.staffAccountWithWecomCount,
      };
      if (snapshot.staffAccountWithWecomCount > 0) return ok(metrics);
      const warnings: string[] = [];
      if (snapshot.staffAccountCount > 0) {
        warnings.push(
          '已有员工端账号但尚未回填企微 userid：员工用企微登录一次员工端（或换票带 qywxUserId）即自动回填',
        );
      } else {
        warnings.push('尚无员工端账号记录：员工首次用企微登录员工端后自动创建并回填');
      }
      return { ready: false, metrics, blockers: [], warnings };
    }
    case 'extra.kf': {
      const secret = val('WX_WORK_KF_SECRET');
      const token = val('WX_WORK_KF_TOKEN');
      const aes = val('WX_WORK_KF_ENCODING_AES_KEY');
      const metrics = {
        secretConfigured: !!secret,
        openKfidConfigured: !!val('WX_WORK_KF_OPEN_KFID'),
      };
      const warnings: string[] = [];
      if (!metrics.openKfidConfigured) {
        warnings.push('未配置 WX_WORK_KF_OPEN_KFID（可留空由回调动态发现，或指定默认客服账号）');
      }
      if (!secret && !token && !aes) {
        // 完全未配置：可选扩展保持 pending（不算 blocked）
        return { ready: false, metrics, blockers: [], warnings };
      }
      const missing: string[] = [];
      if (!secret) missing.push('微信客服 Secret（WX_WORK_KF_SECRET）');
      if (!token) missing.push('微信客服 Token（WX_WORK_KF_TOKEN）');
      if (!aes) missing.push('微信客服 EncodingAESKey（WX_WORK_KF_ENCODING_AES_KEY）');
      if (missing.length === 0) return ok(metrics);
      return no([`未完成微信客服接入：缺少 ${missing.join('、')}`], metrics, warnings);
    }
    case 'extra.embedding': {
      const boundId = val('EMBEDDING_LLM_CONFIG_ID');
      const cfg = snapshot.embeddingBoundConfig;
      const legacyCount = ['EMBEDDING_API_URL', 'EMBEDDING_API_KEY', 'EMBEDDING_MODEL'].filter(
        (k) => Boolean(val(k)),
      ).length;
      const metrics = {
        boundConfigId: boundId || null,
        boundConfigReady: !!(cfg?.enabled && cfg.apiUrl && cfg.apiKey),
        legacyConfiguredCount: legacyCount,
      };
      if (boundId) {
        if (cfg?.enabled && cfg.apiUrl && cfg.apiKey) {
          return ok(metrics);
        }
        return no(
          [
            '「向量接入」指向的 LlmConfig 已停用或缺少地址/密钥：请到「系统设置 → AI 与模型接入」修复或重新选择',
          ],
          metrics,
        );
      }
      if (legacyCount === 3) return ok(metrics);
      if (legacyCount > 0) {
        return no(
          [
            '历史 EMBEDDING_API_URL / API_KEY / MODEL 需三项同时配置；建议改为在 平台参数 → AI 参数 选择「向量接入」',
          ],
          metrics,
        );
      }
      return { ready: false, metrics, blockers: [], warnings: [] };
    }
    case 'extra.asr': {
      const boundId = val('ASR_LLM_CONFIG_ID');
      const cfg = snapshot.asrBoundConfig;
      const metrics = {
        boundConfigId: boundId || null,
        boundConfigReady: !!(cfg?.enabled && cfg.apiUrl && cfg.apiKey),
      };
      if (boundId && cfg?.enabled && cfg.apiUrl && cfg.apiKey) return ok(metrics);
      if (boundId) {
        return no(
          [
            '「ASR 接入」指向的 LlmConfig 已停用或缺少地址/密钥：请到「系统设置 → AI 与模型接入」修复或重新选择',
          ],
          metrics,
        );
      }
      return { ready: false, metrics, blockers: [], warnings: [] };
    }
    case 'extra.merchant_profit': {
      const enabled = val('PROFIT_SHARING_ENABLED') === 'true';
      const metrics = {
        profitSharingEnabled: enabled,
        profitSharingRuleCount: snapshot.profitSharingRuleCount,
      };
      const warnings: string[] = [];
      if (enabled && snapshot.profitSharingRuleCount === 0) {
        warnings.push('已开启三方分账但尚无启用的分账规则：到「资金与分账 → 分账规则」配置');
      }
      return enabled
        ? { ready: true, metrics, blockers: [], warnings }
        : { ready: false, metrics, blockers: [], warnings };
    }
    case 'extra.aibot': {
      const enabled = val('AIBOT_ENABLED') === 'true';
      const id = val('WX_WORK_AIBOT_ID');
      const secret = val('WX_WORK_AIBOT_SECRET');
      const metrics = { aibotEnabled: enabled, credentialsConfigured: !!(id && secret) };
      if (!enabled) return { ready: false, metrics, blockers: [], warnings: [] };
      if (!id || !secret) {
        return no(['已开启经营洞察机器人但缺少 WX_WORK_AIBOT_ID / WX_WORK_AIBOT_SECRET'], metrics);
      }
      return ok(metrics);
    }
    case 'extra.marketing_skin': {
      const enabled = val('SKIN_SOFT_TEST_ENABLED') === 'true';
      return {
        ready: enabled,
        metrics: { skinSoftTestEnabled: enabled, dailyLimit: val('SKIN_DAILY_LIMIT') || null },
        blockers: [],
        warnings: [],
      };
    }
    default:
      return { ready: false, metrics: {}, blockers: [], warnings: [] };
  }
}

// ============================================
// 汇总：状态合并 + DAG 锁定 + 阶段完成度 + 下一步
// ============================================

export interface EvaluateSetupInput {
  snapshot: SetupPassiveSnapshot;
  val: (key: string) => string;
  state: SetupWizardState;
  /** 当前 settingsVersion 下的探针缓存结果（来自 setup-probes 缓存） */
  probes: SetupProbeResult[];
  settingsVersion: number;
  now?: Date;
}

export function evaluateSetupStatus(input: EvaluateSetupInput): SetupStatusResult {
  const { snapshot, val, state, probes, settingsVersion } = input;
  const now = input.now ?? new Date();
  const confirmedMap = state.manualConfirmed ?? {};
  const skippedMap = state.skipped ?? {};

  const rawSteps = new Map<string, SetupStepResult>();

  for (const def of SETUP_STEPS) {
    const passive = deriveStepPassive(def.key, snapshot, val);
    const confirmation = confirmedMap[def.key];
    const skippedStamp = def.skippable ? skippedMap[def.key] : undefined;
    const stepProbeKeys = def.probes ?? [];
    const stepProbes = stepProbeKeys
      .map((key) => probes.find((p) => p.probeKey === key))
      .filter((p): p is SetupProbeResult => Boolean(p));

    let status: SetupStepStatus;
    let blockers = passive.ready ? [] : passive.blockers;
    const warnings = [...passive.warnings];

    if (skippedStamp) {
      status = 'skipped';
      blockers = [];
    } else if (def.manual) {
      if (confirmation) {
        status = 'ready';
        blockers = [];
      } else {
        status = 'manual_pending';
        blockers = ['请完成人工核对清单后勾选确认'];
      }
    } else if (!passive.ready) {
      // 有 blocker = blocked；仅「未配置且无硬阻塞」= pending（可选扩展常用）
      status = passive.blockers.length > 0 ? 'blocked' : 'pending';
    } else if (stepProbes.some((p) => !p.ok)) {
      status = 'probe_failed';
      blockers = stepProbes
        .filter((p) => !p.ok)
        .map(
          (p) =>
            `${p.probeKey}${p.error?.code ? ` [${p.error.code}]` : ''}：${p.error?.message ?? p.summary}`,
        );
    } else {
      status = 'ready';
    }

    rawSteps.set(def.key, {
      key: def.key,
      stageKey: def.stage,
      title: def.title,
      summary: def.summary,
      status,
      required: def.required,
      manual: !!def.manual,
      skippable: !!def.skippable,
      dependsOn: [...def.dependsOn],
      locked: false,
      lockedBy: [],
      metrics: passive.metrics,
      blockers,
      warnings,
      manualConfirmed: !!confirmation,
      manualConfirmedAt: confirmation?.at ?? null,
      skipped: !!skippedStamp,
      skippedAt: skippedStamp?.at ?? null,
      probeResults: stepProbes,
    });
  }

  const stageMap = new Map<string, SetupStageResult>();
  const stageResults: SetupStageResult[] = [];

  for (const stageDef of SETUP_STAGES) {
    const stageStepDefs = SETUP_STEPS.filter((s) => s.stage === stageDef.key);
    const lockedByStages = stageDef.dependsOn
      .filter((depKey) => stageMap.get(depKey)?.status !== 'complete')
      .map((depKey) => getSetupStageDef(depKey)?.title ?? depKey);
    const stageLocked = lockedByStages.length > 0;

    let requiredDone = 0;
    let requiredTotal = 0;
    for (const def of stageStepDefs) {
      const step = rawSteps.get(def.key)!;
      const lockedBy = [...lockedByStages];
      if (!stageLocked) {
        for (const depKey of def.dependsOn) {
          const dep = rawSteps.get(depKey);
          if (dep && dep.status !== 'ready' && dep.status !== 'skipped') {
            const depLabel = getSetupStepDef(depKey)?.title ?? depKey;
            if (!lockedBy.includes(depLabel)) lockedBy.push(depLabel);
          }
        }
      }
      step.locked = lockedBy.length > 0;
      step.lockedBy = lockedBy;
      if (def.required) {
        requiredTotal++;
        if (step.status === 'ready' || step.status === 'skipped') requiredDone++;
      }
    }

    const stageSteps = stageStepDefs.map((d) => rawSteps.get(d.key)!);
    const requiredSteps = stageSteps.filter((s) => s.required);
    let status: SetupStageStatus;
    if (stageLocked) {
      status = 'locked';
    } else if (requiredSteps.length > 0) {
      if (requiredSteps.every((s) => s.status === 'ready' || s.status === 'skipped')) {
        status = 'complete';
      } else if (requiredSteps.some((s) => s.status === 'blocked')) {
        status = 'blocked';
      } else if (requiredSteps.some((s) => s.status === 'probe_failed')) {
        status = 'probe_failed';
      } else if (requiredSteps.some((s) => s.status === 'manual_pending')) {
        status = 'manual_pending';
      } else if (requiredSteps.some((s) => s.status === 'ready' || s.status === 'skipped')) {
        status = 'in_progress';
      } else {
        status = 'pending';
      }
    } else {
      // 可选扩展阶段：无必填步骤
      if (stageSteps.length > 0 && stageSteps.every((s) => s.status === 'skipped')) {
        status = 'skipped';
      } else if (
        stageSteps.length > 0 &&
        stageSteps.every((s) => s.status === 'ready' || s.status === 'skipped')
      ) {
        status = 'complete';
      } else if (stageSteps.some((s) => s.status === 'blocked')) {
        status = 'blocked';
      } else if (stageSteps.some((s) => s.status === 'probe_failed')) {
        status = 'probe_failed';
      } else if (stageSteps.some((s) => s.status === 'ready')) {
        status = 'in_progress';
      } else {
        status = 'pending';
      }
    }

    const stageResult: SetupStageResult = {
      key: stageDef.key,
      index: stageDef.index,
      title: stageDef.title,
      description: stageDef.description,
      core: stageDef.core,
      dependsOn: [...stageDef.dependsOn],
      status,
      locked: stageLocked,
      lockedBy: lockedByStages,
      requiredDone,
      requiredTotal,
      steps: stageSteps,
    };
    stageMap.set(stageDef.key, stageResult);
    stageResults.push(stageResult);
  }

  const steps = SETUP_STEPS.map((def) => rawSteps.get(def.key)!);
  const coreStages = stageResults.filter((s) => s.core);
  const coreStageCompleted = coreStages.filter((s) => s.status === 'complete').length;

  let nextStep: SetupNextStep | null = null;
  for (const stage of coreStages) {
    for (const step of stage.steps) {
      if (step.locked) continue;
      if (step.required && step.status !== 'ready' && step.status !== 'skipped') {
        nextStep = {
          key: step.key,
          title: step.title,
          stageKey: stage.key,
          stageTitle: stage.title,
        };
        break;
      }
    }
    if (nextStep) break;
  }

  return {
    checkedAt: now.toISOString(),
    settingsVersion,
    stages: stageResults,
    steps,
    coreStageTotal: SETUP_CORE_STAGE_TOTAL,
    coreStageCompleted,
    coreCompleted: coreStageCompleted === SETUP_CORE_STAGE_TOTAL,
    nextStep,
    completedAt: state.completedAt ?? null,
    completedById: state.completedById ?? null,
  };
}
