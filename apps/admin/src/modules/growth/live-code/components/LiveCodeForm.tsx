import { useEffect } from 'react';
import { Form, Select } from 'antd';
import { useList } from '@refinedev/core';
import { StandardForm } from '../../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../../shared/components/StandardForm';

/**
 * 活码创建/编辑表单（StandardForm custom 插槽）
 * - 接待成员：employee 数据源选择，value 用 wecomUserid（企微 add_contact_way 的 user 参数）
 * - 自动标签：Select mode="tags" 收 string[]，shared 的 AutoTagsSchema 归一为 [{name}]
 */
export function LiveCodeForm({ form, isEdit }: FormProps) {
  const { result } = useList({ resource: 'employee', pagination: { pageSize: 100 } });
  const memberOptions = (result?.data ?? []).map((e) => ({
    label: e.name,
    value: e.wecomUserid,
  }));

  // 欢迎福利数据源：加好友事件的兑换卡策略（SUGGEST_COUPON；新客积分无 User 落点不可绑）
  const { result: strategyResult } = useList({
    resource: 'marketing.strategy',
    pagination: { pageSize: 100 },
    filters: [
      { field: 'status', operator: 'eq', value: 'ENABLED' },
      { field: 'triggerEventType', operator: 'eq', value: 'lifecycle.friend_added' },
      { field: 'action', operator: 'eq', value: 'SUGGEST_COUPON' },
    ],
  });
  const benefitOptions = (strategyResult?.data ?? []).map((s) => ({
    label: s.name,
    value: s.id,
  }));

  // 编辑模式：record.autoTags 为 [{name}]，转换为 Select tags 需要的 string[]
  useEffect(() => {
    if (!isEdit) return;
    const v = form.getFieldValue('autoTags');
    if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'object') {
      form.setFieldValue(
        'autoTags',
        v.map((t: { name: string }) => t.name),
      );
    }
  }, [isEdit, form]);

  const fields: FieldDefinition[] = [
    {
      key: 'name',
      label: '名称',
      type: 'input',
      required: true,
      placeholder: '如：618 包裹卡 / 门店立牌·北京',
      maxLength: 50,
    },
    {
      key: 'memberUserids',
      label: '接待成员',
      type: 'custom',
      tooltip: '多人时企微随机分配接待；编辑保存后二维码码面不变',
      rules: [{ type: 'array', required: true, message: '请选择至少一名接待成员' }],
      render: () => (
        <Form.Item
          name="memberUserids"
          label="接待成员"
          tooltip="多人时企微随机分配接待；编辑保存后二维码码面不变"
          rules={[{ type: 'array', required: true, message: '请选择至少一名接待成员' }]}
        >
          <Select
            mode="multiple"
            options={memberOptions}
            placeholder="选择企微成员（来自员工管理）"
            allowClear
            showSearch
            optionFilterProp="label"
          />
        </Form.Item>
      ),
    },
    {
      key: 'autoTags',
      label: '自动标签',
      type: 'custom',
      tooltip: '客户扫码添加好友后自动写入画像标签（Contact.tags），随归因生效',
      render: () => (
        <Form.Item
          name="autoTags"
          label="自动标签"
          tooltip="客户扫码添加好友后自动写入画像标签（Contact.tags），随归因生效"
        >
          <Select
            mode="tags"
            placeholder="输入标签名后回车，如：来自包裹卡"
            tokenSeparators={[',']}
            open={false}
          />
        </Form.Item>
      ),
    },
    {
      key: 'welcomeStrategyId',
      label: '欢迎福利',
      type: 'custom',
      tooltip:
        '客户扫码添加好友后按所选营销策略发放兑换卡（每位客户随欢迎语至多一次，与小程序绑定状态无关）；券随欢迎语发放并附小程序卡片直达领取页。被绑定的策略不再走营销引擎自动执行',
      render: () => (
        <Form.Item
          name="welcomeStrategyId"
          label="欢迎福利"
          tooltip="客户扫码添加好友后按所选营销策略发放兑换卡（每位客户随欢迎语至多一次，与小程序绑定状态无关）；券随欢迎语发放并附小程序卡片直达领取页。被绑定的策略不再走营销引擎自动执行"
          normalize={(v) => v ?? null}
        >
          <Select
            options={benefitOptions}
            placeholder="不绑定福利"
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
