// StandardListPage 类型定义

import type { FormInstance } from 'antd/es/form/Form';
import type { ColumnType } from 'antd/es/table';
import type { ReactNode } from 'react';

/**
 * 搜索字段配置
 */
export interface SearchFieldConfig {
  field: string; // 搜索字段名
  placeholder?: string; // 占位符
  width?: number; // 搜索框宽度（默认250）
  debounce?: number; // 延迟时间（默认300ms）
}

/**
 * 筛选字段配置
 */
export interface FilterFieldConfig {
  field: string; // 筛选字段名
  type: 'select' | 'dateRange'; // 筛选类型
  placeholder?: string; // 占位符
  options?: SelectOption[]; // Select 选项（type='select'）
  resource?: string; // 下拉数据源（type='select'）
  resourceFilter?: Record<string, unknown>; // 下拉数据筛选条件
  width?: number; // 筛选框宽度（默认120）
}

/**
 * Select 选项
 */
export interface SelectOption {
  value: string | boolean; // 布尔值用于布尔列筛选（如 marketingOnly）
  label: string;
}

/**
 * 统计卡片配置
 */
export interface StatisticConfig {
  title: string; // 统计项标题
  field?: string; // 统计字段名（可选，不填则自定义计算）
  value?: number; // 固定值（可选）
  filter?: { field: string; value: unknown }; // 筛选条件（可选）
  icon?: ReactNode; // 图标
  color?: string; // 颜色
  precision?: number; // 数字精度（默认0）
  prefix?: ReactNode; // 前缀
  suffix?: ReactNode; // 后缀
}

/**
 * 权限配置
 */
export interface PermissionConfig {
  create?: string; // 创建权限
  update?: string; // 更新权限
  delete?: string; // 删除权限
}

/**
 * StandardListPage Props
 */
export interface StandardListPageProps<T = Record<string, unknown>> {
  // 必需配置
  resource: string; // Refine resource 名称
  title: string; // 页面标题
  columns: ColumnType<T>[]; // 表格列定义

  // 可选配置
  formComponent?: React.ComponentType<FormProps>; // 创建/编辑表单组件
  /** 表单容器形态：长表单（≥6 字段）推荐 'drawer'（右侧宽抽屉 640–720px），轻量表单保持 'modal' */
  formLayoutMode?: 'modal' | 'drawer';
  formWidth?: number; // Modal/Drawer 宽度（modal 默认 600，drawer 默认 640）
  /** 页头副标题（standalone 模式） */
  headerSubtitle?: ReactNode;
  /** 页头徽标（如 SourceOriginBadge；standalone 在页头标题旁展示，embedded 在顶部操作行左侧展示） */
  headerBadge?: ReactNode;

  // 搜索/筛选配置
  searchFields?: SearchFieldConfig[]; // 搜索字段配置
  filterFields?: FilterFieldConfig[]; // 筛选字段配置
  defaultFilters?: Record<string, unknown>; // 默认筛选条件

  // 统计卡片配置
  statistics?: StatisticConfig[]; // 统计项配置

  // 特殊操作
  specialActions?: ReactNode; // 特殊操作按钮（导出、二维码等）
  hideCreateButton?: boolean; // 隐藏新建按钮

  // 权限控制
  permissions?: PermissionConfig; // 权限配置

  // Refine meta
  meta?: Record<string, unknown>; // useTable 的 meta 参数

  // 自定义渲染
  renderRowActions?: (record: T) => ReactNode; // 自定义行操作（设置后将替换内置编辑/删除，除非同时开启 showDefaultRowActions）
  renderHeader?: () => ReactNode; // 自定义 Header 区域
  renderModalContent?: () => ReactNode; // 自定义 Modal 内容

  /** 在 renderRowActions 之外保留内置的「编辑/删除」按钮（默认关闭，保持旧行为） */
  showDefaultRowActions?: boolean;

  /** 按行隐藏内置「编辑」按钮（如 Mono 同步行只读） */
  hideEditRow?: (record: T) => boolean;

  /** 按行隐藏内置「删除」按钮（如系统保留数据不可删除） */
  hideDeleteRow?: (record: T) => boolean;

  /** 深链：URL ?param=value 命中行同名字段时自动打开该行编辑 Modal（如 scene=kf_intent 直达调优），打开后清参数防重开 */
  autoOpenEditParam?: string;

  /** 作为 Tab 子页嵌入时开启：去掉外层 Card 与重复大标题，仅保留紧凑操作条 */
  embedded?: boolean;

  /** 是否启用左侧行多选复选框与批量删除（默认 false，避免无批量操作/只读列表出现无用 checkbox） */
  enableBatchDelete?: boolean;

  /** 提交前改写表单值（如编辑态剔除 stock 等不可直接提交的字段） */
  onBeforeSubmit?: (
    values: Record<string, unknown>,
    ctx: { isEdit: boolean; record?: T },
  ) => Record<string, unknown>;
}

/**
 * Form Props（传递给表单组件）
 */
export interface FormProps {
  form: FormInstance; // Antd Form 实例
  isEdit: boolean; // 编辑模式
  /** 编辑态当前记录（只读表现/来源展示用；新建时为 undefined） */
  record?: Record<string, unknown>;
}
