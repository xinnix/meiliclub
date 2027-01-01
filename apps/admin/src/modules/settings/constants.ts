import {
  AppstoreOutlined,
  ClearOutlined,
  DatabaseOutlined,
  PayCircleOutlined,
  QrcodeOutlined,
  RobotOutlined,
  SettingOutlined,
  WechatOutlined,
} from '@ant-design/icons';
import { type SettingDomain } from '@meiliclub/shared';

/**
 * 系统设置 6 Tab（Phase 1 收口）：
 * - overview：配置总览与系统体检（原 /system + 配置完成度总览）
 * - wechat：微信与企微（合并 channel + kf 两个配置域）
 * - payment：支付与分账参数（payment 配置域）
 * - ai：AI 与模型接入（ai 配置域 + 内嵌 LLM 模型接入列表）
 * - itemcode：一物一码对接（itemcode 配置域 + 内嵌同步探测与手动同步控制台）
 * - base：基础与业务规则（合并 base + rules 两个配置域）
 * - reset-data：数据重置（仅超管 + 服务端 DATA_RESET_ENABLED=true 时可用）
 */
export const SETTINGS_TAB_ITEMS = [
  {
    key: 'overview',
    label: '配置总览与系统体检',
    icon: AppstoreOutlined,
    domains: null,
    extraPermissions: ['system:read'],
  },
  {
    key: 'wechat',
    label: '微信与企微',
    icon: WechatOutlined,
    domains: ['channel', 'kf'],
    extraPermissions: [],
  },
  {
    key: 'payment',
    label: '支付与分账参数',
    icon: PayCircleOutlined,
    domains: ['payment'],
    extraPermissions: [],
  },
  {
    key: 'ai',
    label: 'AI 与模型接入',
    icon: RobotOutlined,
    domains: ['ai'],
    extraPermissions: ['llmconfig:read'],
  },
  {
    key: 'itemcode',
    label: '一物一码对接',
    icon: QrcodeOutlined,
    domains: ['itemcode'],
    extraPermissions: ['itemcode:read'],
  },
  {
    key: 'base',
    label: '基础与业务规则',
    icon: SettingOutlined,
    domains: ['base', 'rules'],
    extraPermissions: [],
  },
  {
    key: 'masterdata',
    label: '主数据托管模式',
    icon: DatabaseOutlined,
    domains: ['masterdata'],
    extraPermissions: [],
  },
  {
    key: 'reset-data',
    label: '数据重置',
    icon: ClearOutlined,
    domains: null,
    extraPermissions: ['system:reset'],
    superAdminOnly: true,
  },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  icon: typeof AppstoreOutlined;
  domains: readonly SettingDomain[] | null;
  extraPermissions: readonly string[];
  superAdminOnly?: boolean;
}>;

/** Tab 内配置域集合，供 Tab 内分组推导与 Tab 级权限裁剪（总览页无域） */
export const TAB_DOMAINS: Record<string, SettingDomain[]> = Object.fromEntries(
  SETTINGS_TAB_ITEMS.filter(({ domains }) => domains !== null).map(({ key, domains }) => [
    key,
    [...domains],
  ]),
);

/** 旧 Tab key → 新 key（历史书签兼容） */
export const LEGACY_TAB_REDIRECT: Record<string, string> = {
  kf: 'wechat',
  rules: 'base',
  business: 'base',
  system: 'overview',
};
