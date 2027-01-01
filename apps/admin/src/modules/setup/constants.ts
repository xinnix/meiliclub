import {
  isSuperAdminUser,
  type NavPermissionUser,
  type SetupStageStatus,
  type SetupStepDef,
  type SetupStepStatus,
} from '@meiliclub/shared';

/** 步骤/阶段状态展示元数据（图标在 SetupStatusIcon 中按 status 分支渲染） */
export const STEP_STATUS_META: Record<SetupStepStatus, { label: string; color: string }> = {
  ready: { label: '已完成', color: 'success' },
  pending: { label: '待配置', color: 'default' },
  blocked: { label: '有阻塞', color: 'error' },
  probe_failed: { label: '探测失败', color: 'warning' },
  manual_pending: { label: '待人工确认', color: 'processing' },
  skipped: { label: '已跳过', color: 'default' },
};

export const STAGE_STATUS_META: Record<SetupStageStatus, { label: string; color: string }> = {
  locked: { label: '未解锁', color: 'default' },
  complete: { label: '已完成', color: 'success' },
  blocked: { label: '有阻塞', color: 'error' },
  probe_failed: { label: '探测失败', color: 'warning' },
  manual_pending: { label: '待人工确认', color: 'processing' },
  in_progress: { label: '进行中', color: 'processing' },
  pending: { label: '待开始', color: 'default' },
  skipped: { label: '已跳过', color: 'default' },
};

/** 主动探针中文名 */
export const SETUP_PROBE_LABELS: Record<string, string> = {
  'miniapp.token': '小程序 access_token 可用性',
  'wecom.org': '企微 gettoken + 根部门部门数',
  'itemcode.probe': '中台验签与时钟偏移（≤60s）',
  'itemcode.scopes': '14 项开放通道 scope 探活',
  'itemcode.dict': '中台 dealers 字典非空',
  'ai.models': 'LLM 模型列表（/models）',
  'ai.chat': 'LLM 最小对话冒烟',
  'org.livecode_preflight': '门店活码批量预检',
};

export const getProbeLabel = (probeKey: string): string => SETUP_PROBE_LABELS[probeKey] ?? probeKey;

/** 后端 metrics 字段中文标签 */
export const SETUP_METRIC_LABELS: Record<string, string> = {
  databaseOk: '数据库连通',
  databaseMessage: '数据库详情',
  redisOk: 'Redis 连通',
  redisMessage: 'Redis 详情',
  superAdminCount: '超管数量',
  apiUrl: '公网 API 地址',
  appId: 'AppID',
  secretConfigured: 'AppSecret 已配置',
  corpId: '企微 CorpID',
  staffDeptId: '员工根部门 ID',
  brandId: '品牌 ID',
  dealerCount: '经销商数',
  storesFromDealerCount: '门店数（来自经销商字典）',
  storeTotalCount: '门店总数（未删除）',
  wecomDeptCount: '企微部门数',
  employeeActiveCount: '在职员工数',
  employeeWithPhoneCount: '有手机号员工数',
  storeStaffCount: '美容师数',
  storeStaffWithStoreCount: '已归属门店的美容师数',
  storeStaffPairedCount: '已配对美容师数',
  storeStaffWithPersonExtIdCount: '已回填 personExtId 的美容师数',
  storeStaffWithWecomUseridCount: '已回填 wecomUserid 的美容师数',
  storeExternalIdCoveragePct: '门店 externalId 覆盖率(%)',
  storeStaffStoreRatePct: '美容师归属门店率(%)',
  personExtIdRatePct: 'personExtId 回填率(%)',
  wecomUseridRatePct: 'wecomUserid 回填率(%)',
  reconcileAt: '最近人员主映射对账时间',
  scanned: '对账扫描行数',
  filled: '对账补空行数',
  manualCount: '人工清单条数',
  conflict: '冲突条数',
  revision: '已应用 org.projection revision',
  appliedAt: '最近收到 org.projection 时间',
  full: 'org.projection 是否全量',
  mappedDeptCount: '已映射部门数',
  activeStoreCount: '启用门店数',
  credentialReady: '企微凭据就绪',
  toCreateCount: '待生成活码门店数',
  boundCount: '已绑定活码门店数',
  missingTotal: '缺员工门店数',
  missingNoMapping: '未映射部门门店数',
  missingMappedNoEmployee: '映射了但无员工门店数',
  activeAreaCodeCount: '启用区域码数',
  globalAreaCodeCount: '全局码数',
  lastMonoEventAt: '最近收到中台事件',
  lastStaffExchangeAt: '最近员工票换会话',
  lastWecomSessionAt: '最近企微 session 请求',
  defaultConfigEnabled: '默认接入已启用',
  defaultConfigId: '默认接入配置 ID',
  defaultConfigName: '默认接入配置名',
  defaultConfigHost: '默认接入地址',
  legacyConfiguredCount: '历史全局配置项数',
  boundConfigReady: '场景绑定配置可用',
  boundConfigId: '场景绑定配置 ID',
  activeProductCount: '上架商品数',
  activeLevelCount: '启用会员等级数',
  activeStoreVisitCouponCount: '到店券模板数',
  welcomeCoverExists: '默认封面文件存在',
  welcomeTextConfigured: '欢迎语文案已配置',
  staffAccountCount: '员工账号数',
  staffAccountWithWecomCount: '已绑定企微员工数',
  profitSharingEnabled: '分账总开关',
  profitSharingRuleCount: '分账规则数',
  skinSoftTestEnabled: '测肤总闸',
  dailyLimit: '每日测肤限额',
  openKfidConfigured: '客服 OpenKFID 已配置',
  thresholdPct: '覆盖率阈值(%)',
  privateKeyOk: '私钥解析通过',
  privateKeyConfigured: '私钥已配置',
  privateKeyMessage: '私钥校验说明',
  missingEmployees: '缺员工门店明细',
  reason: '原因',
  storeName: '门店',
  deptNames: '部门',
};

export const getMetricLabel = (key: string): string => SETUP_METRIC_LABELS[key] ?? key;

const RATIO_KEYS = new Set(['phoneCoverage', 'mappingRatio', 'pairingRate']);
const TIME_KEYS = new Set([
  'lastMonoEventAt',
  'lastStaffExchangeAt',
  'lastWecomSessionAt',
  'checkedAt',
  'reconcileAt',
  'appliedAt',
]);

export const formatDateTime = (value: string | number | Date | null | undefined): string => {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

/** 指标值展示：布尔/时间/比率/数组统一成可读文本 */
export const formatMetricValue = (key: string, value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'number') {
    if (RATIO_KEYS.has(key)) return `${Math.round(value * 100)}%`;
    return String(value);
  }
  if (Array.isArray(value)) return `${value.length} 项`;
  const s = String(value);
  if (TIME_KEYS.has(key)) return formatDateTime(s);
  return s;
};

/** 页面内直填字段涉及的分组规格（wepay / wepay_sp 整组交给支付分段按模式裁剪） */
export interface SetupFieldGroupSpec {
  groupKey: string;
  fieldKeys?: string[];
  /** 支付分组：按 WX_PAY_MODE 裁剪分段 */
  payment?: boolean;
}

export const stepFieldGroups = (step: SetupStepDef): SetupFieldGroupSpec[] => {
  const fields = step.fields ?? [];
  if (fields.length === 0) return [];
  const order: string[] = [];
  const byGroup = new Map<string, string[]>();
  for (const f of fields) {
    if (!byGroup.has(f.group)) {
      byGroup.set(f.group, []);
      order.push(f.group);
    }
    byGroup.get(f.group)!.push(f.key);
  }
  return order.map((groupKey) => {
    if (groupKey === 'wepay' || groupKey === 'wepay_sp') {
      return { groupKey, payment: true };
    }
    const fieldKeys = [...byGroup.get(groupKey)!];
    if (groupKey === 'base' && !fieldKeys.includes('SERVER_URL')) fieldKeys.push('SERVER_URL');
    return { groupKey, fieldKeys };
  });
};

export type SetupAuthUser = NavPermissionUser | null | undefined;

export const hasSetupPermission = (user: SetupAuthUser, permission: string): boolean =>
  isSuperAdminUser(user) || (user?.permissions ?? []).includes(permission);

export const setupGroupUpdatePermission = (domain: string): string => `setting:${domain}:update`;
export const setupGroupReadPermission = (domain: string): string => `setting:${domain}:read`;
