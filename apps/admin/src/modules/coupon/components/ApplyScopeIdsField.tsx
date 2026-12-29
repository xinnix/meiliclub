import { Form, Select } from 'antd';
import { useList } from '@refinedev/core';
import type { FormInstance } from 'antd/es/form';

/**
 * 商城抵扣券适用范围多选器（PRODUCT / CATEGORY）：
 * - 兼容 PR #193（displayOnly）：仅展示分类与归属仅展示分类的商品自动置灰禁用并标「门店仅展示不可选」。
 */
export function ApplyScopeIdsField({ form }: { form: FormInstance }) {
  const kind = Form.useWatch('kind', form);
  const scopeType = Form.useWatch('applyScopeType', form);

  const { result: productResult } = useList({
    resource: 'product',
    pagination: { pageSize: 200 },
    filters: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
    queryOptions: { enabled: kind === 'MALL_DISCOUNT' && scopeType === 'PRODUCT' },
  });

  const { result: categoryResult } = useList({
    resource: 'productCategory',
    pagination: { pageSize: 200 },
    queryOptions: { enabled: kind === 'MALL_DISCOUNT' && scopeType === 'CATEGORY' },
  });

  if (kind !== 'MALL_DISCOUNT' || (scopeType !== 'PRODUCT' && scopeType !== 'CATEGORY')) {
    return null;
  }

  const options =
    scopeType === 'CATEGORY'
      ? (
          (categoryResult?.data ?? []) as unknown as Array<{
            id: string;
            name: string;
            displayOnly?: boolean;
          }>
        ).map((c) => ({
          value: c.id,
          label: c.displayOnly ? `${c.name}（门店仅展示，不可选）` : c.name,
          disabled: c.displayOnly === true,
        }))
      : (
          (productResult?.data ?? []) as unknown as Array<{
            id: string;
            name: string;
            priceFen?: number;
            displayOnly?: boolean;
            categoryRef?: { displayOnly?: boolean } | null;
          }>
        ).map((p) => {
          const isDisplayOnly = p.displayOnly === true || p.categoryRef?.displayOnly === true;
          const priceText =
            typeof p.priceFen === 'number' ? ` · ¥${(p.priceFen / 100).toFixed(0)}` : '';
          return {
            value: p.id,
            label: isDisplayOnly
              ? `${p.name}${priceText}（门店仅展示，不可选）`
              : `${p.name}${priceText}`,
            disabled: isDisplayOnly,
          };
        });

  return (
    <Form.Item
      name="applyScopeIds"
      label={scopeType === 'CATEGORY' ? '指定适用分类' : '指定适用商品'}
      rules={[
        {
          required: true,
          message: scopeType === 'CATEGORY' ? '请至少选择一个商品分类' : '请至少选择一个适用商品',
        },
      ]}
      tooltip="仅展示分类及该分类下的门店展示商品不支持商城下单抵扣，已自动禁用"
    >
      <Select
        mode="multiple"
        showSearch
        optionFilterProp="label"
        placeholder={scopeType === 'CATEGORY' ? '选择适用分类' : '选择适用商品'}
        options={options}
      />
    </Form.Item>
  );
}
