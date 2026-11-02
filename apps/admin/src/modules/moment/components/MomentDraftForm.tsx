import { Form, Select } from 'antd';
import { useList } from '@refinedev/core';
import type { LooseValue } from '../../../types/api';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { AiCopyPanel } from './AiCopyPanel';

/**
 * 朋友圈草稿创建/编辑表单（StandardForm 声明式 + custom 插槽）
 * - AI 生成面板：读取 purpose/productId 生成 3 版文案，点选回填 content
 * - 发表成员：employee 数据源多选，value 用 wecomUserid（企微 add_moment_task 的 sender_list）
 * - 配图：仅 JPG/PNG（企微 upload_attachment 限制），≤9 张
 */
export function MomentDraftForm({ form, isEdit }: FormProps) {
  const { result } = useList({ resource: 'employee', pagination: { pageSize: 100 } });
  const memberOptions = (result?.data ?? []).map((e) => ({
    label: e.name,
    value: e.wecomUserid,
  }));
  const { result: productResult } = useList({ resource: 'product', pagination: { pageSize: 100 } });
  const productOptions = (productResult?.data ?? []).map((p: LooseValue) => ({
    label: p.name,
    value: p.id,
  }));

  const fields: FieldDefinition[] = [
    {
      key: 'title',
      label: '标题',
      type: 'input',
      required: true,
      placeholder: '内部管理用，不会发到朋友圈',
      maxLength: 50,
    },
    {
      key: 'purpose',
      label: '营销目的/主题',
      type: 'textarea',
      tooltip: 'AI 生成文案的依据：这条朋友圈要达成什么（上新/活动/关怀），写越具体生成越准',
      placeholder: '例：推广新款精华，主打换季敏感肌修护，语气亲切像朋友分享',
      maxLength: 2000,
    },
    {
      key: 'productId',
      label: '关联商品',
      type: 'select',
      options: productOptions,
      tooltip: '选填；AI 生成文案时参考商品卖点',
      placeholder: '选择商品（选填）',
    },
    {
      key: 'aiPanel',
      label: 'AI 生成文案',
      type: 'custom',
      render: () => <AiCopyPanel form={form} />,
    },
    {
      key: 'content',
      label: '朋友圈文案',
      type: 'textarea',
      required: true,
      tooltip: '企微上限 2000 字（4000 字节，中文每字占 3 字节），下发时服务端校验',
      placeholder: '可直接手写，或用上方 AI 生成后挑选回填',
      maxLength: 2000,
    },
    {
      key: 'images',
      label: '配图',
      type: 'uploadMultiple',
      uploadType: 'moment_draft',
      accept: 'image/jpeg,image/png',
      maxCount: 9,
      maxFileSize: 10 * 1024 * 1024,
      tooltip: '仅 JPG/PNG，最多 9 张（企微限制）；尺寸建议长边 ≤10800px、短边 ≤1080px',
    },
    {
      key: 'receiverUserids',
      label: '发表成员',
      type: 'custom',
      tooltip: '任务将推送给所选成员，由其在企微客户端确认后发表；不选 = 应用可见范围全部成员',
      render: () => (
        <Form.Item
          name="receiverUserids"
          label="发表成员"
          tooltip="任务将推送给所选成员，由其在企微客户端确认后发表；不选 = 应用可见范围全部成员"
        >
          <Select
            mode="multiple"
            options={memberOptions}
            placeholder="选择企微成员（不选 = 可见范围全员）"
            allowClear
            showSearch
            optionFilterProp="label"
          />
        </Form.Item>
      ),
    },
  ];

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
