import { useEffect } from 'react';
import { Form, InputNumber, Switch, Typography } from 'antd';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';

const ASSIGN_TO_OPTIONS = [
  { value: 'STORE', label: '门店（本店）' },
  { value: 'EXPERT', label: '美容师（绑定优先，无则门店）' },
  { value: 'DEALER', label: '经销商（本级+下级辖区）' },
  { value: 'HQ', label: '总部' },
  { value: 'GUIDE', label: '美导（按业绩登记的 guide 身份）' },
];

interface StaffTaskRuleFormProps extends FormProps {
  /** 打开编辑时回填的规则行（启用/延迟/派给谁/标题模板） */
  record?: {
    enabled?: boolean;
    delayMinutes?: number;
    assignTo?: string;
    titleTemplate?: string;
  } | null;
}

/**
 * 员工任务规则编辑表单：只放四个可配字段（与服务端 UpdateStaffTaskRuleSchema strict
 * 同款收窄）——启停、延迟分钟、派给谁、标题模板；逻辑字段（动作/任务类型）不可改。
 */
export function StaffTaskRuleForm({ form, isEdit, record }: StaffTaskRuleFormProps) {
  useEffect(() => {
    if (record) {
      form.setFieldsValue({
        enabled: record.enabled ?? true,
        delayMinutes: record.delayMinutes ?? 0,
        assignTo: record.assignTo ?? 'STORE',
        titleTemplate: record.titleTemplate ?? '',
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record]);

  const fields: FieldDefinition[] = [
    {
      key: 'enabled',
      label: '启用',
      type: 'custom',
      render: () => (
        <Form.Item
          name="enabled"
          label="启用"
          valuePropName="checked"
          initialValue={true}
          extra="停用后该规则的事件不再生成任务；重新启用即恢复。"
        >
          <Switch />
        </Form.Item>
      ),
    },
    {
      key: 'delayMinutes',
      label: '延迟触发（分钟）',
      type: 'custom',
      render: () => (
        <Form.Item
          name="delayMinutes"
          label="延迟触发（分钟）"
          rules={[{ required: true, message: '请填写延迟分钟' }]}
          extra="事件发生后延迟 N 分钟生成任务；0 = 立即，上限 90 天。"
        >
          <InputNumber min={0} max={129600} style={{ width: 200 }} addonAfter="分钟" />
        </Form.Item>
      ),
    },
    {
      key: 'assignTo',
      label: '派给谁',
      type: 'select',
      options: ASSIGN_TO_OPTIONS,
      tooltip: '解析优先级恒为「美容师 → 门店」：事件带美容师时优先派到人',
    },
    {
      key: 'titleTemplate',
      label: '任务标题模板',
      type: 'textarea',
      required: true,
      maxLength: 500,
      tooltip:
        '支持变量 {{customerName}} {{productName}} {{storeName}} {{transferNo}} 等；变量缺失时按兜底文案渲染。改模板只影响之后生成的任务。',
      placeholder: '{{customerName}} 首次领取积分，请做新客回访',
    },
  ];

  return (
    <>
      <StandardForm form={form} isEdit={isEdit} fields={fields} />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        保存即时生效：规则引擎每次事件处理都会现读这里的配置（无缓存）。
      </Typography.Text>
    </>
  );
}
