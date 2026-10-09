import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../shared/components/StandardForm/types';
import type { FormProps } from '../../../shared/components/StandardListPage/types';

const fields: FieldDefinition[] = [
  {
    key: 'name',
    label: '姓名',
    type: 'input',
    required: true,
    rules: [{ max: 50, message: '姓名最多50个字符' }],
  },
  {
    key: 'avatar',
    label: '头像',
    type: 'upload',
  },
  {
    key: 'title',
    label: '职务',
    type: 'input',
    tooltip: '如「资深销售顾问」',
  },
  {
    key: 'bio',
    label: '简介',
    type: 'textarea',
    tooltip: '小程序顾问卡片展示的一句话简介',
  },
  {
    key: 'wecomUserid',
    label: '企微 userid',
    type: 'input',
    required: true,
    tooltip:
      '企微管理后台 → 成员详情的账号(userid)，用于自动生成「联系我」二维码；修改后二维码将重新生成',
  },
  {
    key: 'skills',
    label: '技能标签',
    type: 'input',
    tooltip:
      '逗号分隔，如「售后,退换货」。客服转人工时按会话意图匹配顾问：售后类升级优先转给含「售后」标签的顾问',
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '越小越靠前',
  },
  {
    key: 'isActive',
    label: '启用',
    type: 'switch',
    initialValue: true,
    tooltip: '停用后不在小程序「销售顾问」页展示',
  },
];

export function EmployeeForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
