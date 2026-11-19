import { SettingOutlined, ToolOutlined } from '@ant-design/icons';
import { SETTING_GROUPS, type SettingKind } from '@wesale/shared';

/**
 * 平台参数子页 Tab，按参数性质（settings-catalog 的 kind）划分为两大页：
 * - 系统参数：接入凭据/地址类，一次配好不再改动（部署期配置）
 * - 业务参数：文案/开关/阈值类，随业务口径调整（运营期配置）
 *
 * Tab 内分组清单与配置域从 SETTING_GROUPS 单源推导（按 kind 过滤），
 * catalog 加组/拆组时自动跟随，禁止在此硬编码组 key。
 */
export const SETTINGS_TAB_ITEMS = [
  { key: 'system', label: '系统参数', icon: SettingOutlined, kind: 'system' },
  { key: 'business', label: '业务参数', icon: ToolOutlined, kind: 'business' },
] as const satisfies ReadonlyArray<{
  key: string;
  label: string;
  icon: typeof SettingOutlined;
  kind: SettingKind;
}>;

/** Tab 内配置域集合（该 kind 全部分组的 domain 去重），供 Tab 级权限裁剪 */
export const TAB_DOMAINS: Record<string, string[]> = Object.fromEntries(
  SETTINGS_TAB_ITEMS.map(({ key, kind }) => [
    key,
    Array.from(new Set(SETTING_GROUPS.filter((g) => g.kind === kind).map((g) => g.domain))),
  ]),
);
