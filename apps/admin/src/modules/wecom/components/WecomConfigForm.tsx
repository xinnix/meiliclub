import { Form, Input, Switch } from 'antd';

interface WecomConfigFormProps {
  form: any;
}

export const WecomConfigForm = ({ form }: WecomConfigFormProps) => {
  return (
    <Form form={form} layout="vertical">
      <Form.Item
        name="name"
        label="应用名称"
        rules={[{ required: true, message: '请输入应用名称' }]}
      >
        <Input placeholder="例如：客服助手" />
      </Form.Item>

      <Form.Item
        name="corpId"
        label="企业 ID (CorpId)"
        rules={[{ required: true, message: '请输入企业ID' }]}
      >
        <Input placeholder="例如：ww1234567890abcdef" />
      </Form.Item>

      <Form.Item
        name="token"
        label="回调 Token"
        extra="企微管理后台 → 应用管理 → 自建应用 → 接收消息 页生成"
        rules={[{ required: true, message: '请输入回调 Token' }]}
      >
        <Input placeholder="在企业微信后台配置的 Token" />
      </Form.Item>

      <Form.Item
        name="encodingAESKey"
        label="EncodingAESKey"
        extra="同上，43 个字符"
        rules={[
          { required: true, message: '请输入 EncodingAESKey' },
          { len: 43, message: 'EncodingAESKey 必须为 43 个字符' },
        ]}
      >
        <Input placeholder="43个字符的 EncodingAESKey" />
      </Form.Item>

      <Form.Item name="description" label="描述">
        <Input.TextArea rows={3} placeholder="应用描述（可选）" />
      </Form.Item>

      <Form.Item name="isActive" label="启用" valuePropName="checked">
        <Switch />
      </Form.Item>
    </Form>
  );
};
