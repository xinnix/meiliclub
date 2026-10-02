import { useEffect, useState } from 'react';
import { Form, Input, Select, Spin } from 'antd';
import { useWatch } from 'antd/es/form/Form';
import { AgentProfileSceneKeySchema } from '@wesale/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

interface ModelOption {
  value: string;
  label: string;
}

/** sceneKey 枚举的中文展示（与 shared AgentProfileSceneKeySchema 对齐，新增场景须扩枚举） */
const SCENE_KEY_OPTIONS = AgentProfileSceneKeySchema.options.map((value) => ({
  value,
  label: {
    kf_reception: '客服接待（微信客服）',
    welcome_msg: '加好友欢迎语',
    copilot_copy: '侧边栏话术生成',
    contact_tags: '用户画像标签',
    moment_post: '朋友圈文案',
  }[value],
}));

/**
 * AI 场景（Agent）配置创建/编辑表单（StandardForm 声明式）
 * - sceneKey 寻址键仅创建可填（消费方按场景键查找）
 * - personaPrompt：人设叠加段（append 在场景协议骨架尾部，不会破坏回复协议）
 * - thinkingEnabled：思考开关（推理模型思考会消耗输出预算）
 * - llmModel：关联 LLM 后从其 /models 拉取模型列表下拉选择；未关联时手填
 */
export function AgentProfileForm({ form, isEdit }: FormProps) {
  const llmConfigId = useWatch('llmConfigId', form);
  const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  // 关联 LLM 变化 → 拉取该接入的模型列表（llmConfig.listModels，Bearer 该记录 apiKey）
  useEffect(() => {
    if (!llmConfigId) {
      setModelOptions([]);
      setModelsError(null);
      return;
    }
    let cancelled = false;
    setModelsLoading(true);
    setModelsError(null);
    (getTrpcClient() as any).llmConfig.listModels
      .query({ id: llmConfigId })
      .then((res: any) => {
        if (cancelled) return;
        setModelOptions(
          (res?.models ?? []).map((m: { id: string; name?: string }) => ({
            value: m.id,
            label: m.name && m.name !== m.id ? `${m.name}（${m.id}）` : m.id,
          })),
        );
      })
      .catch((e: any) => {
        if (cancelled) return;
        setModelOptions([]);
        setModelsError(e?.message ?? '拉取失败');
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [llmConfigId]);

  const fields: FieldDefinition[] = [
    {
      key: 'sceneKey',
      label: '场景键',
      type: 'select',
      required: true,
      showOnlyInCreate: true,
      options: SCENE_KEY_OPTIONS,
      tooltip:
        '程序寻址键（新增场景需后端先扩枚举）：kf_reception 客服接待 / welcome_msg 加好友欢迎语 / copilot_copy 侧边栏话术生成 / contact_tags 用户画像标签 / moment_post 朋友圈文案',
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
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
