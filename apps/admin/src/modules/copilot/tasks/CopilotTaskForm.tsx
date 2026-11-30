import { useEffect, useRef, useState } from 'react';
import { Form, Select } from 'antd';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { COPILOT_TASK_TYPE_META } from '@meiliclub/shared';

interface ContactOption {
  id: string;
  nickname?: string | null;
  phone?: string | null;
  openId: string;
}

/**
 * 销售任务创建表单（admin 手建，StandardForm 声明式）
 * - 派单一律从所选客户的归属销售解析（Contact.owner），表单不出现派单字段
 * - triggerAt 留空 = 立即到期（侧边栏马上可见）
 */
export function CopilotTaskForm({ form }: FormProps) {
  const [contactOptions, setContactOptions] = useState<ContactOption[]>([]);
  const [contactSearching, setContactSearching] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const searchContacts = (keyword: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      setContactSearching(true);
      try {
        const result = await getTrpcClient().wechatKf.contact.getMany.query({
          page: 1,
          pageSize: 20,
          ...(keyword ? { search: keyword } : {}),
        });
        setContactOptions((result.items ?? []) as ContactOption[]);
      } catch {
        setContactOptions([]);
      } finally {
        setContactSearching(false);
      }
    }, 300);
  };

  useEffect(() => {
    searchContacts(''); // 初始加载一批候选
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, []);

  const fields: FieldDefinition[] = [
    {
      key: 'contactId',
      label: '客户',
      type: 'custom',
      // custom 完全接管：Contact 的展示名是 nickname（DynamicSelect 的 label 回退链不匹配）
      render: () => (
        <Form.Item
          name="contactId"
          label="客户"
          rules={[{ required: true, message: '请选择客户' }]}
          tooltip="任务将派给该客户的归属销售；未设置归属则全员可见"
        >
          <Select
            showSearch
            filterOption={false}
            loading={contactSearching}
            placeholder="输入昵称 / 手机号搜索"
            options={contactOptions.map((c) => ({
              value: c.id,
              label: c.nickname || c.phone?.slice(-8) || c.openId.slice(-8),
            }))}
            onSearch={searchContacts}
            notFoundContent={contactSearching ? '搜索中…' : '无匹配客户'}
          />
        </Form.Item>
      ),
    },
    {
      key: 'taskType',
      label: '任务类型',
      type: 'select',
      required: true,
      initialValue: 'FOLLOW_UP',
      options: Object.entries(COPILOT_TASK_TYPE_META).map(([value, meta]) => ({
        value,
        label: meta.label,
      })),
    },
    {
      key: 'title',
      label: '任务标题',
      type: 'input',
      required: true,
      maxLength: 100,
      placeholder: '如：回访使用情况，顺势推荐新款',
    },
    {
      key: 'triggerAt',
      label: '触发时间',
      type: 'date',
      showTime: true,
      tooltip: '留空 = 立即到期，销售打开侧边栏即可见',
    },
    {
      key: 'note',
      label: '跟进备注',
      type: 'textarea',
      maxLength: 2000,
      placeholder: '跟进意图/上下文，AI 生成话术时会参考（选填）',
    },
  ];

  return <StandardForm form={form} isEdit={false} fields={fields} />;
}
