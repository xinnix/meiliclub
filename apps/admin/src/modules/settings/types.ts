import type { SettingDomain, SettingFieldView } from '@meiliclub/shared';

/** 后端返回的一个配置分组（元信息 + 字段视图） */
export interface GroupState {
  key: string;
  label: string;
  description: string;
  /** 配置域（权限维度 setting:<domain>:*），驱动 Tab 内分组归属 */
  domain: SettingDomain;
  /** 参数性质：system=部署配置 / business=运营配置（体检页分区维度，与本页 Tab 正交） */
  kind: 'system' | 'business';
  guideLabel?: string;
  guideUrl?: string;
  fields: SettingFieldView[];
}

/** 用户编辑中的值（key → 输入内容；secret 输入框不回填已有明文） */
export type Edits = Record<string, string>;

/** 同一后端分组内的前端展示分段（仅影响渲染，保存仍按整组提交） */
export interface SettingSection {
  title: string;
  description?: string;
  fieldKeys: string[];
  /** 默认折叠（高级项等次要配置） */
  collapsed?: boolean;
  /** 分段级提示（如分账模式说明） */
  notice?: string;
  /** 当前模式下必填的字段 key（渲染必填标识 + 用于配置概览待补清单） */
  requiredKeys?: string[];
}

/** 分组配置完成度 → antd Badge status */
export const groupConfigStatus = (group: GroupState): 'success' | 'warning' | 'error' => {
  const total = group.fields.filter((f) => !f.derivedOnly).length;
  const configured = group.fields.filter((f) => f.isSet && !f.derivedOnly).length;
  if (configured === total) return 'success';
  return configured > 0 ? 'warning' : 'error';
};
