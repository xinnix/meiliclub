import {
  AppstoreOutlined,
  CustomerServiceOutlined,
  PayCircleOutlined,
  QrcodeOutlined,
  RobotOutlined,
  SettingOutlined,
  ToolOutlined,
  WechatOutlined,
} from '@ant-design/icons';
import { type SettingDomain } from '@meiliclub/shared';

/**
 * 平台参数子页 Tab，按「生态/用途」分域 + 配置总览（默认落地页）：
 * - 配置总览：全部分组完成度与跳转入口（默认落地页）
 * - 业务规则：运营口径（积分/画像/群发/自动化开关…）
 * - AI 参数：模型选择与 AI 行为
 * - 微信生态：小程序/企微主应用/侧边栏的接入与凭据
 * - 支付设置：微信支付直连 / 服务商凭据与特约商户进件（2026-12-20 自微信生态拆出，payment 域）
 * - 客服接待：微信客服的接入凭据与接待策略/话术/合规/媒体回执（2026-12-06 自微信生态拆出）
 * - 一物一码：与罗丽芬一物一码中台的对接凭据与积分倍率（本仓定制）
 * - 基础与存储：公网地址、文件存储
 *
 * Tab ↔ 配置域映射是唯一手工维护点；Tab 内分组清单从 SETTING_GROUPS 按 domain
 * 单源推导（catalog 加组时按其 domain 自动落 Tab，禁止在此硬编码组 key）。
 * 注意：domain 是权限维度（setting:<domain>:read|update），与 catalog 的 kind
 * （系统/业务，体检页分区用）正交，本页不按 kind 分 Tab。
 */
export const SETTINGS_TAB_ITEMS = [
  { key: 'overview', label: '配置总览', icon: AppstoreOutlined, domains: null },
  { key: 'rules', label: '业务规则', icon: ToolOutlined, domains: ['rules'] },
  { key: 'ai', label: 'AI 参数', icon: RobotOutlined, domains: ['ai'] },
  { key: 'wechat', label: '微信生态', icon: WechatOutlined, domains: ['channel'] },
  // 支付设置 = payment 域：wepay（直连/服务商模式与直连凭据）+ wepay_sp（服务商凭据与进件）
  { key: 'payment', label: '支付设置', icon: PayCircleOutlined, domains: ['payment'] },
  // 客服接待 = kf 域：kf_access（接入凭据）+ kf_strategy/kf_reply/kf_compliance/kf_media（策略与话术）
  { key: 'kf', label: '客服接待', icon: CustomerServiceOutlined, domains: ['kf'] },
  // 一物一码中台独立成页：非微信生态的外部系统对接（2026-11-30 拍板）
  { key: 'itemcode', label: '一物一码', icon: QrcodeOutlined, domains: ['itemcode'] },
  { key: 'base', label: '基础与存储', icon: SettingOutlined, domains: ['base'] },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  icon: typeof AppstoreOutlined;
  domains: readonly SettingDomain[] | null;
}>;

/** Tab 内配置域集合，供 Tab 内分组推导与 Tab 级权限裁剪（总览页无域） */
export const TAB_DOMAINS: Record<string, SettingDomain[]> = Object.fromEntries(
  SETTINGS_TAB_ITEMS.filter(({ domains }) => domains !== null).map(({ key, domains }) => [
    key,
    [...domains],
  ]),
);

/** 旧 Tab key → 新 key（历史书签兼容：/settings/business → /settings/rules；系统/业务两 Tab 试验期的路径归位） */
export const LEGACY_TAB_REDIRECT: Record<string, string> = {
  business: 'rules',
  system: 'overview',
};
