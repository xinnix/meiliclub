import { StandardForm } from '../../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../../shared/components/StandardForm';

/**
 * 区域码创建/编辑表单：仅名称，code 由服务端生成（ac_ + 8 位 base36），不可手填
 */
export function AreaCodeForm({ form, isEdit }: FormProps) {
  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      placeholder: '如：门店立牌·杭州滨江 / 展架·城西银泰',
      maxLength: 50,
    },
  ];
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
