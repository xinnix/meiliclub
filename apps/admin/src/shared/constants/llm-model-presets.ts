import type { AutoCompleteProps } from 'antd';

/**
 * LLM 接入表单的预设模型候选（按厂商分组）。
 *
 * 仅是「常用默认项」建议清单，不是枚举校验：
 *   - 后端 schema 仍接受任意模型名（网关 one-api/new-api、Ollama 本地模型、厂商新模型），
 *     表单用 AutoComplete 保留下动手输能力；
 *   - 全局兜底默认是 deepseek-chat（llm-client.service 的 `|| 'deepseek-chat'`），
 *     与平台参数 LLM_MODEL 缺省一致。
 */
export const LLM_MODEL_PRESETS: NonNullable<AutoCompleteProps['options']> = [
  {
    label: 'DeepSeek（全局兜底默认）',
    options: [{ value: 'deepseek-chat' }, { value: 'deepseek-reasoner' }],
  },
  {
    label: '通义千问 Qwen（DashScope 兼容模式）',
    options: [{ value: 'qwen-max' }, { value: 'qwen-plus' }, { value: 'qwen-turbo' }],
  },
  {
    label: '智谱 GLM',
    options: [{ value: 'glm-4-plus' }, { value: 'glm-4-air' }, { value: 'glm-4-flash' }],
  },
  {
    label: 'Moonshot Kimi',
    options: [
      { value: 'moonshot-v1-8k' },
      { value: 'moonshot-v1-32k' },
      { value: 'moonshot-v1-128k' },
    ],
  },
  {
    label: 'OpenAI',
    options: [
      { value: 'gpt-4o' },
      { value: 'gpt-4o-mini' },
      { value: 'gpt-4.1' },
      { value: 'gpt-4.1-mini' },
    ],
  },
];
