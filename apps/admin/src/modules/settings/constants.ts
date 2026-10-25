import {
  AppstoreOutlined,
  CustomerServiceOutlined,
  RobotOutlined,
  SettingOutlined,
  ToolOutlined,
  WechatOutlined,
} from '@ant-design/icons';

/** 平台参数子页 Tab（key 同时是路由段 /settings/:key） */
export const SETTINGS_TAB_ITEMS = [
  { key: 'overview', label: '配置总览', icon: AppstoreOutlined },
  { key: 'base', label: '基础与存储', icon: SettingOutlined },
  { key: 'wechat', label: '微信生态', icon: WechatOutlined },
  { key: 'kf', label: '微信客服', icon: CustomerServiceOutlined },
  { key: 'ai', label: 'AI 能力', icon: RobotOutlined },
  { key: 'business', label: '业务规则', icon: ToolOutlined },
] as const;

/** 各子页包含的平台参数分组 key（与后端 settings-catalog 分组一一对应，不拆组） */
export const TAB_GROUPS: Record<string, string[]> = {
  base: ['base', 'storage'],
  wechat: ['miniapp', 'wepay', 'wecom', 'sidebar'],
  kf: ['kf'],
  // aibot（企微智能机器人经营洞察）与 LLM/场景人设同属 AI 能力
  ai: ['llm', 'embedding', 'industry', 'aibot'],
  // content/campaign 此前漏登记，导致这两组参数在页面上无处可配
  business: ['points', 'lifecycle', 'profile', 'content', 'campaign'],
};
