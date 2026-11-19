import { Form, Input, Select, Switch } from 'antd';
import type { LooseValue } from '../../../types/api';

interface WecomConfigFormProps {
  form: LooseValue;
  isEdit: boolean;
}

export const WecomConfigForm = ({ form, isEdit }: WecomConfigFormProps) => {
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
        label="自建应用回调 Token"
        extra="企微管理后台 → 应用管理 → 本应用 → 接收消息 页生成（与平台参数「微信客服接入」的客服回调 Token 是两个应用的，不能互填）"
        rules={[{ required: true, message: '请输入回调 Token' }]}
      >
        <Input placeholder="在企业微信后台配置的 Token" />
      </Form.Item>

      <Form.Item
        name="encodingAESKey"
        label="自建应用回调 EncodingAESKey"
        extra="同上，43 个字符"
        rules={[
          { required: !isEdit, message: '请输入 EncodingAESKey' },
          { len: 43, message: 'EncodingAESKey 必须为 43 个字符' },
        ]}
      >
        <Input placeholder={isEdit ? '已设置，留空则不修改' : '43个字符的 EncodingAESKey'} />
      </Form.Item>

      <Form.Item
        name="memberUserids"
        label="接待成员白名单"
        extra="企微 userid，输入后回车添加；白名单内的成员可登录企微侧边栏 Copilot"
      >
        <Select
          mode="tags"
          open={false}
          tokenSeparators={[',']}
          placeholder="输入企微 userid 后回车，如 xinnix"
        />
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
