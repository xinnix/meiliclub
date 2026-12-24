import { AutoComplete, Form, Radio, Switch } from 'antd';
import { ARTICLE_STAFF_CATEGORY_SUGGESTIONS } from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import { OSSUpload } from '../../../shared/components/OSSUpload';

const statusOptions = [
  { value: 'DRAFT', label: '草稿' },
  { value: 'PUBLISHED', label: '已发布' },
  { value: 'OFFLINE', label: '已下线' },
];

const audienceOptions = [
  { value: 'CUSTOMER', label: '顾客端' },
  { value: 'STAFF', label: '员工端' },
  { value: 'BOTH', label: '双端' },
];

const displayTypeOptions = [
  { value: 'NORMAL', label: '普通' },
  { value: 'BANNER', label: '头图' },
  { value: 'POPUP', label: '弹窗' },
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
    type: 'custom',
    tooltip: '自由文本分类；员工端资讯建议：销售技巧/产品知识/行业动态/平台规则/公司动态',
    render: () => (
      <Form.Item
        name="category"
        label="分类"
        tooltip="自由文本分类；员工端资讯建议：销售技巧/产品知识/行业动态/平台规则/公司动态"
      >
        <AutoComplete
          options={ARTICLE_STAFF_CATEGORY_SUGGESTIONS.map((s) => ({ value: s }))}
          placeholder="如：销售技巧"
        />
      </Form.Item>
    ),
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
    key: 'audience',
    label: '受众',
    type: 'custom',
    tooltip: '顾客端=小程序公开可见；员工端=仅员工 App 可见；双端=两边都可见',
    render: () => (
      <Form.Item
        name="audience"
        label="受众"
        initialValue="CUSTOMER"
        tooltip="顾客端=小程序公开可见；员工端=仅员工 App 可见；双端=两边都可见"
      >
        <Radio.Group optionType="button">
          {audienceOptions.map((o) => (
            <Radio.Button key={o.value} value={o.value}>
              {o.label}
            </Radio.Button>
          ))}
        </Radio.Group>
      </Form.Item>
    ),
  },
  {
    key: 'displayType',
    label: '展示类型',
    type: 'custom',
    tooltip: '普通=资讯列表条目；头图=资讯/首页顶部头图位；弹窗=打开首页/资讯时弹窗展示',
    render: () => (
      <Form.Item
        name="displayType"
        label="展示类型"
        initialValue="NORMAL"
        tooltip="普通=资讯列表条目；头图=资讯/首页顶部头图位；弹窗=打开首页/资讯时弹窗展示"
      >
        <Radio.Group optionType="button">
          {displayTypeOptions.map((o) => (
            <Radio.Button key={o.value} value={o.value}>
              {o.label}
            </Radio.Button>
          ))}
        </Radio.Group>
      </Form.Item>
    ),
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
    key: 'isPopup',
    label: '首页弹窗',
    type: 'custom',
    tooltip: '开启后发布时顾客进入小程序首页弹出；打开并保存时其它文章的弹窗会自动关闭',
    render: () => (
      <Form.Item
        name="isPopup"
        label="首页弹窗"
        valuePropName="checked"
        initialValue={false}
        tooltip="开启后发布时顾客进入小程序首页弹出；打开并保存时其它文章的弹窗会自动关闭"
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
