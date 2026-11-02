import { Form, Input, InputNumber, Select, Space, Spin } from 'antd';
import { useWatch } from 'antd/es/form/Form';
import { useQuery } from '@tanstack/react-query';
import { AgentProfileSceneKeySchema } from '@wesale/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/** sceneKey 枚举的中文展示（与 shared AgentProfileSceneKeySchema 对齐，新增场景须扩枚举） */
const SCENE_KEY_OPTIONS = AgentProfileSceneKeySchema.options.map((value) => ({
  value,
  label: {
    kf_reception: '客服接待（微信客服）',
    kf_intent: '客服意图分类（微信客服）',
    kf_handoff: '客服转接交接摘要（微信客服）',
    welcome_msg: '加好友欢迎语',
    copilot_copy: '侧边栏话术生成',
    contact_tags: '用户画像标签',
    moment_post: '朋友圈文案',
    boss_insight: '经营洞察助手',
    customer_profile: '客户画像',
    kf_query_fix: '客服检索查询改写',
  }[value],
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
const TOOL_LOOP_SCENES = ['kf_reception', 'boss_insight'];

export function AgentProfileForm({ form, isEdit }: FormProps) {
  const llmConfigId = useWatch('llmConfigId', form);
  // sceneKey 字段在编辑态被 showOnlyInCreate 卸载，useWatch 不可靠 → store 直读兜底
  const sceneKey = useWatch('sceneKey', form) ?? form.getFieldValue('sceneKey');
  const showToolFields = TOOL_LOOP_SCENES.includes(sceneKey);

  // 工具清单数据源：kf_reception 用 KF 注册表，boss_insight 用 boss 注册表（agentTools.getMany scope）
  const toolsScope = sceneKey === 'kf_reception' ? 'kf' : 'boss';
  const toolsQuery = useQuery({
    queryKey: ['agentTools', 'getMany', toolsScope],
    queryFn: async () => {
      const res: LooseValue = await (getTrpcClient() as LooseValue).agentTools.getMany.query({
        scope: toolsScope,
      });
      return ((res?.items ?? []) as Array<{ name: string; label: string }>).map((t) => ({
        value: t.name,
        label: `${t.label}（${t.name}）`,
      }));
    },
    enabled: showToolFields,
  });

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

  const fields: FieldDefinition[] = [
    {
      key: 'sceneKey',
      label: '场景键',
      type: 'select',
      required: true,
      showOnlyInCreate: true,
      options: SCENE_KEY_OPTIONS,
      tooltip:
        '程序寻址键（新增场景需后端先扩枚举）：kf_reception 客服接待 / kf_intent 客服意图分类 / kf_handoff 客服转接交接摘要 / welcome_msg 加好友欢迎语 / copilot_copy 侧边栏话术生成 / contact_tags 用户画像标签 / moment_post 朋友圈文案 / boss_insight 经营洞察助手 / customer_profile 客户画像 / kf_query_fix 客服检索查询改写',
    },
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      placeholder: '如：客服接待人设',
      maxLength: 50,
    },
    {
      key: 'enabled',
      label: '启用',
      type: 'switch',
      valuePropName: 'checked',
      initialValue: true,
      tooltip: '停用后该场景不使用 AI 配置（欢迎语场景停用 = 不发送欢迎语）',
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
      key: 'fallbackText',
      label: '欢迎语兜底模板',
      type: 'textarea',
      tooltip:
        '仅 welcome_msg 场景使用：LLM 生成失败时的兜底文案，支持变量 {{nickname}}（客户称呼）、{{skuNames}}（已购产品）、{{channel}}（来源渠道）',
      maxLength: 2000,
      placeholder: '您好呀～我是您的专属顾问，很高兴认识你！',
    },
    {
      key: 'llmConfigId',
      label: '关联 LLM',
      type: 'select',
      resource: 'llmConfig',
      tooltip: '选择「LLM 接入」后本场景使用该接入的 API 地址/密钥/模型；留空用平台参数的全局 LLM',
      placeholder: '留空使用平台参数的全局 LLM',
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
            tooltip="未关联 LLM 时手填模型名；留空使用平台参数里的全局模型（LLM_MODEL）"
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
                tooltip={`限制本场景 AI 可调用的业务查询工具；未修改时保持「不限」。注意：显式清空全部后保存 = 全禁工具（客服将走单次生成，不再查实时数据）。当前注册表：${toolsScope === 'kf' ? 'KF 顾客自助查询' : '经营洞察'}`}
                getValueFromEvent={(v: string[] | undefined) => ({ allow: v ?? [] })}
                getValueProps={(v: { allow?: string[] } | null | undefined) => ({
                  value: v?.allow ?? [],
                })}
              >
                <Select
                  mode="multiple"
                  allowClear
                  loading={toolsQuery.isPending}
                  placeholder="不选 = 不限制（全部工具）"
                  options={toolsQuery.data ?? []}
                  filterOption={(input, option) =>
                    (option?.label ?? '').toString().toLowerCase().includes(input.toLowerCase())
                  }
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
                tooltip="工具循环轮数与总时限覆盖；留空用场景默认（接待 3 轮/30s，洞察 6 轮/90s）。客服场景有硬上限（5 轮/60s），配置超出会被收紧"
              >
                <LoopParamsControl />
              </Form.Item>
            ),
          },
        ]
      : []),
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
