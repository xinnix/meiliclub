import {
  AppstoreOutlined,
  RobotOutlined,
  SettingOutlined,
  ToolOutlined,
  WechatOutlined,
} from '@ant-design/icons';

/**
 * 平台参数子页 Tab。
 *
 * 顺序按「改动频率 × 危险度」排：高频/低风险在前（业务规则），
 * 低频/高风险（支付密钥、OSS）在后。
 *
 * `domain` 决定读写权限（setting:<domain>:read|update，见 shared settings-catalog）：
 * 技术只看得到「微信生态」「基础与存储」，运营看「业务规则」。
 * kf 域（微信客服接入与接待策略）已整组独立为 /kf/settings（客服与销售 → 客服设置）。
 */
export const SETTINGS_TAB_ITEMS = [
  { key: 'overview', label: '配置总览', icon: AppstoreOutlined, domain: null },
  { key: 'rules', label: '业务规则', icon: ToolOutlined, domain: 'rules' },
  { key: 'ai', label: 'AI 参数', icon: RobotOutlined, domain: 'ai' },
  { key: 'wechat', label: '微信生态', icon: WechatOutlined, domain: 'channel' },
  { key: 'base', label: '基础与存储', icon: SettingOutlined, domain: 'base' },
] as const;

/** 各子页包含的平台参数分组 key（kf 组独立在 /kf/settings，knowledge_import 归 AI 参数页） */
export const TAB_GROUPS: Record<string, string[]> = {
  // rules: points/lifecycle/profile/content/campaign/advisor 同属规则域
  rules: ['points', 'lifecycle', 'profile', 'content', 'campaign', 'advisor'],
  // aibot（企微智能机器人经营洞察）与 LLM/场景人设同属 AI 域
  ai: ['llm', 'embedding', 'knowledge_import', 'industry', 'aibot'],
  wechat: ['miniapp', 'wepay', 'wecom', 'sidebar'],
  base: ['base', 'storage'],
};

/** 旧 Tab key → 新 key（历史书签兼容：/settings/business → /settings/rules） */
export const LEGACY_TAB_REDIRECT: Record<string, string> = {
  business: 'rules',
};
