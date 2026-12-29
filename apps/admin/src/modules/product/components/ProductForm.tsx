import { useMemo } from 'react';
import { Alert, Form, InputNumber, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { SKIN_CONCERN_OPTIONS } from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import {
  buildProductCategoryOptions,
  LEGACY_CATEGORY_VALUE,
  type ProductCategoryRow,
} from './productCategoryOptions';
import { StockValue } from './StockStateTag';

const billingCycleOptions = [
  { value: 'ONE_TIME', label: '一次性' },
  { value: 'MONTHLY', label: '月付' },
  { value: 'YEARLY', label: '年付' },
  { value: 'LIFETIME', label: '终身' },
];

const statusOptions = [
  { value: 'DRAFT', label: '草稿' },
  { value: 'ACTIVE', label: '上架' },
  { value: 'ARCHIVED', label: '已下架' },
];

export function ProductForm({ form, isEdit }: FormProps) {
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const categoriesQuery = useQuery({
    queryKey: ['productCategory', 'options'],
    queryFn: async () => {
      try {
        const res = await trpc.productCategory?.list?.query({ includeArchived: true });
        return Array.isArray(res) ? (res as ProductCategoryRow[]) : [];
      } catch {
        // 无 productCategory:read 权限或接口异常时不阻塞商品表单，分类下拉留空
        return [] as ProductCategoryRow[];
      }
    },
  });
  const categoryRows = useMemo(() => categoriesQuery.data ?? [], [categoriesQuery.data]);
  // 兜底：旧商品只有 category 文本且分类表无对应行时，展示当前值
  const watchedCategory = Form.useWatch('category', form) as string | null | undefined;
  // 编辑态只读展示库存（watch 保证表单回填后能刷新）
  const watchedStock = Form.useWatch('stock', form) as number | null | undefined;
  const legacyCategoryText = (watchedCategory ?? form.getFieldValue('category')) as
    | string
    | null
    | undefined;
  const categoryOptions = useMemo(
    () => buildProductCategoryOptions(categoryRows, legacyCategoryText),
    [categoryRows, legacyCategoryText],
  );
  const watchedCategoryId = Form.useWatch('categoryId', form) as string | null | undefined;
  const selectedCategoryDisplayOnly = useMemo(() => {
    const categoryId =
      watchedCategoryId !== undefined
        ? watchedCategoryId
        : (form.getFieldValue('categoryId') as string | null | undefined);
    if (categoryId) {
      return categoryRows.some((row) => row.id === categoryId && row.displayOnly === true);
    }
    const text = (legacyCategoryText ?? '')?.trim();
    return text ? categoryRows.some((row) => row.name === text && row.displayOnly === true) : false;
  }, [watchedCategoryId, legacyCategoryText, categoryRows, form]);

  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '商品名称',
      type: 'input',
      required: true,
      rules: [{ max: 100, message: '名称最多100个字符' }],
    },
    {
      key: 'slug',
      label: '商品标识',
      type: 'input',
      required: true,
      tooltip: '唯一标识，用于链接与接口引用',
    },
    {
      key: 'shortDescription',
      label: '简短描述',
      type: 'textarea',
      tooltip: '一句话描述商品，用于商品卡片和 AI 推荐文本',
    },
    {
      key: 'description',
      label: '详细描述',
      type: 'textarea',
    },
    {
      key: 'categoryId',
      label: '分类',
      type: 'custom',
      tooltip: '选择商品分类；清空表示未分类',
      render: (_, currentForm) => (
        <Form.Item
          name="categoryId"
          label="分类"
          tooltip="选择商品分类；清空表示未分类（停用分类仅展示不可选）"
          getValueProps={(v) => {
            if (v !== undefined && v !== null) return { value: v };
            const text = (
              currentForm.getFieldValue('category') as string | null | undefined
            )?.trim();
            if (text) {
              const matched = categoryRows.find((row) => row.name === text);
              return { value: matched ? matched.id : LEGACY_CATEGORY_VALUE };
            }
            return { value: v };
          }}
          normalize={(v) => {
            if (v === LEGACY_CATEGORY_VALUE) return undefined;
            if (v !== currentForm.getFieldValue('categoryId')) {
              // 用户改选分类后清掉旧文本兜底，避免展示旧分类名
              currentForm.setFieldValue('category', undefined);
            }
            return v ?? null;
          }}
        >
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="未分类（可清空）"
            loading={categoriesQuery.isLoading}
            options={categoryOptions}
          />
        </Form.Item>
      ),
    },
    {
      key: 'displayOnlyHint',
      label: '仅展示提示',
      type: 'custom',
      render: () =>
        selectedCategoryDisplayOnly ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            message="该分类商品仅展示不售卖，用户端不可加购/下单"
          />
        ) : null,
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
          getValueProps={(v) => ({ value: typeof v === 'number' ? v / 100 : v })}
          normalize={(v) => Math.round(v * 100)}
        >
          <InputNumber
            min={0.01}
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
      label: '原价（元）',
      type: 'custom',
      render: () => (
        <Form.Item
          name="originalPriceFen"
          label="原价（元）"
          tooltip="划线价，用于展示优惠"
          getValueProps={(v) => ({ value: typeof v === 'number' ? v / 100 : v })}
          normalize={(v) => (v === null || v === undefined ? v : Math.round(v * 100))}
        >
          <InputNumber
            min={0.01}
            precision={2}
            style={{ width: '100%' }}
            placeholder="0.00"
            addonAfter="元"
          />
        </Form.Item>
      ),
    },
    {
      key: 'billingCycle',
      label: '计费周期',
      type: 'select',
      initialValue: 'ONE_TIME',
      options: billingCycleOptions,
    },
    {
      key: 'trialDays',
      label: '试用天数',
      type: 'number',
      tooltip: '0 或不填表示无试用期',
    },
    {
      key: 'stock',
      label: '库存',
      type: 'custom',
      render: () => {
        if (isEdit) {
          const currentStock =
            watchedStock !== undefined
              ? watchedStock
              : (form.getFieldValue('stock') as number | null | undefined);
          return (
            <Form.Item label="当前库存" tooltip="库存请到 库存管理 中调整">
              <div>
                <StockValue stock={currentStock} />
                <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                  库存请到 库存管理 中调整
                </Typography.Text>
              </div>
            </Form.Item>
          );
        }
        return (
          <Form.Item
            name="stock"
            label="初始库存"
            tooltip="留空 = 不限库存；0 = 售罄。创建后请在 库存管理 中调整"
          >
            <InputNumber
              min={0}
              precision={0}
              style={{ width: '100%' }}
              placeholder="留空 = 不限库存"
            />
          </Form.Item>
        );
      },
    },
    {
      key: 'lowStockThreshold',
      label: '低库存预警阈值',
      type: 'custom',
      render: () => (
        <Form.Item
          name="lowStockThreshold"
          label="低库存预警阈值"
          tooltip="留空 = 使用全局默认阈值（5）；库存大于 0 且小于等于该值时标记为低库存"
        >
          <InputNumber
            min={0}
            precision={0}
            style={{ width: '100%' }}
            placeholder="留空 = 使用全局默认阈值"
            addonAfter="件"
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
      label: '商品图片',
      type: 'uploadMultiple',
    },
    {
      key: 'features',
      label: '商品卖点',
      type: 'custom',
      tooltip: '每行一条商品核心卖点',
      render: () => (
        <Form.Item name="features" label="商品卖点" tooltip="每行一条商品核心卖点">
          <Select
            mode="tags"
            style={{ width: '100%' }}
            placeholder="输入卖点后按回车添加"
            tokenSeparators={['\n']}
            open={false}
          />
        </Form.Item>
      ),
    },
    {
      key: 'beautyConcerns',
      label: '测肤困扰标签',
      type: 'custom',
      render: () => (
        <Form.Item
          name={['beautyMeta', 'concerns']}
          label="测肤困扰标签"
          tooltip="软测肤报告「居家搭配」按此标签匹配商品（可多选，存 beautyMeta.concerns）"
        >
          <Select
            mode="multiple"
            style={{ width: '100%' }}
            placeholder="选择商品适配的肌肤困扰"
            options={SKIN_CONCERN_OPTIONS.map((c) => ({ value: c, label: c }))}
          />
        </Form.Item>
      ),
    },
    {
      key: 'marketingOnly',
      label: '营销辅助品',
      type: 'switch',
      tooltip: '营销辅助品（不在商城列表/推荐展示，仅可通过营销活动直达）',
    },
    {
      key: 'status',
      label: '状态',
      type: 'select',
      initialValue: 'DRAFT',
      options: statusOptions,
    },
    {
      key: 'sort',
      label: '排序',
      type: 'number',
      initialValue: 0,
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
