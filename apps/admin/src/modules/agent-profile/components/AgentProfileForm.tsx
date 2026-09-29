import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';

/**
 * AI 场景配置创建/编辑表单（StandardForm 声明式）
 * - sceneKey 寻址键仅创建可填（消费方按场景键查找）
 * - personaPrompt：人设叠加段（KF 场景 append 在协议骨架尾部，不会破坏回复 JSON 协议）
 * - fallbackText：欢迎语 LLM 失败时的兜底模板，支持 {{nickname}} {{skuNames}} {{channel}}
 */
export function AgentProfileForm({ form, isEdit }: FormProps) {
  const fields: FieldDefinition[] = [
    {
      key: 'sceneKey',
      label: '场景键',
      type: 'input',
      required: true,
      showOnlyInCreate: true,
      tooltip:
        '程序寻址键（snake_case），已用：kf_reception（客服接待）/ welcome_msg（加好友欢迎语）',
      pattern: /^[a-z][a-z0-9_]*$/,
      maxLength: 50,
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
      key: 'llmModel',
      label: '模型覆盖',
      type: 'input',
      tooltip: '留空使用平台参数里的全局模型（LLM_MODEL）',
      maxLength: 100,
      placeholder: '如：deepseek-chat',
    },
    {
      key: 'llmTemperature',
      label: '温度覆盖',
      type: 'number',
      min: 0,
      max: 2,
      precision: 1,
      tooltip: '留空使用调用方默认值（0-2，越高越发散）',
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
