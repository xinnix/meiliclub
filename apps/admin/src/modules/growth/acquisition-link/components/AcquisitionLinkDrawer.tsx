import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App as AntApp, Button, Drawer, Form, Radio, Select, Space, Typography } from 'antd';
import { StandardForm } from '../../../../shared/components/StandardForm';
import type { FieldDefinition } from '../../../../shared/components/StandardForm';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../../types/api';

export interface AcquisitionLinkFormRecord {
  id: string;
  linkName: string;
  campaignName?: string | null;
  rangeUserids?: string[];
  rangeDeptIds?: number[];
  skipVerify?: boolean;
  markSource?: boolean;
  priorityType?: number | null;
  priorityUserids?: string[] | null;
}

interface FormOptions {
  employees: Array<{ id: string; name: string; wecomUserid: string }>;
  departments: Array<{ deptId: number; name: string; employeeCount: number }>;
}

interface AcquisitionLinkDrawerProps {
  open: boolean;
  record: AcquisitionLinkFormRecord | null;
  onClose: () => void;
  onSaved: () => void;
}

/** 范围选择：成员 / 部门二选一可切换，实时显示覆盖人数（≤500 校验） */
function RangeField({
  form,
  options,
}: {
  form: ReturnType<typeof Form.useForm>[0];
  options: FormOptions;
}) {
  const mode = (Form.useWatch('rangeMode', form) as 'user' | 'dept') || 'user';
  const rangeUserids = Form.useWatch('rangeUserids', form) as string[] | undefined;
  const rangeDeptIds = Form.useWatch('rangeDeptIds', form) as number[] | undefined;

  const coverage = useMemo(() => {
    if (mode === 'user') return (rangeUserids ?? []).length;
    const map = new Map(options.departments.map((d) => [d.deptId, d.employeeCount]));
    return (rangeDeptIds ?? []).reduce((sum, id) => sum + (map.get(id) ?? 0), 0);
  }, [mode, rangeUserids, rangeDeptIds, options.departments]);

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={8}>
      <Form.Item name="rangeMode" label="接待范围类型" style={{ marginBottom: 0 }}>
        <Radio.Group
          onChange={(e) => {
            if (e.target.value === 'user') form.setFieldValue('rangeDeptIds', []);
            else form.setFieldValue('rangeUserids', []);
          }}
        >
          <Radio.Button value="user">按成员</Radio.Button>
          <Radio.Button value="dept">按部门</Radio.Button>
        </Radio.Group>
      </Form.Item>
      {mode === 'user' ? (
        <Form.Item
          name="rangeUserids"
          label="接待成员（在职且有企微 userid）"
          rules={[{ required: true, message: '请至少选择 1 名成员' }]}
          style={{ marginBottom: 0 }}
        >
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            placeholder="搜索并选择成员"
            maxTagCount="responsive"
            options={options.employees.map((e) => ({
              value: e.wecomUserid,
              label: `${e.name}（${e.wecomUserid}）`,
            }))}
          />
        </Form.Item>
      ) : (
        <Form.Item
          name="rangeDeptIds"
          label="接待部门"
          rules={[{ required: true, message: '请至少选择 1 个部门' }]}
          style={{ marginBottom: 0 }}
        >
          <Select
            mode="multiple"
            showSearch
            optionFilterProp="label"
            placeholder="搜索并选择部门"
            maxTagCount="responsive"
            options={options.departments.map((d) => ({
              value: d.deptId,
              label: `${d.name}（约 ${d.employeeCount} 人）`,
            }))}
          />
        </Form.Item>
      )}
      <Alert
        type={coverage > 500 ? 'error' : coverage === 0 ? 'info' : 'success'}
        showIcon
        message={
          mode === 'user'
            ? `已选成员 ${coverage} 人（上限 500 人）`
            : `已选部门估算覆盖约 ${coverage} 人（按 Employee.wecomDeptId 在职人数估算，上限 500 人）`
        }
      />
    </Space>
  );
}

/**
 * 新建 / 编辑获客链接 Drawer：
 * 活动名/链接名（≤30 字符）、活动备注、接待范围（成员/部门）、skip_verify、
 * priority_option（仅部分经营类目支持，失败按企微报错提示）、mark_source。
 */
export function AcquisitionLinkDrawer({
  open,
  record,
  onClose,
  onSaved,
}: AcquisitionLinkDrawerProps) {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm();
  const [options, setOptions] = useState<FormOptions>({ employees: [], departments: [] });
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const isEdit = Boolean(record);
  const priorityType = Form.useWatch('priorityType', form);

  const loadOptions = useCallback(async () => {
    setOptionsLoading(true);
    try {
      const res = (await (getTrpcClient() as LooseValue).acquisitionLink.formOptions.query(
        {},
      )) as FormOptions;
      setOptions({ employees: res?.employees ?? [], departments: res?.departments ?? [] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载成员/部门选项失败');
    } finally {
      setOptionsLoading(false);
    }
  }, [message]);

  useEffect(() => {
    if (!open) return;
    void loadOptions();
    form.resetFields();
    if (record) {
      form.setFieldsValue({
        linkName: record.linkName,
        campaignName: record.campaignName ?? '',
        rangeMode:
          (record.rangeDeptIds?.length ?? 0) > 0 && !(record.rangeUserids?.length ?? 0)
            ? 'dept'
            : 'user',
        rangeUserids: record.rangeUserids ?? [],
        rangeDeptIds: record.rangeDeptIds ?? [],
        skipVerify: record.skipVerify ?? true,
        markSource: record.markSource ?? true,
        priorityType: String(record.priorityType ?? 0),
        priorityUserids: record.priorityUserids ?? [],
      });
    } else {
      form.setFieldsValue({
        rangeMode: 'user',
        rangeUserids: [],
        rangeDeptIds: [],
        skipVerify: true,
        markSource: true,
        priorityType: '0',
        priorityUserids: [],
      });
    }
  }, [open, record, form, loadOptions]);

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      const rangeUserids = values.rangeMode === 'user' ? (values.rangeUserids ?? []) : [];
      const rangeDeptIds = values.rangeMode === 'dept' ? (values.rangeDeptIds ?? []) : [];
      if (rangeUserids.length + rangeDeptIds.length === 0) {
        message.error('请至少选择 1 名成员或 1 个部门');
        return;
      }
      const priorityType = values.priorityType ? Number(values.priorityType) : null;
      setSubmitting(true);
      const client = getTrpcClient() as LooseValue;
      const payload = {
        linkName: values.linkName,
        campaignName: values.campaignName || undefined,
        rangeUserids,
        rangeDeptIds,
        skipVerify: values.skipVerify,
        markSource: values.markSource,
        priorityType: priorityType as 1 | 2 | null,
        priorityUserids: Number(priorityType) === 2 ? (values.priorityUserids ?? []) : undefined,
      };
      if (record) {
        await client.acquisitionLink.update.mutate({ id: record.id, ...payload });
        message.success('获客链接已更新');
      } else {
        await client.acquisitionLink.create.mutate(payload);
        message.success('获客链接已创建');
      }
      onSaved();
      onClose();
    } catch (err) {
      if ((err as { errorFields?: unknown })?.errorFields) return;
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const fields: FieldDefinition[] = [
    {
      key: 'linkName',
      label: '链接名',
      type: 'input',
      required: true,
      placeholder: '如：双十二小红书投放',
      maxLength: 30,
      tooltip: '企微 link_name 限制 ≤30 个字符（超长企微会拒绝或截断，以企微返回为准）',
      rules: [
        {
          validator: (_, v) =>
            Array.from(String(v ?? '')).length <= 30
              ? Promise.resolve()
              : Promise.reject(new Error('链接名不能超过 30 个字符')),
        },
      ],
    },
    {
      key: 'campaignName',
      label: '活动名 / 备注',
      type: 'input',
      placeholder: '本地活动名，用于按活动检索（可空，默认同链接名）',
      maxLength: 100,
    },
    {
      key: 'range',
      label: '接待范围',
      type: 'custom',
      render: (_, f) => <RangeField form={f} options={options} />,
    },
    {
      key: 'skipVerify',
      label: '免验证添加',
      type: 'switch',
      tooltip: 'skip_verify：客户点链接后免好友验证直接添加（企微默认开启）',
    },
    {
      key: 'markSource',
      label: '标记来源',
      type: 'switch',
      tooltip: 'mark_source：企微侧是否给客户打来源标记（默认开启）',
    },
    {
      key: 'priorityType',
      label: '优先分配（priority_option）',
      type: 'select',
      tooltip: '仅部分经营类目支持；企业不支持时企微会返回 errcode，按报错提示处理即可',
      options: [
        { label: '关闭（不设置）', value: '0' },
        { label: 'type=1 优先添加指定成员', value: '1' },
        { label: 'type=2 按比例分配指定成员', value: '2' },
      ],
    },
    {
      key: 'priorityUserids',
      label: '优先成员 userid（type=2 必填）',
      type: 'custom',
      render: () =>
        Number(priorityType) === 2 ? (
          <Form.Item
            name="priorityUserids"
            label="优先成员（priority_userid_list）"
            rules={[
              {
                validator: (_, v) =>
                  Array.isArray(v) && v.length > 0
                    ? Promise.resolve()
                    : Promise.reject(new Error('type=2 时请至少选择 1 名优先成员')),
              },
            ]}
            tooltip="按比例分配给指定成员，最多 1000 人"
          >
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              maxTagCount="responsive"
              loading={optionsLoading}
              placeholder="搜索并选择优先成员"
              options={options.employees.map((e) => ({
                value: e.wecomUserid,
                label: `${e.name}（${e.wecomUserid}）`,
              }))}
            />
          </Form.Item>
        ) : null,
    },
  ];

  return (
    <Drawer
      title={isEdit ? '编辑获客链接' : '新建获客链接'}
      placement="right"
      open={open}
      onClose={onClose}
      width={640}
      destroyOnClose
      footer={
        <div style={{ textAlign: 'right' }}>
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button type="primary" loading={submitting} onClick={handleSubmit}>
              保存
            </Button>
          </Space>
        </div>
      }
    >
      <Typography.Paragraph type="secondary">
        一条获客链接对应一个活动/渠道；客户点链接打开成员名片加好友时，归因短码会自动写入客户
        utmSource。
      </Typography.Paragraph>
      <StandardForm form={form} isEdit={isEdit} fields={fields} />
    </Drawer>
  );
}
