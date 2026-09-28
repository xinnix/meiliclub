import { Form, Switch } from 'antd';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import { OSSUpload } from '../../../shared/components/OSSUpload';

const statusOptions = [
  { value: 'DRAFT', label: '草稿' },
  { value: 'PUBLISHED', label: '已发布' },
  { value: 'OFFLINE', label: '已下线' },
];

const fields: FieldDefinition[] = [
  {
    key: 'title',
    label: '标题',
    type: 'input',
    required: true,
    rules: [{ max: 100, message: '标题最多100个字符' }],
  },
  {
    key: 'category',
    label: '分类',
    type: 'input',
    tooltip: '自由文本分类，用于小程序内容归类展示',
  },
  {
    key: 'coverImage',
    label: '封面图',
    type: 'custom',
    tooltip: '建议横图，用于首页精选内容卡片',
    render: () => (
      <Form.Item name="coverImage" label="封面图" tooltip="建议横图，用于首页精选内容卡片">
        <OSSUpload type="news_banner" />
      </Form.Item>
    ),
  },
  {
    key: 'summary',
    label: '摘要',
    type: 'textarea',
    tooltip: '列表卡片摘要，建议 50 字内',
  },
  {
    key: 'content',
    label: '正文',
    type: 'richText',
  },
  {
    key: 'isPinned',
    label: '置顶',
    type: 'custom',
    tooltip: '置顶后显示在首页精选内容首位大卡',
    render: () => (
      <Form.Item
        name="isPinned"
        label="置顶"
        valuePropName="checked"
        tooltip="置顶后显示在首页精选内容首位大卡"
      >
        <Switch />
      </Form.Item>
    ),
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    initialValue: 'DRAFT',
    options: statusOptions,
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '数值小在前',
  },
];

export function ArticleForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
