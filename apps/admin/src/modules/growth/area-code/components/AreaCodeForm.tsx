import { useState } from 'react';
import { Form } from 'antd';
import { StandardForm } from '../../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../../shared/components/StandardListPage/types';
import { StoreSelector, type StoreSelectionMeta } from './StoreSelector';

/**
 * 区域码创建编辑表单：名称 + 所含门店。
 * 默认全局码（无门店成员）仅支持改名（启停在列表行操作），不可配置门店。
 * code 由服务端生成（ac_ + 8 位 base36），不可手填。
 */
export function AreaCodeForm({ form, isEdit }: FormProps) {
  const isDefaultGlobal =
    isEdit &&
    (form.getFieldValue('isDefaultGlobal') === true ||
      form.getFieldValue('kind') === 'LEGACY_GLOBAL');
  const [memberMeta, setMemberMeta] = useState<StoreSelectionMeta[]>(
    () => (form.getFieldValue('memberStores') as StoreSelectionMeta[] | undefined) ?? [],
  );

  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      placeholder: '如：厦门 / 厦门-思明区',
      maxLength: 50,
    },
    ...(isDefaultGlobal
      ? []
      : ([
          {
            key: 'storeIds',
            label: '所含门店',
            type: 'custom',
            render: () => (
              <Form.Item
                name="storeIds"
                label="所含门店"
                tooltip="区域码所含的门店（须营业中且绑定启用中活码）；省/市/区仅作筛选条件，最终以勾选结果为准"
                rules={[
                  {
                    validator: (_, v) =>
                      Array.isArray(v) && v.length > 0
                        ? Promise.resolve()
                        : Promise.reject(new Error('请至少选择一家门店')),
                  },
                ]}
              >
                <StoreSelector selectedMeta={memberMeta} onMetaChange={setMemberMeta} />
              </Form.Item>
            ),
          },
        ] as FieldDefinition[])),
  ];
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
