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
export type NotifyRecipientType = 'STAFF' | 'USER' | 'ADMIN';
export type NotifyBizType =
  | 'STAFF.BEAUTICIAN_BOUND'
  | 'STAFF.BEAUTICIAN_SWITCH_SKIPPED'
  | 'STAFF.PROFIT_SHARING_RECORDED'
  | 'ACQUISITION.QUOTA_ALERT'
  | 'ACQUISITION.LINK_ALERT';

/** 员工端 staffapp 默认 AppID（mono staffapp 小程序） */
export const STAFF_MINIAPP_APPID_DEFAULT = 'wx379969ae538733fc';

/** 员工端顾客详情页（接受 id=<meiliclub User.id>，见 staffapp/pages/customer/detail.vue） */
export const STAFF_CUSTOMER_DETAIL_PAGE = 'pages/customer/detail';

export function buildStaffCustomerDetailPage(customerId: string): string {
  return `${STAFF_CUSTOMER_DETAIL_PAGE}?id=${encodeURIComponent(customerId)}`;
}

/** 员工端分账详情页（接受 id=<ProfitSharingLedger.id>，契约与 mono staffapp 详情页对齐） */
export const STAFF_PROFIT_SHARING_DETAIL_PAGE = 'pages/settlement/detail';

/** 分账通知角色（员工端按 `as` 参数定位当前身份，与 staffapp 同源） */
export const PROFIT_SHARING_NOTIFY_ROLES = ['DEALER', 'STORE', 'BEAUTICIAN'] as const;
export type ProfitSharingNotifyRole = (typeof PROFIT_SHARING_NOTIFY_ROLES)[number];

function isProfitSharingNotifyRole(value: string): value is ProfitSharingNotifyRole {
  return (PROFIT_SHARING_NOTIFY_ROLES as readonly string[]).includes(value);
}

export function buildStaffProfitSharingDetailPage(ledgerId: string, role?: string): string {
  const base = `${STAFF_PROFIT_SHARING_DETAIL_PAGE}?id=${encodeURIComponent(ledgerId)}`;
  return role && isProfitSharingNotifyRole(role) ? `${base}&as=${role}` : base;
}

const PROFIT_SHARING_ROLE_LABELS: Record<string, string> = {
  DEALER: '经销商',
  STORE: '门店',
  BEAUTICIAN: '美容师',
};

const PROFIT_SHARING_STATUS_LABELS: Record<string, string> = {
  PENDING: '待结算',
  SETTLED_OFFLINE: '已线下结算',
  VOID: '已作废',
};

export interface StaffCardTemplate {
  title: string;
  body: string;
  appid: string;
  page: string;
  /** 卡片来源图标/头像（72×72，需公网 https 图；缺省不传） */
  avatarUrl?: string;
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
      const avatarUrl =
        typeof vars.customerAvatarUrl === 'string' ? vars.customerAvatarUrl.trim() : '';
      return {
        title: '新顾客绑定',
        body: storeName
          ? `顾客「${nickname}」已绑定为您的新顾客（${storeName}）`
          : `顾客「${nickname}」已绑定为您的新顾客`,
        appid: resolveStaffMiniAppId(settings),
        page: buildStaffCustomerDetailPage(customerId),
        ...(avatarUrl ? { avatarUrl } : {}),
      };
    },
  },
  'STAFF.BEAUTICIAN_SWITCH_SKIPPED': {
    bizType: 'STAFF.BEAUTICIAN_SWITCH_SKIPPED',
    channel: 'WECOM_APP',
    recipientType: 'STAFF',
    enabledSettingKey: 'NOTIFY_BEAUTICIAN_SWITCH_SKIPPED_ENABLED',
    buildCard({ vars, settings }) {
      const rawNickname =
        typeof vars.customerNickname === 'string' ? vars.customerNickname.trim() : '';
      const nickname = rawNickname || '顾客';
      const previousStoreName =
        typeof vars.previousStoreName === 'string' ? vars.previousStoreName.trim() : '';
      const previousStoreStaffName =
        typeof vars.previousStoreStaffName === 'string' ? vars.previousStoreStaffName.trim() : '';
      const customerId = typeof vars.customerId === 'string' ? vars.customerId : '';
      const avatarUrl =
        typeof vars.customerAvatarUrl === 'string' ? vars.customerAvatarUrl.trim() : '';
      const keptNames = [previousStoreName, previousStoreStaffName].filter(Boolean).join(' / ');
      const keptText = keptNames ? `保持为【${keptNames}】` : '保持不变';
      return {
        title: '顾客绑定未切换',
        body: `顾客「${nickname}」扫码添加了你，但该顾客 12 个月内换绑次数已用完（2 次），绑定门店与美容师${keptText}，本次未切换到你的名下；建议引导顾客联系客服或由后台处理。`,
        appid: resolveStaffMiniAppId(settings),
        page: buildStaffCustomerDetailPage(customerId),
        ...(avatarUrl ? { avatarUrl } : {}),
      };
    },
  },
  'STAFF.PROFIT_SHARING_RECORDED': {
    bizType: 'STAFF.PROFIT_SHARING_RECORDED',
    channel: 'WECOM_APP',
    recipientType: 'STAFF',
    enabledSettingKey: 'NOTIFY_PROFIT_SHARING_ENABLED',
    buildCard({ vars, settings }) {
      const ledgerId = typeof vars.ledgerId === 'string' ? vars.ledgerId : '';
      const orderNo = typeof vars.orderNo === 'string' ? vars.orderNo : '';
      const role = typeof vars.role === 'string' ? vars.role : '';
      const status = typeof vars.status === 'string' ? vars.status : '';
      const rawAmount =
        typeof vars.amountFen === 'number' ? vars.amountFen : Number(vars.amountFen);
      const amountFen = Number.isFinite(rawAmount) ? rawAmount : 0;
      const roleLabel = PROFIT_SHARING_ROLE_LABELS[role] ?? role;
      const statusLabel = PROFIT_SHARING_STATUS_LABELS[status] ?? status;
      const meta = [roleLabel, statusLabel].filter(Boolean).join(' · ');
      return {
        title: '分账已记账',
        body: `订单 ${orderNo} 分账已记账，您分得 ¥${(amountFen / 100).toFixed(2)}${meta ? `（${meta}）` : ''}`,
        appid: resolveStaffMiniAppId(settings),
        page: buildStaffProfitSharingDetailPage(ledgerId, role),
      };
    },
  },
  'ACQUISITION.QUOTA_ALERT': {
    bizType: 'ACQUISITION.QUOTA_ALERT',
    channel: 'WECOM_APP',
    recipientType: 'STAFF',
    enabledSettingKey: 'NOTIFY_ACQUISITION_QUOTA_ENABLED',
    buildCard({ vars, settings }) {
      return {
        title: typeof vars.title === 'string' && vars.title ? vars.title : '获客助手额度告警',
        body: typeof vars.body === 'string' ? vars.body : '',
        appid: resolveStaffMiniAppId(settings),
        page: 'pages/index/today',
      };
    },
  },
  'ACQUISITION.LINK_ALERT': {
    bizType: 'ACQUISITION.LINK_ALERT',
    channel: 'WECOM_APP',
    recipientType: 'STAFF',
    enabledSettingKey: 'NOTIFY_ACQUISITION_LINK_ENABLED',
    buildCard({ vars, settings }) {
      return {
        title: typeof vars.title === 'string' && vars.title ? vars.title : '获客链接告警',
        body: typeof vars.body === 'string' ? vars.body : '',
        appid: resolveStaffMiniAppId(settings),
        page: 'pages/index/today',
      };
    },
  },
};

export function getNotifyRule(bizType: string): NotifyRuleDef | undefined {
  return NOTIFY_RULES[bizType as NotifyBizType];
}
