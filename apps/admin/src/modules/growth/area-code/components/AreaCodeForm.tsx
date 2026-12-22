import { useState } from 'react';
import { Form, Radio, Select } from 'antd';
import { useList } from '@refinedev/core';
import { StandardForm } from '../../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../../shared/components/StandardListPage/types';
import { StoreCodeSelector, type StoreCodeSelectionMeta } from './StoreCodeSelector';

type CodeType = 'REGION' | 'STORE';

/**
 * 区域码 / 门店码创建编辑表单：
 * - 区域码（默认）：聚合多个已生成的门店码，可只按省/市/区任意级筛选后勾选
 * - 门店码：绑定单店（扫码直达本店活码）
 * code 由服务端生成（ac_ + 8 位 base36），不可手填。
 */
export function AreaCodeForm({ form, isEdit }: FormProps) {
  const initialType: CodeType = isEdit && form.getFieldValue('storeId') ? 'STORE' : 'REGION';
  const [codeType, setCodeType] = useState<CodeType>(initialType);
  const [memberMeta, setMemberMeta] = useState<StoreCodeSelectionMeta[]>(
    () => (form.getFieldValue('memberStoreCodes') as StoreCodeSelectionMeta[] | undefined) ?? [],
  );

  // 门店码数据源：营业中门店（与批量生成门店码的候选口径一致）
  const { result } = useList({
    resource: 'store',
    pagination: { pageSize: 2000 },
    filters: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
  });
  const storeOptions = (result?.data ?? []).map((s) => ({
    label: s.name,
    value: s.id,
  }));

  function handleTypeChange(next: CodeType) {
    setCodeType(next);
    if (next === 'STORE') {
      form.setFieldValue('storeCodeIds', []);
      setMemberMeta([]);
    } else {
      form.setFieldValue('storeId', null);
    }
  }

  const fields: FieldDefinition[] = [
    {
      key: 'codeType',
      label: '码类型',
      type: 'custom',
      render: () => (
        <Form.Item
          label="码类型"
          required
          tooltip="区域码是门店码的上一级：一个区域码聚合多个门店码；门店码为单店直达码（一店最多一张）"
        >
          <Radio.Group
            value={codeType}
            onChange={(e) => handleTypeChange(e.target.value as CodeType)}
            disabled={isEdit}
          >
            <Radio.Button value="REGION">区域码（聚合门店码）</Radio.Button>
            <Radio.Button value="STORE">门店码（单店直达）</Radio.Button>
          </Radio.Group>
        </Form.Item>
      ),
    },
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      placeholder: '如：厦门 / 厦门-思明区 / 门店立牌·杭州滨江',
      maxLength: 50,
    },
    ...(codeType === 'STORE'
      ? ([
          {
            key: 'storeId',
            label: '绑定门店',
            type: 'custom',
            render: () => (
              <Form.Item
                name="storeId"
                label="绑定门店"
                tooltip="门店码绑定单家门店：扫码直达本店活码（门店物料场景，一店最多一张）"
                normalize={(v) => v ?? null}
                rules={[{ required: true, message: '请选择门店码绑定的门店' }]}
              >
                <Select
                  options={storeOptions}
                  placeholder="请选择门店"
                  allowClear
                  showSearch
                  optionFilterProp="label"
                />
              </Form.Item>
            ),
          },
        ] as FieldDefinition[])
      : ([
          {
            key: 'storeCodeIds',
            label: '所含门店码',
            type: 'custom',
            render: () => (
              <Form.Item
                name="storeCodeIds"
                label="所含门店码"
                tooltip="区域码所含的门店码（必须为已生成且启用的门店码）；省/市/区仅作筛选条件，最终以勾选结果为准"
                rules={[
                  {
                    validator: (_, v) =>
                      Array.isArray(v) && v.length > 0
                        ? Promise.resolve()
                        : Promise.reject(new Error('请至少选择一个已生成的门店码')),
                  },
                ]}
              >
                <StoreCodeSelector selectedMeta={memberMeta} onMetaChange={setMemberMeta} />
              </Form.Item>
            ),
          },
        ] as FieldDefinition[])),
  ];
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
