import {
  AppstoreOutlined,
  CustomerServiceOutlined,
  RobotOutlined,
  SettingOutlined,
  ToolOutlined,
  WechatOutlined,
} from '@ant-design/icons';

/**
 * 平台参数子页 Tab。
 *
 * 顺序按「改动频率 × 危险度」排：高频/低风险在前（客服策略、业务规则），
 * 低频/高风险（支付密钥、OSS）在后。
 *
 * `domain` 决定读写权限（setting:<domain>:read|update，见 shared settings-catalog）：
 * 客服主管只看得到「配置总览」「客服策略」，看不到支付密钥。
 */
export const SETTINGS_TAB_ITEMS = [
  { key: 'overview', label: '配置总览', icon: AppstoreOutlined, domain: null },
  { key: 'kf', label: '客服策略', icon: CustomerServiceOutlined, domain: 'kf' },
  { key: 'rules', label: '业务规则', icon: ToolOutlined, domain: 'rules' },
  { key: 'ai', label: 'AI 参数', icon: RobotOutlined, domain: 'ai' },
  { key: 'wechat', label: '微信生态', icon: WechatOutlined, domain: 'channel' },
  { key: 'base', label: '基础与存储', icon: SettingOutlined, domain: 'base' },
] as const;

/** 各子页包含的平台参数分组 key（与后端 settings-catalog 分组一一对应，不拆组） */
export const TAB_GROUPS: Record<string, string[]> = {
  kf: ['kf'],
  // points/lifecycle/profile/content/campaign/advisor 同属规则域
  rules: ['points', 'lifecycle', 'profile', 'content', 'campaign', 'advisor'],
  // aibot（企微智能机器人经营洞察）与 LLM/场景人设同属 AI 域
  ai: ['llm', 'embedding', 'industry', 'aibot'],
  wechat: ['miniapp', 'wepay', 'wecom', 'sidebar'],
  base: ['base', 'storage'],
};

/** 旧 Tab key → 新 key（历史书签兼容：/settings/business → /settings/rules） */
export const LEGACY_TAB_REDIRECT: Record<string, string> = {
  business: 'rules',
};
