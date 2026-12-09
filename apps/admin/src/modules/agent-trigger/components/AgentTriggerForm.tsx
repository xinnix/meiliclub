import { Form, Input, InputNumber, Select, Switch, Typography } from 'antd';
import { AgentTriggerScheduleSchema, EVENT_TYPES } from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';

const ACTION_OPTIONS = [
  { value: 'GENERATE_TASK', label: '生成跟进任务' },
  { value: 'PROFILE_REFRESH', label: '刷新客户画像' },
  { value: 'SUMMARY_REPORT', label: '经营日报' },
  { value: 'STAFF_DAILY_REPORT', label: '员工日报' },
];

const ACTION_HELP: Record<string, string> = {
  GENERATE_TASK: '给「有归属销售且近 N 天无互动」的客户批量创建跟进任务（产出任务，不发任何消息）',
  PROFILE_REFRESH: '批量刷新滞后客户画像（与每日 04:30 兜底同一链路，不双跑）',
  SUMMARY_REPORT: '生成昨日经营日报（存执行审计，管理端查看；LLM 叙事失败不影响指标产出）',
  STAFF_DAILY_REPORT: '按店长/经销商逐人生成晚间日报（每员工一条执行审计；配置企微凭据后逐人推送）',
};

const SCHEDULE_OPTIONS = AgentTriggerScheduleSchema.options.map((v) => ({
  value: v,
  label: {
    HOURLY: '每小时',
    DAILY_04: '每天 04:00',
    DAILY_09: '每天 09:00',
    DAILY_20: '每天 20:00',
    DAILY_21: '每天 21:00',
    ON_EVENT: '事件驱动',
  }[v],
}));

const EVENT_TYPE_OPTIONS = EVENT_TYPES.map((t) => ({ value: t, label: t }));

/** 事件驱动调度时的配套字段：选择目录内的事件 type（服务端校验配对） */
function EventTypeField() {
  const form = Form.useFormInstance();
  const schedule = Form.useWatch('schedule', form);
  if (schedule !== 'ON_EVENT') return null;
  return (
    <Form.Item
      name="eventType"
      label="触发事件"
      preserve={false} // 切回定时调度时卸载即清除，避免提交残留 eventType 被服务端拒绝
      rules={[{ required: true, message: 'ON_EVENT 触发器必须指定事件类型' }]}
    >
      <Select options={EVENT_TYPE_OPTIONS} showSearch placeholder="选择统一事件流中的事件类型" />
    </Form.Item>
  );
}

/** params 自定义子表单：Form.useWatch('action') 分派（值与 params 对象互转） */
function TriggerParamsField() {
  const form = Form.useFormInstance();
  const action = Form.useWatch('action', form);

  if (!action) {
    return <Typography.Text type="secondary">先选择动作类型</Typography.Text>;
  }
  if (action === 'SUMMARY_REPORT') {
    return <Typography.Text type="secondary">固定昨日口径，无需参数</Typography.Text>;
  }
  if (action === 'STAFF_DAILY_REPORT') {
    return (
      <Typography.Text type="secondary">
        固定当日口径，按店长/经销商逐人扇出，无需参数
      </Typography.Text>
    );
  }

  return (
    <div>
      <Form.Item
        name={['params', 'title']}
        label="任务标题"
        rules={[{ required: true, message: '请输入任务标题' }]}
      >
        <Input maxLength={100} placeholder="如：沉睡客户关怀跟进" />
      </Form.Item>
      <Form.Item name={['params', 'maxCount']} label="单轮上限" initialValue={20}>
        <InputNumber min={1} max={200} style={{ width: 160 }} addonAfter="个" />
      </Form.Item>
      {action === 'GENERATE_TASK' && (
        <Form.Item name={['params', 'idleDays']} label="无互动天数" initialValue={3}>
          <InputNumber min={1} max={30} style={{ width: 160 }} addonAfter="天" />
        </Form.Item>
      )}
    </div>
  );
}

/**
 * Agent 定时触发器创建/编辑表单（StandardForm 声明式）
 * - action 创建后不可改（params 形状绑定 action）
 * - schedule 变更服务端重算 nextRunAt；无 version 乐观锁（低冲突配置行）
 */
export function AgentTriggerForm({ form, isEdit }: FormProps) {
  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      maxLength: 50,
      placeholder: '如：沉睡客户周度唤醒',
    },
    {
      key: 'action',
      label: '动作',
      type: 'custom',
      render: () => (
        <Form.Item name="action" label="动作" rules={[{ required: true, message: '请选择动作' }]}>
          <Select options={ACTION_OPTIONS} disabled={isEdit} placeholder="创建后不可改" />
        </Form.Item>
      ),
    },
    {
      key: 'actionHelp',
      label: ' ',
      type: 'custom',
      render: () => <ActionHelpText />,
    },
    {
      key: 'schedule',
      label: '调度',
      type: 'custom',
      render: () => (
        <>
          <Form.Item
            name="schedule"
            label="调度"
            rules={[{ required: true, message: '请选择调度' }]}
          >
            <Select options={SCHEDULE_OPTIONS} placeholder="受限时段枚举或事件驱动" />
          </Form.Item>
          <EventTypeField />
        </>
      ),
    },
    {
      key: 'params',
      label: '动作参数',
      type: 'custom',
      render: () => <TriggerParamsField />,
    },
    {
      key: 'enabled',
      label: '启用',
      type: 'custom',
      render: () => (
        <Form.Item name="enabled" label="启用" valuePropName="checked" initialValue={true}>
          <Switch />
        </Form.Item>
      ),
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}

function ActionHelpText() {
  const form = Form.useFormInstance();
  const action = Form.useWatch('action', form);
  if (!action) return null;
  return (
    <Typography.Text
      type="secondary"
      style={{ display: 'block', marginTop: -16, marginBottom: 16 }}
    >
      {ACTION_HELP[action]}
    </Typography.Text>
  );
}
