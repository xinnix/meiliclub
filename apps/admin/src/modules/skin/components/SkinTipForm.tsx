import { Form, Input, Select } from 'antd';
import {
  SKIN_TIP_MEDICAL_CLAIM_WORDS,
  SKIN_TIP_SEASON_OPTIONS,
  SKIN_TIP_SKIN_TYPE_OPTIONS,
  type SkinTipSeason,
} from '@meiliclub/shared';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const SEASON_LABELS: Record<SkinTipSeason, string> = {
  SPRING: '春',
  SUMMER: '夏',
  AUTUMN: '秋',
  WINTER: '冬',
};

const statusOptions = [
  { value: 'ACTIVE', label: '已上架' },
  { value: 'DRAFT', label: '草稿' },
  { value: 'ARCHIVED', label: '已下架' },
];

const fields: FieldDefinition[] = [
  {
    key: 'content',
    label: '内容',
    type: 'custom',
    render: () => (
      <Form.Item
        name="content"
        label="内容"
        tooltip={`一句话术，最长 36 字。保存时服务端会校验违禁词与医疗功效宣称词（如：${SKIN_TIP_MEDICAL_CLAIM_WORDS.slice(0, 6).join('、')} 等）`}
        rules={[
          { required: true, message: '请输入内容' },
          { max: 36, message: '今日一句最长 36 字' },
        ]}
      >
        <Input.TextArea
          rows={2}
          maxLength={36}
          showCount
          placeholder="如：换季干燥，早晚面霜记得补一层"
        />
      </Form.Item>
    ),
  },
  {
    key: 'skinTypes',
    label: '适配肤质',
    type: 'custom',
    render: () => (
      <Form.Item
        name="skinTypes"
        label="适配肤质"
        tooltip="不选 = 全肤质通用；命中用户肤质会在今日一句打分时 +2"
      >
        <Select
          mode="multiple"
          style={{ width: '100%' }}
          placeholder="留空为全肤质通用"
          options={SKIN_TIP_SKIN_TYPE_OPTIONS.map((s) => ({ value: s, label: s }))}
        />
      </Form.Item>
    ),
  },
  {
    key: 'seasons',
    label: '适配季节',
    type: 'custom',
    render: () => (
      <Form.Item name="seasons" label="适配季节" tooltip="不选 = 全年通用；命中当前季节打分 +1">
        <Select
          mode="multiple"
          style={{ width: '100%' }}
          placeholder="留空为全年通用"
          options={SKIN_TIP_SEASON_OPTIONS.map((s) => ({ value: s, label: SEASON_LABELS[s] }))}
        />
      </Form.Item>
    ),
  },
  {
    key: 'tags',
    label: '标签',
    type: 'custom',
    render: () => (
      <Form.Item
        name="tags"
        label="标签"
        tooltip="自由词；与会员偏好（favorites）命中 +2，与禁忌（taboo）命中则整条不出示"
      >
        <Select
          mode="tags"
          style={{ width: '100%' }}
          placeholder="回车添加，如：补水保湿 / 换季"
          maxCount={10}
          tokenSeparators={[',']}
        />
      </Form.Item>
    ),
  },
  {
    key: 'status',
    label: '状态',
    type: 'select',
    initialValue: 'ACTIVE',
    options: statusOptions,
    tooltip: '仅「已上架」会进入小程序今日一句池',
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '同分时越小越靠前',
  },
];

export function SkinTipForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
