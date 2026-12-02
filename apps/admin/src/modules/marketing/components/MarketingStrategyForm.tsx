import { Form, Input, InputNumber, Select } from 'antd';
import { EVENT_TYPES, EVENT_CATALOG } from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const actionOptions = [
  { value: 'GRANT_POINTS', label: '送积分（自动入账）' },
  { value: 'GRANT_COUPON', label: '送兑换卡（自动入账）' },
  { value: 'SUGGEST_COUPON', label: '建议发兑换卡（销售确认）' },
];

const decisionModeOptions = [
  { value: 'RULE', label: '规则（命中即执行）' },
  { value: 'AI', label: 'AI 决策（个体判断，fail-closed）' },
];

const eventTypeOptions = EVENT_TYPES.map((type) => ({
  value: type,
  label: `${type} · ${EVENT_CATALOG[type]?.description ?? ''}`,
}));

/** 频控：嵌套对象 {perUserCount, perUserWindowDays}；两项一起填才生效 */
function FrequencyCapFields() {
  return (
    <Input.Group compact>
      <Form.Item
        name={['frequencyCap', 'perUserCount']}
        noStyle
        rules={[{ type: 'number', min: 1, max: 100, message: '1-100 次' }]}
      >
        <InputNumber min={1} max={100} placeholder="次数" style={{ width: '40%' }} />
      </Form.Item>
      <Form.Item
        name={['frequencyCap', 'perUserWindowDays']}
        noStyle
        rules={[{ type: 'number', min: 1, max: 365, message: '1-365 天' }]}
      >
        <InputNumber min={1} max={365} placeholder="窗口天数" style={{ width: '40%' }} />
      </Form.Item>
    </Input.Group>
  );
}

function buildFields(isEdit: boolean): FieldDefinition[] {
  return [
    {
      key: 'name',
      label: '策略名',
      type: 'input',
      required: true,
      rules: [{ max: 100, message: '名称最多100个字符' }],
      tooltip: '如「新人注册送积分」「新好友兑换卡破冰建议」',
    },
    {
      key: 'description',
      label: '描述',
      type: 'textarea',
      tooltip: '策略用途说明（仅管理端可见）',
    },
    {
      key: 'action',
      label: '动作',
      type: 'custom',
      tooltip:
        '创建后不可改（送积分/送兑换卡全自动入账到用户站内资产；建议发兑换卡只产建议由销售确认——触达红线）',
      render: () => (
        <Form.Item name="action" label="动作" rules={[{ required: true, message: '请选择动作' }]}>
          <Select options={actionOptions} disabled={isEdit} placeholder="选择动作" />
        </Form.Item>
      ),
    },
    {
      key: 'triggerEventType',
      label: '触发事件',
      type: 'select',
      required: true,
      options: eventTypeOptions,
      tooltip:
        '统一事件流埋点（EVENT_CATALOG）；策略启用后事件命中即触发（引擎开关需在平台参数打开）',
    },
    {
      key: 'decisionMode',
      label: '决策模式',
      type: 'select',
      options: decisionModeOptions,
      initialValue: 'RULE',
      tooltip:
        'RULE=事件命中即执行；AI=逐主体判断是否值得发放（场景 marketing_decision 需启用，LLM 不可用时自动跳过不发放）',
    },
    {
      key: 'grantPointsAmount',
      label: '积分数量',
      type: 'number',
      min: 1,
      required: true,
      watchDependency: 'action',
      showCondition: (value) => value === 'GRANT_POINTS',
      tooltip: '发放给触发用户的积分（PointsLedger 记账可追溯，幂等防重复）',
    },
    {
      key: 'couponTemplateId',
      label: '兑换卡模板',
      type: 'select',
      required: true,
      resource: 'coupon.template',
      resourceFilter: { field: 'status', value: 'ACTIVE' },
      watchDependency: 'action',
      showCondition: (value) => value === 'SUGGEST_COUPON' || value === 'GRANT_COUPON',
      tooltip:
        '送兑换卡：自动发放到用户小程序「我的兑换卡」，仅归属本人可兑换；建议发卡：AI 建议销售定向发放（0 元核销绑定商品；模板需为启用态）',
    },
    {
      key: 'isWelcomeDefault',
      label: '全局默认欢迎福利',
      type: 'switch',
      valuePropName: 'checked',
      initialValue: false,
      watchDependency: 'action',
      showCondition: (value) => value === 'SUGGEST_COUPON',
      tooltip:
        '设为全局默认后，无活码归因的加好友（扫销售名片/搜索等直加）随欢迎语自动发券，每位客户至多一次；活码绑定优先于全局默认；同一时刻仅一条策略持有此标记（互斥翻转）；启用期间引擎不再对加好友事件产券建议（防双份券）',
    },
    {
      key: 'aiPrompt',
      label: 'AI 判断指令',
      type: 'textarea',
      maxLength: 4000,
      watchDependency: 'decisionMode',
      showCondition: (value) => value === 'AI',
      tooltip: '叠加在决策协议之上的运营补充指令，如「仅对未购买过的客户发放」',
    },
    {
      key: 'frequencyCap',
      label: '频控（可选）',
      type: 'custom',
      tooltip:
        '同一主体在窗口天数内最多发放 N 次；留空不限。加好友事件按日去重，次日重加会再触发——券类策略建议配 1 次/365 天',
      render: () => (
        <Form.Item label="频控（可选）" required={false}>
          <FrequencyCapFields />
        </Form.Item>
      ),
    },
    {
      key: 'status',
      label: '状态',
      type: 'select',
      options: [
        { value: 'ENABLED', label: '启用' },
        { value: 'DISABLED', label: '停用' },
        { value: 'ARCHIVED', label: '归档' },
      ],
      initialValue: 'ENABLED',
      tooltip: '停用后不再响应事件（历史不补发）',
    },
  ];
}

export function MarketingStrategyForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={buildFields(isEdit)} />;
}
