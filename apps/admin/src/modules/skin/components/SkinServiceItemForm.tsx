import { useEffect } from 'react';
import { Form, InputNumber, Select } from 'antd';
import type { FormInstance } from 'antd/es/form/Form';
import { useList } from '@refinedev/core';
import { SKIN_CONCERN_OPTIONS } from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const statusOptions = [
  { value: 'ACTIVE', label: '可推荐' },
  { value: 'ARCHIVED', label: '已归档' },
];

export interface CategoryOption {
  id: string;
  name: string;
  parentId: string | null;
}

export interface StoreOption {
  id: string;
  name: string;
  city?: string | null;
}

/** 分 → 元输入框值（非数字返回 undefined） */
export function fenToYuanInput(v: unknown): number | undefined {
  return typeof v === 'number' ? v / 100 : undefined;
}

/** 元输入框值 → 分（空值归一 null，可清除原价） */
export function yuanToFen(v: unknown): number | null {
  return v === null || v === undefined || v === '' ? null : Math.round(Number(v) * 100);
}

/** 构建护肤服务表单字段（抽成纯函数便于单测） */
export function buildServiceItemFields(args: {
  form: FormInstance;
  parentId?: string;
  parents: CategoryOption[];
  children: CategoryOption[];
  stores: StoreOption[];
}): FieldDefinition[] {
  const { form, parentId, parents, children, stores } = args;
  const childOptions = children
    .filter((c) => c.parentId === parentId)
    .map((c) => ({ value: c.id, label: c.name }));

  return [
    {
      key: 'name',
      label: '项目名称',
      type: 'input',
      required: true,
      rules: [{ max: 60, message: '名称最多60个字符' }],
    },
    {
      key: '_parentCategoryId',
      label: '一级分类',
      type: 'custom',
      render: () => (
        <Form.Item name="_parentCategoryId" label="一级分类" tooltip="先选一级分类，再选二级分类">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="选择一级分类"
            options={parents.map((p) => ({ value: p.id, label: p.name }))}
            onChange={() => form.setFieldValue('categoryId', undefined)}
          />
        </Form.Item>
      ),
    },
    {
      key: 'categoryId',
      label: '二级分类',
      type: 'custom',
      render: () => (
        <Form.Item
          name="categoryId"
          label="二级分类"
          tooltip="小程序服务列表按此分类展示；保存时同步写入原「分类」文本"
          normalize={(v) => v ?? null}
        >
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder={parentId ? '选择二级分类' : '请先选择一级分类'}
            disabled={!parentId}
            options={childOptions}
          />
        </Form.Item>
      ),
    },
    {
      key: 'description',
      label: '项目描述',
      type: 'textarea',
      tooltip: '给顾问/用户看的一句话介绍',
    },
    {
      key: 'durationMin',
      label: '时长（分钟）',
      type: 'number',
      tooltip: '到店服务时长，0 或不填表示待定',
    },
    {
      key: 'priceFen',
      label: '价格（元）',
      type: 'custom',
      render: () => (
        <Form.Item
          name="priceFen"
          label="价格（元）"
          tooltip="以元为单位输入，系统内部以分存储"
          rules={[{ required: true, message: '请输入价格' }]}
          getValueProps={(v) => ({ value: fenToYuanInput(v) })}
          normalize={(v) => (v == null || v === '' ? null : Math.round(Number(v) * 100))}
        >
          <InputNumber
            min={0}
            precision={2}
            style={{ width: '100%' }}
            placeholder="0.00"
            addonAfter="元"
          />
        </Form.Item>
      ),
    },
    {
      key: 'originalPriceFen',
      label: '划线原价（元）',
      type: 'custom',
      render: () => (
        <Form.Item
          name="originalPriceFen"
          label="划线原价（元）"
          tooltip="可选；为空或不高于现价时小程序不展示划线价"
          getValueProps={(v) => ({ value: fenToYuanInput(v) })}
          normalize={yuanToFen}
        >
          <InputNumber
            min={0}
            precision={2}
            style={{ width: '100%' }}
            placeholder="0.00"
            addonAfter="元"
          />
        </Form.Item>
      ),
    },
    {
      key: 'concerns',
      label: '适配困扰',
      type: 'custom',
      render: () => (
        <Form.Item
          name="concerns"
          label="适配困扰"
          tooltip="测肤报告按用户困扰标签优先推荐命中的项目（可多选）"
        >
          <Select
            mode="multiple"
            style={{ width: '100%' }}
            placeholder="选择该项目适配的肌肤困扰"
            options={SKIN_CONCERN_OPTIONS.map((c) => ({ value: c, label: c }))}
          />
        </Form.Item>
      ),
    },
    {
      key: 'coverImage',
      label: '封面图',
      type: 'upload',
    },
    {
      key: 'images',
      label: '详情轮播图',
      type: 'uploadMultiple',
      maxCount: 9,
      tooltip: '可选；详情页顶部轮播图，为空时使用封面图',
    },
    {
      key: 'storeIds',
      label: '适用门店',
      type: 'custom',
      render: () => (
        <Form.Item
          name="storeIds"
          label="适用门店"
          tooltip="不选=不限制门店；选了之后服务详情、选店领券只展示这些门店"
        >
          <Select
            mode="multiple"
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="不选则暂不限制适用门店"
            options={stores.map((s) => ({
              value: s.id,
              label: s.city ? `${s.name} · ${s.city}` : s.name,
            }))}
          />
        </Form.Item>
      ),
    },
    {
      key: 'status',
      label: '状态',
      type: 'select',
      initialValue: 'ACTIVE',
      options: statusOptions,
    },
    {
      key: 'sort',
      label: '排序',
      type: 'number',
      initialValue: 0,
      tooltip: '越小越靠前',
    },
  ];
}

export function SkinServiceItemForm({ form, isEdit }: FormProps) {
  const { result: categoryResult } = useList({
    resource: 'serviceCategory',
    pagination: { pageSize: 200 },
  });
  const { result: storeResult } = useList({
    resource: 'store',
    pagination: { pageSize: 500 },
  });

  const categories = (categoryResult?.data ?? []) as unknown as CategoryOption[];
  const parents = categories.filter((c) => !c.parentId);
  const children = categories.filter((c) => c.parentId);
  const stores = (storeResult?.data ?? []) as unknown as StoreOption[];

  const parentId = Form.useWatch('_parentCategoryId', form);

  // 编辑回填：已选二级分类但一级分类筛选为空时，按二级分类反推一级分类
  useEffect(() => {
    if (parentId) return;
    const categoryId = form.getFieldValue('categoryId');
    if (!categoryId || categories.length === 0) return;
    const current = categories.find((c) => c.id === categoryId);
    if (current?.parentId) {
      form.setFieldValue('_parentCategoryId', current.parentId);
    }
  }, [categories, parentId, form]);

  const fields = buildServiceItemFields({ form, parentId, parents, children, stores });

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
