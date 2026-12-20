import type { SettingSection } from './types';

/**
 * 支付设置：同一后端分组内按主题分段展示（保存仍按整组提交）。
 * 每组的 fieldKeys 必须与 shared SETTING_GROUPS 中该组字段一一对应（由单测守护）。
 */
export const PAYMENT_GROUP_SECTIONS: Record<'wepay' | 'wepay_sp', SettingSection[]> = {
  wepay: [
    {
      title: '接入模式与收款路由',
      description:
        'direct（直连）与 partner（服务商）二选一；WX_PAY_COLLECT_MODE 仅 partner 模式生效',
      fieldKeys: [
        'WX_PAY_MODE',
        'WX_PAY_COLLECT_MODE',
        'WX_PAY_APP_ID',
        'WX_PAY_SUB_MCH_ID',
        'WX_PAY_SUB_APP_ID',
      ],
    },
    {
      title: '直连商户凭据（direct）',
      description:
        '仅 WX_PAY_MODE=direct 时填写；partner 模式直接复用下方「服务商凭据」段的 WX_PAY_SP_*，无需重复填写',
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
      title: '回调地址（自动生成）',
      description: '由「基础与存储」页的公网 API 地址自动派生',
      fieldKeys: ['WX_PAY_NOTIFY_URL', 'WX_PAY_REFUND_NOTIFY_URL'],
    },
    {
      title: '高级与兼容',
      description: '仅兼容旧部署或调试用；粘贴 PEM 内容时路径项忽略',
      fieldKeys: ['WX_PAY_PRIVATE_KEY_PATH', 'WX_PAY_PUBLIC_KEY_PATH', 'WX_PAY_SANDBOX'],
    },
  ],
  wepay_sp: [
    {
      title: '服务商凭据',
      description: 'WX_PAY_MODE=partner 时支付/退款/回调验签直接复用本段凭据，无需重复填写直连凭据',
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
      title: '特约商户进件',
      description: '门店/经销商特约商户进件与连锁品牌分账参数',
      fieldKeys: [
        'WX_PAY_SP_BRAND_MCH_NAME',
        'MERCHANT_SETTLEMENT_ID',
        'MERCHANT_QUALIFICATION_TYPE',
      ],
    },
    {
      title: '回调地址',
      description: '进件状态回调 URL（自动生成）',
      fieldKeys: ['WX_PAY_SP_NOTIFY_URL'],
    },
  ],
};
