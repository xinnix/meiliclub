import { Form, InputNumber } from 'antd';
import { AgentProfileSceneKeySchema } from '@wesale/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { PipelineStepsField, validatePipelineDoc } from './PipelineStepsEditor';

/** v1 管线仅服务 KF 接待（interpreter 只消费 kf_reception；扩场景须先扩消费方） */
const PIPELINE_SCENE_OPTIONS = AgentProfileSceneKeySchema.options
  .filter((v) => v === 'kf_reception')
  .map((value) => ({ value, label: '客服接待（微信客服）' }));

/**
 * 接待管线创建/编辑表单（StandardForm 声明式 + steps 自定义编辑器）
 * - sceneKey 寻址键仅创建可填（interpreter 按场景键加载）
 * - version 隐藏域承载乐观锁：编辑时随 record 注入，提交时进 update data（服务端 409 冲突保护）
 * - steps 提交前跑 shared KfPipelineDocSchema.safeParse（结构不变式：generate/deliverReply/
 *   persistTurn 恰一个、顺序固定、branch 嵌套 ≤1）
 */
export function AgentPipelineForm({ form, isEdit }: FormProps) {
  const fields: FieldDefinition[] = [
    {
      key: 'sceneKey',
      label: '场景键',
      type: 'select',
      required: true,
      showOnlyInCreate: true,
      options: PIPELINE_SCENE_OPTIONS,
      tooltip:
        '管线挂载的接待场景（v1 仅客服接待）；AgentProfile 同名场景管 LLM 身份与人设，两者正交',
    },
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      maxLength: 50,
      placeholder: '如：微信客服接待管线',
    },
    {
      key: 'enabled',
      label: '启用',
      type: 'switch',
      valuePropName: 'checked',
      initialValue: true,
      tooltip: '停用后该场景落回内置硬编码流程（平台参数 KF_PIPELINE_ENABLED 是总开关）',
    },
    {
      key: 'version',
      label: '版本号（乐观锁）',
      type: 'custom',
      render: () => (
        <Form.Item name="version" hidden>
          <InputNumber />
        </Form.Item>
      ),
    },
    {
      key: 'steps',
      label: '步骤编排',
      type: 'custom',
      rules: [{ validator: (_rule: unknown, value: unknown) => validatePipelineDoc(value) }],
      render: () => (
        <Form.Item
          name="steps"
          label="步骤编排"
          rules={[{ validator: (_rule: unknown, value: unknown) => validatePipelineDoc(value) }]}
        >
          <PipelineStepsField />
        </Form.Item>
      ),
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
