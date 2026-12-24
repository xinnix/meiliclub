import { Form, Input } from 'antd';
import { StandardForm } from '../../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../../shared/components/StandardForm';
import { CandidateChatSelector, MAX_SEED_CHATS } from './CandidateChatSelector';

/** 编辑表单：门店固定（一店一码），可改配置名/种子群/群名前缀/起始序号/备注 */
export function StoreGroupCodeEditForm({ form, isEdit }: FormProps) {
  const store = form.getFieldValue('store') as { id?: string; name?: string } | undefined;
  const storeId = (form.getFieldValue('storeId') as string | undefined) ?? store?.id;

  const fields: FieldDefinition[] = [
    {
      key: '__store',
      label: '门店',
      type: 'custom',
      render: () => (
        <Form.Item label="门店">
          <Input value={store?.name ?? '-'} disabled />
        </Form.Item>
      ),
    },
    {
      key: 'name',
      label: '配置名',
      type: 'input',
      required: true,
      placeholder: '如：滨江店客户群',
      maxLength: 50,
    },
    {
      key: 'seedChatIds',
      label: '种子群',
      type: 'custom',
      render: () => (
        <Form.Item
          name="seedChatIds"
          label="种子群"
          tooltip="客户扫码优先进入种子群；群满员由企微自动按群名前缀+序号新建群"
          rules={[
            {
              validator: (_, v) =>
                Array.isArray(v) && v.length >= 1 && v.length <= MAX_SEED_CHATS
                  ? Promise.resolve()
                  : Promise.reject(new Error(`请选择 1~${MAX_SEED_CHATS} 个种子群`)),
            },
          ]}
        >
          <CandidateChatSelector storeId={storeId} />
        </Form.Item>
      ),
    },
    {
      key: 'roomBaseName',
      label: '群名前缀',
      type: 'custom',
      render: () => (
        <Form.Item
          name="roomBaseName"
          label="群名前缀（room_base_name）"
          tooltip="满员自动建群时群名前缀，≤40 个字符；实际命名格式上线后按企微行为确认为准"
          rules={[
            { required: true, message: '请输入群名前缀' },
            {
              validator: (_, v) =>
                Array.from(String(v ?? '')).length <= 40
                  ? Promise.resolve()
                  : Promise.reject(new Error('群名前缀不能超过 40 个字符')),
            },
          ]}
        >
          <Input placeholder="如：滨江店福利群" maxLength={40} />
        </Form.Item>
      ),
    },
    {
      key: 'roomBaseId',
      label: '起始序号',
      type: 'number',
      min: 1,
      max: 100000,
      required: true,
      tooltip: '满员自动建群的群序号起始值（room_base_id）',
    },
    {
      key: 'remark',
      label: '备注',
      type: 'input',
      placeholder: '可选，企微活码备注',
      maxLength: 200,
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
