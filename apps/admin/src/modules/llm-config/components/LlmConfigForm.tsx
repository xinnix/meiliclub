import { Form, Input } from 'antd';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';

/**
 * LLM 接入配置创建/编辑表单（StandardForm 声明式）
 * - apiKey 用 Password 输入遮显（值随 getOne 回显便于修改；编辑留空 = 不修改，由后端 zod preprocess 处理）
 */
export function LlmConfigForm({ form, isEdit }: FormProps) {
  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      placeholder: '如：DeepSeek 官方',
      maxLength: 50,
    },
    {
      key: 'apiUrl',
      label: 'API 地址',
      type: 'input',
      required: true,
      placeholder: 'https://api.deepseek.com',
      maxLength: 500,
      tooltip: 'OpenAI 兼容 /chat/completions 的 base 地址（不含 /chat/completions）',
    },
    {
      key: 'apiKey',
      label: 'API Key',
      type: 'custom',
      // custom 类型完全接管：自带 Form.Item（StandardForm 不再外包）
      render: () => (
        <Form.Item
          name="apiKey"
          label="API Key"
          rules={isEdit ? [] : [{ required: true, message: '请输入API Key' }]}
        >
          <Input.Password
            placeholder={isEdit ? '留空表示不修改' : 'sk-…'}
            autoComplete="new-password"
            maxLength={200}
          />
        </Form.Item>
      ),
    },
    {
      key: 'model',
      label: '模型',
      type: 'input',
      required: true,
      placeholder: '如：deepseek-chat',
      maxLength: 100,
      tooltip: '该接入默认使用的模型名；AI 场景的「模型覆盖」可再覆盖',
    },
    {
      key: 'enabled',
      label: '启用',
      type: 'switch',
      valuePropName: 'checked',
      initialValue: true,
      tooltip: '停用后引用该接入的 AI 场景回落平台参数的全局 LLM',
    },
    {
      key: 'inputPricePer1M',
      label: '输入单价（元/百万 tokens）',
      type: 'number',
      min: 0,
      max: 10000,
      tooltip:
        '用于「AI 用量」看板的成本归因；留空回退平台参数的默认输入单价。仅核算展示，不参与计费',
      placeholder: '如 DeepSeek-chat 输入 2',
    },
    {
      key: 'outputPricePer1M',
      label: '输出单价（元/百万 tokens）',
      type: 'number',
      min: 0,
      max: 10000,
      tooltip: '同上，输出 token 单价',
      placeholder: '如 DeepSeek-chat 输出 8',
    },
    {
      key: 'remark',
      label: '备注',
      type: 'textarea',
      maxLength: 500,
      placeholder: '如：主用接入；备用于客服接待',
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
