import { useMemo } from 'react';
import { Alert, Form, Input, InputNumber, Segmented, Select, Space, Spin, Typography } from 'antd';
import { useWatch } from 'antd/es/form/Form';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AgentProfileSceneKeySchema, LlmSceneKeyLabels } from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/** sceneKey 枚举的中文展示（单源 shared LlmSceneKeyLabels，新增场景必须先扩枚举再补标签） */
const SCENE_KEY_OPTIONS = AgentProfileSceneKeySchema.options
  .filter((value) => value !== 'welcome_msg')
  .map((value) => ({
    value,
    label: LlmSceneKeyLabels[value],
  }));

/**
 * AI 场景（Agent）配置创建/编辑表单（StandardForm 声明式）
 * - sceneKey 寻址键仅创建可填（消费方按场景键查找）
 * - personaPrompt：人设叠加段（append 在场景协议骨架尾部，不会破坏回复协议）
 * - thinkingEnabled：思考开关（推理模型思考会消耗输出预算）
 * - llmModel：关联 LLM 后从其 /models 拉取模型列表下拉选择；未关联时手填
 */
/** 工具循环预算覆盖的双输入控件（null = 场景默认值；两框全空 → null） */
function LoopParamsControl({
  value,
  onChange,
}: {
  value?: { maxTurns?: number; totalTimeoutMs?: number } | null;
  onChange?: (v: { maxTurns?: number; totalTimeoutMs?: number } | null) => void;
}) {
  const emit = (patch: { maxTurns?: number; totalTimeoutMs?: number }) => {
    const merged = { ...value, ...patch };
    const cleaned: { maxTurns?: number; totalTimeoutMs?: number } = {};
    if (merged.maxTurns != null) cleaned.maxTurns = merged.maxTurns;
    if (merged.totalTimeoutMs != null) cleaned.totalTimeoutMs = merged.totalTimeoutMs;
    onChange?.(Object.keys(cleaned).length ? cleaned : null);
  };
  return (
    <Space size="middle" wrap>
      <span>
        轮数上限{' '}
        <InputNumber
          min={1}
          max={10}
          precision={0}
          style={{ width: 90 }}
          placeholder="默认"
          value={value?.maxTurns}
          onChange={(v) => emit({ maxTurns: v ?? undefined })}
        />
      </span>
      <span>
        总时限(ms){' '}
        <InputNumber
          min={5000}
          max={300000}
          step={1000}
          style={{ width: 130 }}
          placeholder="默认"
          value={value?.totalTimeoutMs}
          onChange={(v) => emit({ totalTimeoutMs: v ?? undefined })}
        />
      </span>
    </Space>
  );
}

/** 消费工具循环的场景（其余场景不展示工具配置字段） */
const TOOL_LOOP_SCENES = ['kf_reception', 'boss_insight', 'staff_chat', 'mall_assistant'];

/** 场景 → 工具注册表 scope（与后端 agentTools.getMany scope 对齐） */
type ToolsScope = 'boss' | 'kf' | 'staff' | 'mall';
const SCENE_TOOLS_SCOPE: Record<string, ToolsScope> = {
  kf_reception: 'kf',
  boss_insight: 'boss',
  staff_chat: 'staff',
  mall_assistant: 'mall',
};

/** 注册表展示名（tooltip 用） */
const REGISTRY_LABELS: Record<ToolsScope, string> = {
  boss: '经营洞察',
  kf: 'KF 顾客自助查询',
  staff: '员工端助手（小芬）',
  mall: '商城导购',
};

/** 平台分组展示（与后端 AgentToolDef.platform 对齐） */
const PLATFORM_LABELS: Record<string, string> = { meiliclub: '品牌商城', itemcode: '一物一码' };

/** 工具白名单三态值（即 AgentProfile.tools 契约，无适配层）：null=不限 / {allow:[]}=关闭 / {allow:[...]}=自选 */
type ToolsValue = { allow?: string[] } | null | undefined;

/**
 * 工具白名单三态控件：不限（注册表全量）/ 自选白名单 / 关闭（单次直答）。
 * 「关闭」= 全禁工具，场景壳据此走单次生成降级链（不查实时数据）；
 * 「自选」切换时默认预选全部工具供剔除，剔除到空即等同关闭。
 */
function ToolsModeControl({
  value,
  onChange,
  groups,
  allNames,
  loading,
}: {
  value?: ToolsValue;
  onChange?: (v: Exclude<ToolsValue, undefined>) => void;
  groups: Array<{ label: string; options: Array<{ value: string; label: string }> }>;
  allNames: string[];
  loading?: boolean;
}) {
  const mode: 'unlimited' | 'custom' | 'off' =
    value == null ? 'unlimited' : (value.allow?.length ?? 0) > 0 ? 'custom' : 'off';
  return (
    <Space direction="vertical" style={{ width: '100%' }} size={8}>
      <Segmented
        disabled={loading}
        value={mode}
        onChange={(m) => {
          if (m === 'unlimited') onChange?.(null);
          else if (m === 'off') onChange?.({ allow: [] });
          else onChange?.({ allow: allNames });
        }}
        options={[
          { value: 'unlimited', label: '不限（全部工具）' },
          { value: 'custom', label: '自选白名单' },
          { value: 'off', label: '关闭（单次直答）' },
        ]}
      />
      {mode === 'custom' && (
        <Select
          mode="multiple"
          allowClear
          loading={loading}
          placeholder="选择允许调用的工具"
          value={value?.allow ?? []}
          onChange={(allow) => onChange?.({ allow })}
          options={groups}
          filterOption={(input, option) =>
            (option?.label ?? '').toString().toLowerCase().includes(input.toLowerCase())
          }
        />
      )}
      {mode === 'off' && (
        <Typography.Text type="warning">
          不调用任何业务工具，AI 仅凭对话上下文单次生成（不再查实时数据）。
        </Typography.Text>
      )}
    </Space>
  );
}

export function AgentProfileForm({ form, isEdit }: FormProps) {
  const llmConfigId = useWatch('llmConfigId', form);
  // sceneKey 字段在编辑态被 showOnlyInCreate 卸载，useWatch 不可靠 → store 直读兜底
  const sceneKey = useWatch('sceneKey', form) ?? form.getFieldValue('sceneKey');
  const showToolFields = TOOL_LOOP_SCENES.includes(sceneKey);
  // welcome_msg 已改为固定文案（不调 LLM），文案改由「加好友欢迎语」页维护
  const isFixedCopyScene = sceneKey === 'welcome_msg';

  // 工具清单数据源：按场景选对应注册表（agentTools.getMany scope，映射见 SCENE_TOOLS_SCOPE）
  const toolsScope = SCENE_TOOLS_SCOPE[sceneKey] ?? 'boss';
  const toolsQuery = useQuery({
    queryKey: ['agentTools', 'getMany', toolsScope],
    queryFn: async () => {
      const res: LooseValue = await (getTrpcClient() as LooseValue).agentTools.getMany.query({
        scope: toolsScope,
      });
      return (res?.items ?? []) as Array<{ name: string; label: string; platform: string }>;
    },
    enabled: showToolFields,
  });
  const allToolNames = useMemo(() => (toolsQuery.data ?? []).map((t) => t.name), [toolsQuery.data]);
  const toolGroups = useMemo(
    () =>
      ['meiliclub', 'itemcode']
        .map((platform) => ({
          label: PLATFORM_LABELS[platform] ?? platform,
          options: (toolsQuery.data ?? [])
            .filter((t) => (t.platform ?? 'meiliclub') === platform)
            .map((t) => ({ value: t.name, label: `${t.label}（${t.name}）` })),
        }))
        .filter((g) => g.options.length > 0),
    [toolsQuery.data],
  );

  // 关联 LLM 变化 → 拉取该接入的模型列表（llmConfig.listModels，Bearer 该记录 apiKey）。
  // 数据完全由 llmConfigId 派生（queryKey 缓存隔离 + enabled 门控），无 effect/setState。
  const modelsQuery = useQuery({
    queryKey: ['llmConfig', 'listModels', llmConfigId],
    queryFn: async () => {
      const res: LooseValue = await (getTrpcClient() as LooseValue).llmConfig.listModels.query({
        id: llmConfigId as string,
      });
      return ((res?.models ?? []) as Array<{ id: string; name?: string }>).map((m) => ({
        value: m.id,
        label: m.name && m.name !== m.id ? `${m.name}（${m.id}）` : m.id,
      }));
    },
    enabled: Boolean(llmConfigId),
  });

  const modelOptions = llmConfigId ? (modelsQuery.data ?? []) : [];
  const modelsLoading = Boolean(llmConfigId) && modelsQuery.isPending;
  const modelsError = modelsQuery.isError ? (modelsQuery.error?.message ?? '拉取失败') : null;

  const sceneKeyField: FieldDefinition = {
    key: 'sceneKey',
    label: '场景键',
    type: 'select',
    required: true,
    showOnlyInCreate: true,
    options: SCENE_KEY_OPTIONS,
    tooltip: `程序寻址键（新增场景需后端先扩枚举）：${AgentProfileSceneKeySchema.options
      .map((k) => `${k} ${LlmSceneKeyLabels[k]}`)
      .join(' / ')}`,
  };
  const nameField: FieldDefinition = {
    key: 'name',
    label: '名称',
    type: 'input',
    required: true,
    placeholder: '如：客服接待人设',
    maxLength: 50,
  };

  const aiFields: FieldDefinition[] = [
    {
      key: 'enabled',
      label: '启用',
      type: 'switch',
      valuePropName: 'checked',
      initialValue: true,
      tooltip: '停用后该场景不使用 AI 配置',
    },
    {
      key: 'personaPrompt',
      label: '人设提示词',
      type: 'textarea',
      tooltip:
        '叠加在场景协议骨架之上的人设与语气要求（如称呼偏好、口头禅）；留空则用系统默认。不会破坏回复协议',
      maxLength: 8000,
      placeholder: '如：语气亲切自然，称呼客户为「亲爱的」，回复结尾可加一个合适的表情…',
    },
    {
      key: 'llmConfigId',
      label: '关联 LLM',
      type: 'select',
      resource: 'llmConfig',
      tooltip:
        '选择「LLM 接入」后本场景使用该接入的 API 地址/密钥/模型；留空跟随平台参数的「对话默认接入」',
      placeholder: '留空跟随「对话默认接入」',
    },
    {
      key: 'llmModel',
      label: '模型覆盖',
      type: 'custom',
      render: () =>
        llmConfigId ? (
          <Form.Item
            name="llmModel"
            label="模型覆盖"
            tooltip="从关联 LLM 拉取的可用模型中选择；留空使用该接入的默认模型"
          >
            <Select
              showSearch
              allowClear
              loading={modelsLoading}
              placeholder="留空使用该接入的默认模型"
              options={modelOptions}
              filterOption={(input, option) =>
                (option?.label ?? '').toString().toLowerCase().includes(input.toLowerCase())
              }
              notFoundContent={
                modelsLoading ? (
                  <Spin size="small" />
                ) : modelsError ? (
                  <span style={{ color: '#cf1322' }}>{modelsError}</span>
                ) : (
                  '该接入未返回模型'
                )
              }
            />
          </Form.Item>
        ) : (
          <Form.Item
            name="llmModel"
            label="模型覆盖"
            tooltip="未关联 LLM 时手填模型名；留空用「对话默认接入」的默认模型（未选接入时回退历史全局模型）"
          >
            <Input placeholder="如：deepseek-chat" maxLength={100} />
          </Form.Item>
        ),
    },
    {
      key: 'thinkingEnabled',
      label: '思考开关',
      type: 'custom',
      // 三态双向转换：null（跟随默认）↔ 'default'，true/false ↔ 'on'/'off'
      render: () => (
        <Form.Item
          name="thinkingEnabled"
          label="思考开关"
          tooltip="推理模型（如 deepseek-flash）会先思考再回答，思考消耗输出预算、变慢；关闭后直接出答案。默认跟随模型自身行为"
          getValueFromEvent={(v: string) => (v === 'on' ? true : v === 'off' ? false : null)}
          getValueProps={(v: boolean | null | undefined) => ({
            value: v === true ? 'on' : v === false ? 'off' : 'default',
          })}
        >
          <Select
            options={[
              { value: 'default', label: '跟随模型默认' },
              { value: 'on', label: '开启思考' },
              { value: 'off', label: '关闭思考' },
            ]}
          />
        </Form.Item>
      ),
    },
    {
      key: 'llmTemperature',
      label: '温度覆盖',
      type: 'number',
      min: 0,
      max: 2,
      precision: 1,
      tooltip: '留空使用场景默认值（接待 0.7 / 话术 0.7 / 标签 0.5 / 跟进 0.8；0-2 越高越发散）',
    },
    ...(showToolFields
      ? [
          {
            key: 'tools',
            label: '工具白名单',
            type: 'custom' as const,
            render: () => (
              <Form.Item
                name="tools"
                label="工具白名单"
                tooltip={`限制本场景 AI 可调用的业务查询工具。「关闭」= 全禁工具走单次生成（不查实时数据）；「自选」默认预选全部、可剔除，剔除到空即等同关闭。当前注册表：${REGISTRY_LABELS[toolsScope]}`}
              >
                <ToolsModeControl
                  groups={toolGroups}
                  allNames={allToolNames}
                  loading={toolsQuery.isPending}
                />
              </Form.Item>
            ),
          },
          {
            key: 'loopParams',
            label: '循环预算',
            type: 'custom' as const,
            render: () => (
              <Form.Item
                name="loopParams"
                label="循环预算"
                tooltip="工具循环轮数与总时限覆盖；留空用场景默认（接待 3 轮/30s，洞察 6 轮/90s，小芬 5 轮/60s）。客服/商城/员工端场景有硬上限（5 轮/60s），配置超出会被收紧"
              >
                <LoopParamsControl />
              </Form.Item>
            ),
          },
        ]
      : []),
  ];

  const fixedCopyNotice: FieldDefinition = {
    key: 'fixedCopyNotice',
    label: '固定文案场景',
    type: 'custom',
    render: () => (
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="该场景已改为固定文案（不调用 AI）"
        description={
          <span>
            加好友欢迎语文案请在 <Link to="/welcome-settings">加好友欢迎语</Link>{' '}
            页面统一维护；本场景不再使用 AI 生成 / 模型 / 思考开关等配置。
          </span>
        }
      />
    ),
  };

  const fields: FieldDefinition[] = [
    sceneKeyField,
    nameField,
    ...(isFixedCopyScene ? [fixedCopyNotice] : aiFields),
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
