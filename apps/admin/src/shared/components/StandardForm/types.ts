// StandardForm 类型定义

import type { ReactNode } from 'react';
import type { Rule } from 'antd/es/form';
import type { FormInstance } from 'antd/es/form/Form';
import type { UploadType } from '../../utils/oss-upload';

/**
 * 字段类型
 */
export type FieldType =
  | 'input' // 文本输入
  | 'textarea' // 长文本
  | 'number' // 数字输入
  | 'select' // 下拉单选
  | 'multiSelect' // 下拉多选
  | 'switch' // 开关
  | 'checkbox' // 复选框
  | 'date' // 日期选择
  | 'dateRange' // 日期范围
  | 'upload' // 单图上传
  | 'uploadMultiple' // 多图上传
  | 'richText' // 富文本编辑
  | 'custom'; // 自定义完全接管：render 必须自带 Form.Item（负责 name/label/校验）

/**
 * Select 选项
 */
export interface SelectOption {
  value: string | boolean; // 布尔值用于布尔列筛选（如 marketingOnly）
  label: string;
}

/**
 * 字段定义
 */
export interface FieldDefinition {
  key: string; // 字段名
  label: string; // 字段标签
  type: FieldType; // 字段类型
  required?: boolean; // 是否必填
  placeholder?: string; // 占位符
  tooltip?: string; // 提示信息
  disabled?: boolean; // 只读/禁用该字段（如 Mono 托管字段）

  // 类型特定配置
  options?: SelectOption[]; // Select 选项
  resource?: string; // 下拉数据源 resource
  resourceFilter?: Record<string, unknown>; // 下拉数据筛选条件
  maxFileSize?: number; // 上传文件大小限制
  uploadType?: UploadType; // 上传存储目录类型（upload/uploadMultiple 字段用，默认 merchant_gallery）
  accept?: string; // 上传文件类型
  maxCount?: number; // 多图上传数量限制
  min?: number; // 数字最小值
  max?: number; // 数字最大值
  precision?: number; // 数字精度
  maxLength?: number; // 文本最大长度
  showTime?: boolean; // 日期选择器显示时间
  format?: string; // 日期格式
  valuePropName?: string; // Switch/Checkbox 的 valuePropName
  initialValue?: unknown; // 初始值
  normalize?: (value: unknown) => unknown; // 写入表单前归一（如清空可空字段 → null）

  // 验证规则
  rules?: Rule[]; // 自定义验证规则
  pattern?: RegExp; // 正则验证

  // 条件显示
  showOnlyInCreate?: boolean; // 仅在创建模式显示
  showOnlyInEdit?: boolean; // 仅在编辑模式显示
  watchDependency?: string; // 监听字段依赖
  showCondition?: (value: unknown) => boolean; // 条件显示函数

  // 自定义渲染
  render?: (field: FieldDefinition, form: FormInstance) => ReactNode; // 自定义字段渲染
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

/**
 * StandardForm Props
 */
export interface StandardFormProps extends FormProps {
  fields: FieldDefinition[]; // 字段定义数组
}
