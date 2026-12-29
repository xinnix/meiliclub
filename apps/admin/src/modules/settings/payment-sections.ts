import type { Edits, GroupState, SettingSection } from './types';

/** 支付接入模式 WX_PAY_MODE 的两个取值（默认 direct，与 shared catalog 一致） */
export type PaymentMode = 'direct' | 'partner';

/** 支付页涉及的三个配置分组（wepay / wepay_sp / profit_sharing，均属 payment 域） */
export type PaymentGroupKey = 'wepay' | 'wepay_sp' | 'profit_sharing';

export type PaymentSectionScope = 'common' | PaymentMode | 'brand' | 'standard';

export interface PaymentSection extends SettingSection {
  /**
   * common 恒显；direct / partner 仅在表单当前 WX_PAY_MODE 为对应模式时渲染；
   * brand / standard 仅在 partner 模式且（不）开启连锁品牌分账时渲染。
   */
  scope: PaymentSectionScope;
  /** 普通服务商分账模式下的提示文案（关闭品牌分账时展示） */
  noticeStandard?: string;
  /** 连锁品牌分账模式下的提示文案（开启品牌分账时展示） */
  noticeBrand?: string;
}

const STANDARD_SHARING_NOTICE =
  '普通服务商分账（WX_PAY_BRAND_SHARING_ENABLED=false）：请在微信支付服务商平台开通「服务商分账」并邀请子商户授权，子商户需在商户平台开通分账；单笔分账上限以子商户商户平台「分账授权」为准（通常 30%）。';

const BRAND_SHARING_NOTICE =
  '连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）：WX_PAY_SUB_MCH_ID 即品牌主商户号（brand_mchid），需完成连锁品牌工具箱认证；门店加入品牌后免加接收方；品牌认证后分账上限最高可申请 50%。';

const BRAND_NAME_SECTION_NOTICE =
  '开启连锁品牌分账后必填：品牌（服务商）商户全称须与微信登记全称一致，用于品牌分账接收方 / 请求分账；WX_PAY_SUB_MCH_ID 此时为品牌主商户号（brand_mchid）。';

/**
 * 支付设置：同一后端分组内按配置块展示（保存仍按整组提交）。
 * 分区：
 *   A 接入模式与凭据：模式/AppID + 直连或服务商凭据
 *   B 分账模式：连锁品牌分账开关 + 分账引擎参数
 *   E 分账手续费：分账手续费率（公共分区，direct / partner 均可见）
 *   C 特约商户进件（仅 partner）
 *   D 回调地址与高级
 * 每组的 fieldKeys 必须与 shared SETTING_GROUPS 中该组字段一一对应（由单测守护）。
 */
export const PAYMENT_GROUP_SECTIONS: Record<PaymentGroupKey, PaymentSection[]> = {
  wepay: [
    {
      title: 'A 接入模式与凭据',
      description: '两种模式公共配置；接入模式切换后下方对应凭据参数块即时显示/隐藏（已填值保留）',
      scope: 'common',
      fieldKeys: ['WX_PAY_MODE', 'WX_PAY_APP_ID'],
      requiredKeys: ['WX_PAY_MODE', 'WX_PAY_APP_ID'],
    },
    {
      title: 'A 直连模式凭据（direct）',
      description:
        '仅 WX_PAY_MODE=direct 时显示与生效；partner 模式复用「微信支付（服务商）」组的 WX_PAY_SP_* 凭据',
      scope: 'direct',
      fieldKeys: [
        'WX_PAY_MCH_ID',
        'WX_PAY_API_KEY',
        'WX_PAY_SERIAL_NO',
        'WX_PAY_PRIVATE_KEY_PEM',
        'WX_PAY_PUBLIC_KEY_ID',
        'WX_PAY_PUBLIC_KEY_PEM',
      ],
      requiredKeys: ['WX_PAY_MCH_ID', 'WX_PAY_API_KEY', 'WX_PAY_SERIAL_NO', 'WX_PAY_PUBLIC_KEY_ID'],
    },
    {
      title: 'A 服务商收款参数（partner）',
      description: '仅 WX_PAY_MODE=partner 时显示与生效；服务商凭据见下方「微信支付（服务商）」组',
      scope: 'partner',
      fieldKeys: ['WX_PAY_SUB_MCH_ID', 'WX_PAY_SUB_APP_ID'],
      requiredKeys: ['WX_PAY_SUB_MCH_ID'],
    },
    {
      title: 'B 分账模式',
      description: '仅 WX_PAY_MODE=partner 生效；开关控制普通服务商分账与连锁品牌分账 API 族',
      scope: 'partner',
      fieldKeys: ['WX_PAY_BRAND_SHARING_ENABLED'],
      noticeStandard: STANDARD_SHARING_NOTICE,
      noticeBrand: BRAND_SHARING_NOTICE,
    },
    {
      title: 'E 分账手续费',
      description:
        '分账记账手续费率（bps）：60 = 0.6%，0 = 不收手续费；三条分账流程（含到店券单）均按算账基数扣费后再分配，direct / partner 两种支付模式均生效',
      scope: 'common',
      fieldKeys: ['PROFIT_SHARING_FEE_BPS'],
    },
    {
      title: 'D 回调地址（自动生成）',
      description: '公共配置：由「基础与存储」页的公网 API 地址自动派生，两种模式通用',
      scope: 'common',
      fieldKeys: ['WX_PAY_NOTIFY_URL', 'WX_PAY_REFUND_NOTIFY_URL'],
    },
    {
      title: 'D 高级与兼容',
      description: '公共配置：仅兼容旧部署或调试用；粘贴 PEM 内容时路径项忽略',
      scope: 'common',
      collapsed: true,
      fieldKeys: ['WX_PAY_PRIVATE_KEY_PATH', 'WX_PAY_PUBLIC_KEY_PATH', 'WX_PAY_SANDBOX'],
    },
  ],
  wepay_sp: [
    {
      title: 'A 服务商凭据（partner）',
      description: 'WX_PAY_MODE=partner 时支付/退款/回调验签与分账直接复用本段凭据',
      scope: 'partner',
      fieldKeys: [
        'WX_PAY_SP_MCH_ID',
        'WX_PAY_SP_API_KEY',
        'WX_PAY_SP_SERIAL_NO',
        'WX_PAY_SP_PRIVATE_KEY_PEM',
        'WX_PAY_SP_PUBLIC_KEY_ID',
        'WX_PAY_SP_PUBLIC_KEY_PEM',
      ],
      requiredKeys: [
        'WX_PAY_SP_MCH_ID',
        'WX_PAY_SP_API_KEY',
        'WX_PAY_SP_SERIAL_NO',
        'WX_PAY_SP_PUBLIC_KEY_ID',
      ],
    },
    {
      title: 'A 服务商凭据高级（兼容）',
      description: '仅兼容旧部署或调试用；粘贴 PEM 内容时路径项忽略',
      scope: 'partner',
      collapsed: true,
      fieldKeys: ['WX_PAY_SP_PRIVATE_KEY_PATH', 'WX_PAY_SP_PUBLIC_KEY_PATH'],
    },
    {
      title: 'B 连锁品牌分账：品牌（服务商）商户全称',
      description: '仅开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）时显示且必填',
      scope: 'brand',
      fieldKeys: ['WX_PAY_SP_BRAND_MCH_NAME'],
      requiredKeys: ['WX_PAY_SP_BRAND_MCH_NAME'],
      noticeBrand: BRAND_NAME_SECTION_NOTICE,
    },
    {
      title: 'C 特约商户进件',
      description:
        '仅服务商模式使用：门店/经销商特约商户进件；普通服务商分账与连锁品牌分账共用同一进件表单，无额外字段',
      scope: 'partner',
      fieldKeys: ['MERCHANT_SETTLEMENT_ID', 'MERCHANT_QUALIFICATION_TYPE'],
    },
    {
      title: 'C 特约商户进件回调地址（自动生成）',
      description: '进件状态回调 URL（自动生成），仅服务商模式使用',
      scope: 'partner',
      fieldKeys: ['WX_PAY_SP_NOTIFY_URL'],
    },
  ],
  profit_sharing: [
    {
      title: 'B 分账引擎参数',
      description:
        '分账引擎总开关与同订单分账比例上限；PROFIT_SHARING_ENABLED=true 仅 partner 生效',
      scope: 'partner',
      fieldKeys: ['PROFIT_SHARING_ENABLED', 'PROFIT_SHARING_CAP_BPS'],
      noticeStandard:
        '普通服务商分账的实际上限以子商户商户平台「分账授权」为准（通常 30%）；此处 PROFIT_SHARING_CAP_BPS 可自定义，但超微信授权上限的请求会被微信拒绝。',
      noticeBrand:
        '连锁品牌分账默认上限 30%，品牌认证后可申请 50%；此处 PROFIT_SHARING_CAP_BPS 与规则校验共用。',
    },
    {
      title: 'B 分账引擎高级参数',
      description: '过售后期、重试、每日账单与自动执行策略',
      scope: 'partner',
      collapsed: true,
      fieldKeys: [
        'PROFIT_SHARING_AFTERSALE_DAYS',
        'PROFIT_SHARING_MAX_RETRY',
        'PROFIT_SHARING_BILL_ENABLED',
        'PROFIT_SHARING_AUTO_EXECUTE',
      ],
    },
  ],
};

/**
 * 表单当前生效的支付接入模式：用户本次编辑 > 已存值 > 默认值 direct。
 * 基于表单当前值即时响应，不看已保存值。
 */
export const resolvePaymentMode = (groups: GroupState[], edits: Edits): PaymentMode => {
  const wepay = groups.find((g) => g.key === 'wepay');
  const modeField = wepay?.fields.find((f) => f.key === 'WX_PAY_MODE');
  const effective = edits.WX_PAY_MODE ?? modeField?.value ?? modeField?.defaultValue ?? 'direct';
  return effective === 'partner' ? 'partner' : 'direct';
};

/** 表单当前生效的连锁品牌分账开关：用户本次编辑 > 已存值 > 默认值 false */
export const resolveBrandSharing = (groups: GroupState[], edits: Edits): boolean => {
  const wepay = groups.find((g) => g.key === 'wepay');
  const field = wepay?.fields.find((f) => f.key === 'WX_PAY_BRAND_SHARING_ENABLED');
  const effective =
    edits.WX_PAY_BRAND_SHARING_ENABLED ?? field?.value ?? field?.defaultValue ?? 'false';
  const normalized = String(effective).trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
};

const sectionMatches = (
  scope: PaymentSectionScope,
  mode: PaymentMode,
  brandSharing: boolean,
): boolean => {
  if (scope === 'common') return true;
  if (scope === 'direct') return mode === 'direct';
  if (scope === 'partner') return mode === 'partner';
  if (scope === 'brand') return mode === 'partner' && brandSharing;
  if (scope === 'standard') return mode === 'partner' && !brandSharing;
  return false;
};

/** 按当前模式与品牌分账开关裁剪渲染分段 */
export const visiblePaymentSections = (
  groupKey: PaymentGroupKey,
  mode: PaymentMode,
  brandSharing = false,
): SettingSection[] =>
  PAYMENT_GROUP_SECTIONS[groupKey]
    .filter((section) => sectionMatches(section.scope, mode, brandSharing))
    .map((section) => {
      const notice =
        section.noticeStandard || section.noticeBrand
          ? brandSharing
            ? section.noticeBrand
            : section.noticeStandard
          : undefined;
      return {
        title: section.title,
        description: section.description,
        fieldKeys: section.fieldKeys,
        ...(section.collapsed ? { collapsed: true } : {}),
        ...(section.requiredKeys ? { requiredKeys: section.requiredKeys } : {}),
        ...(notice ? { notice } : {}),
      };
    });

/**
 * 按品牌分账开关动态覆盖字段文案：
 *   - WX_PAY_SUB_MCH_ID：普通服务商分账 = 收款子商户号（sub_mchid）；
 *     连锁品牌分账 = 品牌主商户号（brand_mchid）；
 *   - WX_PAY_SP_BRAND_MCH_NAME：brand 模式下提示必填。
 */
export const applyPaymentFieldCopy = (group: GroupState, brandSharing: boolean): GroupState => ({
  ...group,
  fields: group.fields.map((f) => {
    if (f.key === 'WX_PAY_SUB_MCH_ID') {
      return brandSharing
        ? {
            ...f,
            label: '品牌主商户号（brand_mchid，partner 必填）',
            help: '开启连锁品牌分账后，WX_PAY_SUB_MCH_ID 即品牌主商户号（brand_mchid）：同时是品牌分账请求的 brand_mchid，也是品牌收款/未命中规则/回落时的收款方；分账规则声明 STORE 且归属门店为独立主体时改由门店特约商户号收款。direct 模式留空',
          }
        : {
            ...f,
            label: '收款子商户号（sub_mchid，partner 必填）',
            help: '普通服务商分账模式下为收款子商户号（sub_mchid）：本品牌子公司在服务商下的单一下级收款子商户，普通服务商分账请求与添加接收方均以它为 sub_mchid，也是未命中规则/回落时的收款方；不支持路由门店独立收款。direct 模式留空',
          };
    }
    if (f.key === 'WX_PAY_SP_BRAND_MCH_NAME' && brandSharing) {
      return { ...f, label: '品牌（服务商）商户全称（必填）' };
    }
    return f;
  }),
});

/**
 * 保存前的前端校验（与后端 SettingsService 同口径）：
 *   - PROFIT_SHARING_ENABLED=true 必须 WX_PAY_MODE=partner；
 *   - partner + WX_PAY_BRAND_SHARING_ENABLED=true 时 WX_PAY_SUB_MCH_ID 与
 *     WX_PAY_SP_BRAND_MCH_NAME 必填。
 * 返回错误文案；通过返回 null。
 */
export const validatePaymentSave = (
  groupKey: string,
  groups: GroupState[],
  edits: Edits,
): string | null => {
  if (!['wepay', 'wepay_sp', 'profit_sharing'].includes(groupKey)) return null;
  const mode = resolvePaymentMode(groups, edits);
  const brandSharing = resolveBrandSharing(groups, edits);
  const ownGroup = groups.find((g) => g.key === groupKey);
  const ownKeys = new Set(ownGroup?.fields.map((f) => f.key) ?? []);
  /**
   * 与后端 setMany 同口径：只有本次保存分组内的 edits 会被提交，
   * 其他分组的字段取已存值（未保存的编辑不算，避免前端放行后后端拒绝）。
   */
  const effective = (key: string): string => {
    const fromField = (): string => {
      const field = groups.flatMap((g) => g.fields).find((f) => f.key === key);
      if (field?.isSecret) return field.isSet ? '******' : '';
      return String(field?.value ?? field?.defaultValue ?? '').trim();
    };
    if (ownGroup && !ownKeys.has(key)) return fromField();
    if (edits[key] !== undefined) return String(edits[key] ?? '').trim();
    return fromField();
  };
  const profitEnabled = effective('PROFIT_SHARING_ENABLED').toLowerCase() === 'true';
  if (profitEnabled && mode !== 'partner') {
    return 'PROFIT_SHARING_ENABLED=true 仅支持 WX_PAY_MODE=partner（服务商模式），请先将支付接入模式切换为 partner';
  }
  if (mode === 'partner' && brandSharing) {
    const missing: string[] = [];
    if (!effective('WX_PAY_SUB_MCH_ID')) missing.push('品牌主商户号（WX_PAY_SUB_MCH_ID）');
    if (!effective('WX_PAY_SP_BRAND_MCH_NAME')) {
      missing.push('品牌（服务商）商户全称（WX_PAY_SP_BRAND_MCH_NAME）');
    }
    if (missing.length > 0) {
      return `开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）时必填：${missing.join('、')}`;
    }
  }
  return null;
};

/** 当前模式/开关下的必填字段 key 清单（用于顶部配置概览「待补必填项」） */
export const requiredPaymentFieldKeys = (mode: PaymentMode, brandSharing: boolean): string[] => {
  const keys: string[] = [];
  for (const groupKey of ['wepay', 'wepay_sp', 'profit_sharing'] as const) {
    for (const section of visiblePaymentSections(groupKey, mode, brandSharing)) {
      if (section.requiredKeys) keys.push(...section.requiredKeys);
    }
  }
  return [...new Set(keys)];
};
