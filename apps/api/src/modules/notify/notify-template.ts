import type { SettingsService } from '../settings/settings.service';

// ============================================
// 通知模板注册表（2026-12-21 通知中心 P0）
//
// bizType → 开关 setting key / 渠道 / 接收人类型 / 卡片模板与落地页生成。
// 首期只注册一条：STAFF.BEAUTICIAN_BOUND（顾客企微加好友绑定美容师 → 该美容师收到
// 企微应用消息模板卡片，点击打开员工端 staffapp 顾客详情页）。
// 代码内注册表（非 DB 模板）：文案/落地页客户端与服务端同源，二期可编辑模板另议。
// ============================================

export type NotifyChannel = 'WECOM_APP';
export type NotifyRecipientType = 'STAFF' | 'USER';
export type NotifyBizType = 'STAFF.BEAUTICIAN_BOUND';

/** 员工端 staffapp 默认 AppID（mono staffapp 小程序） */
export const STAFF_MINIAPP_APPID_DEFAULT = 'wx379969ae538733fc';

/** 员工端顾客详情页（接受 id=<meiliclub User.id>，见 staffapp/pages/customer/detail.vue） */
export const STAFF_CUSTOMER_DETAIL_PAGE = 'pages/customer/detail';

export function buildStaffCustomerDetailPage(customerId: string): string {
  return `${STAFF_CUSTOMER_DETAIL_PAGE}?id=${encodeURIComponent(customerId)}`;
}

export interface StaffCardTemplate {
  title: string;
  body: string;
  appid: string;
  page: string;
}

export interface NotifyCardContext {
  vars: Record<string, unknown>;
  settings: SettingsService;
}

export interface NotifyRuleDef {
  bizType: NotifyBizType;
  channel: NotifyChannel;
  recipientType: NotifyRecipientType;
  /** 开关 setting key（未设置/空值视为开启，仅显式 'false' 关闭） */
  enabledSettingKey: string;
  buildCard(ctx: NotifyCardContext): StaffCardTemplate;
}

/** 开关读取：缺省 true，仅显式 'false' 关闭 */
export function resolveNotifyEnabled(settings: SettingsService, key: string): boolean {
  const raw = settings.get(key);
  if (raw === undefined || raw === '') return true;
  return raw !== 'false';
}

/** 员工端小程序 AppID：平台参数 NOTIFY_STAFF_MINIAPP_APPID，缺省 wx379969ae538733fc */
export function resolveStaffMiniAppId(settings: SettingsService): string {
  return settings.get('NOTIFY_STAFF_MINIAPP_APPID')?.trim() || STAFF_MINIAPP_APPID_DEFAULT;
}

export const NOTIFY_RULES: Record<NotifyBizType, NotifyRuleDef> = {
  'STAFF.BEAUTICIAN_BOUND': {
    bizType: 'STAFF.BEAUTICIAN_BOUND',
    channel: 'WECOM_APP',
    recipientType: 'STAFF',
    enabledSettingKey: 'NOTIFY_BEAUTICIAN_BOUND_ENABLED',
    buildCard({ vars, settings }) {
      const rawNickname =
        typeof vars.customerNickname === 'string' ? vars.customerNickname.trim() : '';
      const nickname = rawNickname || '新顾客';
      const storeName = typeof vars.storeName === 'string' ? vars.storeName.trim() : '';
      const customerId = typeof vars.customerId === 'string' ? vars.customerId : '';
      return {
        title: '新顾客绑定',
        body: storeName
          ? `顾客「${nickname}」已绑定为您的新顾客（${storeName}）`
          : `顾客「${nickname}」已绑定为您的新顾客`,
        appid: resolveStaffMiniAppId(settings),
        page: buildStaffCustomerDetailPage(customerId),
      };
    },
  },
};

export function getNotifyRule(bizType: string): NotifyRuleDef | undefined {
  return NOTIFY_RULES[bizType as NotifyBizType];
}
