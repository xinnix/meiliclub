import type { Edits, GroupState, SettingSection } from './types';

/** 支付接入模式 WX_PAY_MODE 的两个取值（默认 direct，与 shared catalog 一致） */
export type PaymentMode = 'direct' | 'partner';

export type PaymentSectionScope = 'common' | PaymentMode;

export interface PaymentSection extends SettingSection {
  /** common 恒显；direct / partner 仅在表单当前 WX_PAY_MODE 为对应模式时渲染 */
  scope: PaymentSectionScope;
}

/**
 * 支付设置：同一后端分组内按配置块展示（保存仍按整组提交）。
 * 三块：公共模式设置（scope=common）常显；直连参数（direct）与服务商参数（partner）
 * 按表单当前 WX_PAY_MODE 互斥显示，隐藏只影响渲染、不清理 edits。
 * 每组的 fieldKeys 必须与 shared SETTING_GROUPS 中该组字段一一对应（由单测守护）。
 */
export const PAYMENT_GROUP_SECTIONS: Record<'wepay' | 'wepay_sp', PaymentSection[]> = {
  wepay: [
    {
      title: '模式设置',
      description:
        '公共配置，两种模式都需要；接入模式切换后下方对应参数块即时显示/隐藏（已填值保留）',
      scope: 'common',
      fieldKeys: ['WX_PAY_MODE', 'WX_PAY_APP_ID'],
    },
    {
      title: '直连模式参数（direct）',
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
    },
    {
      title: '服务商模式参数（partner）',
      description: '仅 WX_PAY_MODE=partner 时显示与生效；服务商凭据见下方「微信支付（服务商）」组',
      scope: 'partner',
      fieldKeys: ['WX_PAY_COLLECT_MODE', 'WX_PAY_SUB_MCH_ID', 'WX_PAY_SUB_APP_ID'],
    },
    {
      title: '回调地址（自动生成）',
      description: '公共配置：由「基础与存储」页的公网 API 地址自动派生，两种模式通用',
      scope: 'common',
      fieldKeys: ['WX_PAY_NOTIFY_URL', 'WX_PAY_REFUND_NOTIFY_URL'],
    },
    {
      title: '高级与兼容',
      description: '公共配置：仅兼容旧部署或调试用；粘贴 PEM 内容时路径项忽略',
      scope: 'common',
      fieldKeys: ['WX_PAY_PRIVATE_KEY_PATH', 'WX_PAY_PUBLIC_KEY_PATH', 'WX_PAY_SANDBOX'],
    },
  ],
  wepay_sp: [
    {
      title: '服务商模式参数：服务商凭据',
      description: 'WX_PAY_MODE=partner 时支付/退款/回调验签直接复用本段凭据',
      scope: 'partner',
      fieldKeys: [
        'WX_PAY_SP_MCH_ID',
        'WX_PAY_SP_API_KEY',
        'WX_PAY_SP_SERIAL_NO',
        'WX_PAY_SP_PRIVATE_KEY_PEM',
        'WX_PAY_SP_PUBLIC_KEY_ID',
        'WX_PAY_SP_PUBLIC_KEY_PEM',
        'WX_PAY_SP_PRIVATE_KEY_PATH',
        'WX_PAY_SP_PUBLIC_KEY_PATH',
      ],
    },
    {
      title: '服务商模式参数：特约商户进件',
      description: '仅服务商模式使用：门店/经销商特约商户进件与连锁品牌分账参数',
      scope: 'partner',
      fieldKeys: [
        'WX_PAY_SP_BRAND_MCH_NAME',
        'MERCHANT_SETTLEMENT_ID',
        'MERCHANT_QUALIFICATION_TYPE',
      ],
    },
    {
      title: '服务商模式参数：进件回调地址',
      description: '进件状态回调 URL（自动生成），仅服务商模式使用',
      scope: 'partner',
      fieldKeys: ['WX_PAY_SP_NOTIFY_URL'],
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

/** 按当前模式裁剪渲染分段：common 恒显，direct/partner 互斥 */
export const visiblePaymentSections = (
  groupKey: 'wepay' | 'wepay_sp',
  mode: PaymentMode,
): SettingSection[] =>
  PAYMENT_GROUP_SECTIONS[groupKey]
    .filter((section) => section.scope === 'common' || section.scope === mode)
    .map((section) => ({
      title: section.title,
      description: section.description,
      fieldKeys: section.fieldKeys,
    }));
