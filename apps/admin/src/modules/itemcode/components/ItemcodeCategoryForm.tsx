import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';

/**
 * 产品类别创建/编辑表单（StandardForm 声明式）
 * 倍率语义：积分 = 售价 × 倍率，四舍五入取整（如售价 299 × 0.05 ≈ 15）
 */
export function ItemcodeCategoryForm({ form, isEdit }: FormProps) {
  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '类别名称',
      type: 'input',
      required: true,
      placeholder: '如：精华类',
      maxLength: 50,
    },
    {
      key: 'buyMultiplier',
      label: '购买积分倍率',
      type: 'number',
      required: true,
      min: 0,
      max: 100,
      precision: 4,
      tooltip: '顾客扫码领取积分 = 售价 × 此倍率（四舍五入取整，如售价 299 × 0.05 ≈ 15 积分）',
    },
    {
      key: 'saleMultiplier',
      label: '销售积分倍率',
      type: 'number',
      required: true,
      min: 0,
      max: 100,
      precision: 4,
      tooltip: '美容师销售积分 = 售价 × 此倍率',
    },
    {
      key: 'isActive',
      label: '启用',
      type: 'switch',
      valuePropName: 'checked',
      initialValue: true,
      tooltip: '停用后该类别下的产品回落默认倍率（平台参数）',
    },
    {
      key: 'remark',
      label: '备注',
      type: 'textarea',
      maxLength: 200,
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
