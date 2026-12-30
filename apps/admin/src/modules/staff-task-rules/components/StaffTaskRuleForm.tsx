import { useEffect, useMemo } from 'react';
import { Form, InputNumber, Select, Switch, Typography } from 'antd';
import {
  COPILOT_TASK_TYPE_META,
  STAFF_TASK_ASSIGN_TOS,
  STAFF_TASK_RULE_DEFS,
} from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';

const ASSIGN_TO_OPTIONS = STAFF_TASK_ASSIGN_TOS.map((value) => ({
  value,
  label:
    value === 'STORE'
      ? '门店（本店）'
      : value === 'EXPERT'
        ? '美容师（绑定优先，无则门店）'
        : value === 'DEALER'
          ? '经销商（本级+下级辖区）'
          : value === 'HQ'
            ? '总部'
            : '美导（按业绩登记的 guide 身份）',
}));

/** 事件下拉：只列代码白名单里已注册的事件（规则逻辑由代码定义，登记表不造新事件） */
const EVENT_TYPE_OPTIONS = Array.from(
  STAFF_TASK_RULE_DEFS.reduce((map, def) => {
    const list = map.get(def.eventType) ?? [];
    list.push(def);
    map.set(def.eventType, list);
    return map;
  }, new Map<string, (typeof STAFF_TASK_RULE_DEFS)[number][]>()),
).map(([eventType, defs]) => {
  const prefix = defs[0].name.split(' → ')[0] ?? defs[0].name;
  return { value: eventType, label: `${prefix}（${eventType}）` };
});

/** 表单内 CLOSE 规则（taskType=null）用哨兵值占位（AntD Select required 不接受空串） */
export const CLOSE_TASK_TYPE_SENTINEL = '__CLOSE__';

function taskTypeOptionsFor(eventType: string | undefined) {
  return STAFF_TASK_RULE_DEFS.filter((d) => d.eventType === eventType).map((def) => ({
    value: def.taskType ?? CLOSE_TASK_TYPE_SENTINEL,
    label: def.taskType
      ? `${COPILOT_TASK_TYPE_META[def.taskType]?.label ?? def.taskType}（${def.taskType}）${
          def.action === 'CLOSE' ? ' · 关闭规则' : ''
        }`
      : '关闭未完成任务（无任务类型）',
  }));
}

function findDef(eventType?: string, taskType?: string | null) {
  const normalized = !taskType || taskType === CLOSE_TASK_TYPE_SENTINEL ? null : taskType;
  return STAFF_TASK_RULE_DEFS.find(
    (d) => d.eventType === eventType && (d.taskType ?? null) === normalized,
  );
}

interface StaffTaskRuleFormProps extends FormProps {
  /** 打开编辑时回填的规则行；新建时传 null */
  record?: {
    name?: string;
    eventType?: string;
    taskType?: string | null;
    enabled?: boolean;
    delayMinutes?: number;
    assignTo?: string;
    titleTemplate?: string;
  } | null;
}

/**
 * 员工任务规则登记表表单（新增/编辑同款）：
 * - 可编辑：规则名、触发事件 + 任务类型（仅已注册组合）、派给谁、延迟分钟、标题模板、启停；
 * - 逻辑字段（action / closeTaskTypes / priority 等）由代码 DEF 决定，不在表单内；
 * - 与服务端 Create/UpdateStaffTaskRuleSchema strict 同款收窄。
 */
export function StaffTaskRuleForm({ form, isEdit, record }: StaffTaskRuleFormProps) {
  useEffect(() => {
    if (record) {
      form.setFieldsValue({
        name: record.name ?? '',
        eventType: record.eventType ?? '',
        taskType: record.taskType ?? CLOSE_TASK_TYPE_SENTINEL,
        enabled: record.enabled ?? true,
        delayMinutes: record.delayMinutes ?? 0,
        assignTo: record.assignTo ?? 'STORE',
        titleTemplate: record.titleTemplate ?? '',
      });
    } else if (!isEdit) {
      const first = STAFF_TASK_RULE_DEFS[0];
      form.setFieldsValue({
        name: '',
        eventType: first.eventType,
        taskType: first.taskType ?? CLOSE_TASK_TYPE_SENTINEL,
        enabled: true,
        delayMinutes: first.delayMinutes,
        assignTo: first.assignTo,
        titleTemplate: first.titleTemplate,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, isEdit]);

  const eventType = Form.useWatch('eventType', form);
  const taskType = Form.useWatch('taskType', form);
  const taskTypeOptions = useMemo(() => taskTypeOptionsFor(eventType), [eventType]);
  const matchedDef = findDef(eventType, taskType);
  const currentTaskTypeLabel =
    taskType && taskType !== CLOSE_TASK_TYPE_SENTINEL
      ? (COPILOT_TASK_TYPE_META[taskType]?.label ?? taskType)
      : '关闭规则（无任务类型）';

  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '规则名',
      type: 'input',
      maxLength: 100,
      placeholder: '留空沿用系统默认规则名',
    },
    {
      key: 'eventType',
      label: '触发事件',
      type: 'custom',
      render: () => (
        <Form.Item
          name="eventType"
          label="触发事件"
          rules={[{ required: true, message: '请选择触发事件' }]}
          extra="仅可选择系统已注册的事件（事件白名单与触发逻辑在代码中定义）。"
        >
          <Select
            showSearch
            optionFilterProp="label"
            options={EVENT_TYPE_OPTIONS}
            placeholder="选择触发事件"
            onChange={(value: string) => {
              const first = STAFF_TASK_RULE_DEFS.find((d) => d.eventType === value);
              form.setFieldValue(
                'taskType',
                first ? (first.taskType ?? CLOSE_TASK_TYPE_SENTINEL) : undefined,
              );
            }}
          />
        </Form.Item>
      ),
    },
    {
      key: 'taskType',
      label: '任务类型',
      type: 'custom',
      render: () => (
        <Form.Item
          name="taskType"
          label="任务类型"
          rules={[{ required: true, message: '请选择任务类型' }]}
          extra={
            matchedDef
              ? (matchedDef.description ??
                `系统注册：${matchedDef.name}（动作 ${matchedDef.action}）`)
              : '同事件下仅可选择系统已注册的任务类型组合。'
          }
        >
          <Select options={taskTypeOptions} placeholder="选择任务类型" />
        </Form.Item>
      ),
    },
    {
      key: 'assignTo',
      label: '派给谁',
      type: 'select',
      required: true,
      options: ASSIGN_TO_OPTIONS,
      tooltip: '解析优先级恒为「美容师 → 门店」：事件带美容师时优先派到人',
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
          extra="事件发生后延迟 N 分钟生成任务；0 = 立即，1440 = 1 天，上限 90 天。"
        >
          <InputNumber min={0} max={129600} style={{ width: 200 }} addonAfter="分钟" />
        </Form.Item>
      ),
    },
    {
      key: 'titleTemplate',
      label: '任务标题模板',
      type: 'textarea',
      required: true,
      maxLength: 500,
      tooltip:
        '支持变量 {{customerName}} {{productName}} {{storeName}} {{transferNo}} 等；变量缺失时按兜底文案渲染（顾客称呼兜底为「顾客」）。改模板只影响之后生成的任务。',
      placeholder: '{{customerName}} 领取了到店券，请准备接待（{{storeName}}）',
    },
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
  ];

  return (
    <>
      {isEdit && (
        <div style={{ background: '#f6f5f8', borderRadius: 8, padding: '10px 12px' }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            当前规则：{matchedDef?.name ?? '未注册组合'} · 任务类型 {currentTaskTypeLabel}
            {matchedDef ? ` · 动作 ${matchedDef.action}` : ''}
          </Typography.Text>
        </div>
      )}
      <StandardForm form={form} isEdit={isEdit} fields={fields} />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        保存即时生效：规则引擎每次事件处理都会现读这里的配置（无缓存）。
      </Typography.Text>
    </>
  );
}
