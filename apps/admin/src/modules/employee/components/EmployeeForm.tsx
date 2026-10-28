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
      '企微管理后台 → 成员详情的账号(userid)，用于自动生成「联系我」二维码与小程序插件 config_id；修改后两者均会重新生成',
  },
  {
    key: 'skills',
    label: '技能标签',
    type: 'input',
    tooltip:
      '逗号分隔，如「售后,退换货」。客服转人工时按会话意图匹配顾问：售后类升级优先转给含「售后」标签的顾问',
  },
  {
    key: 'maxActiveCustomers',
    label: '承接上限',
    type: 'number',
    tooltip:
      '专属顾问分配时最多同时服务的客户数，留空为不限；达上限后不再分配新客户（存量客户不受影响）',
  },
  {
    key: 'acceptingNew',
    label: '接新客',
    type: 'switch',
    initialValue: true,
    tooltip:
      '关闭后暂停接受新分配的客户（临时满员用），已有客户不受影响；与「启用」不同：停用会让名下客户自动重分配',
  },
  {
    key: 'sort',
    label: '排序',
    type: 'number',
    initialValue: 0,
    tooltip: '越小越靠前；同时作为分配同分时的次级 tie-break',
  },
  {
    key: 'isActive',
    label: '启用',
    type: 'switch',
    initialValue: true,
    tooltip: '停用后不再参与分配，且名下客户的专属顾问会在下次访问时自动重分配',
  },
];

export function EmployeeForm({ form, isEdit }: FormProps) {
  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
