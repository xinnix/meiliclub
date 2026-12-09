import { App as AntApp, Form, Modal, Space, Switch, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { useState } from 'react';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { StaffTaskRuleForm } from '../components/StaffTaskRuleForm';
import type { LooseValue } from '../../../types/api';

/**
 * 员工任务规则登记表（M4-A 拍板④「开关+参数级」）：
 * - 只列顾客回访类规则（服务端按 STAFF_CUSTOMER_RULE_EVENT_TYPES 收窄，货规则族不接入）；
 * - 只做启停 + 参数编辑（延迟分钟/派给谁/标题模板），不增删规则行、不改规则逻辑；
 * - 保存即时生效：规则引擎每次事件现查登记行（无缓存），下一条事件即按新值执行。
 */
interface StaffTaskRuleRecord {
  id: string;
  name: string;
  eventType: string;
  taskType: string | null;
  action: string;
  enabled: boolean;
  delayMinutes: number;
  titleTemplate: string;
  assignTo: string;
  description: string | null;
  updatedAt: string;
  [key: string]: unknown;
}

const ASSIGN_TO_LABELS: Record<string, string> = {
  STORE: '门店',
  EXPERT: '美容师',
  DEALER: '经销商',
  HQ: '总部',
  GUIDE: '美导',
};

function humanizeDelay(minutes: number): string {
  if (minutes === 0) return '立即';
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时`;
  return `${minutes} 分钟`;
}

export function StaffTaskRuleListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<StaffTaskRuleRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const refresh = () => invalidate({ resource: 'staffTaskRule', invalidates: ['list'] });

  const toggleEnabled = async (record: StaffTaskRuleRecord, enabled: boolean) => {
    try {
      const trpc = getTrpcClient() as LooseValue;
      await trpc.staffTaskRule.update.mutate({ id: record.id, data: { enabled } });
      message.success(
        enabled
          ? `「${record.name}」已启用，之后的事件将重新生成任务`
          : `「${record.name}」已停用，之后的事件不再生成任务`,
      );
      refresh();
    } catch (e) {
      message.error(e instanceof Error ? e.message : '操作失败');
    }
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const values = await form.validateFields();
      const trpc = getTrpcClient() as LooseValue;
      await trpc.staffTaskRule.update.mutate({ id: editing.id, data: values });
      message.success(`「${editing.name}」已更新，之后的任务按新配置生成（已生成的不回改）`);
      setEditing(null);
      refresh();
    } catch (e) {
      // 表单校验失败的报错由 Form.Item 自带展示；这里兜服务端错误
      if (e instanceof Error && !(e as { errorFields?: unknown }).errorFields) {
        message.error(e.message || '保存失败');
      }
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnType<StaffTaskRuleRecord>[] = [
    {
      title: '规则名',
      dataIndex: 'name',
      key: 'name',
      width: 210,
      ellipsis: true,
    },
    {
      title: '事件键',
      dataIndex: 'eventType',
      key: 'eventType',
      width: 210,
      render: (v: string) => (
        <Typography.Text code style={{ fontSize: 12 }}>
          {v}
        </Typography.Text>
      ),
    },
    {
      title: '任务类型',
      dataIndex: 'taskType',
      key: 'taskType',
      width: 150,
      render: (v: string | null) => (v ? <Tag color="blue">{v}</Tag> : '-'),
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 90,
      render: (v: boolean, record) => (
        <PermissionGuard permission="stafftaskrule:update">
          <Switch size="small" checked={v} onChange={(checked) => toggleEnabled(record, checked)} />
        </PermissionGuard>
      ),
    },
    {
      title: '延迟触发',
      dataIndex: 'delayMinutes',
      key: 'delayMinutes',
      width: 100,
      render: (v: number) => humanizeDelay(v),
    },
    {
      title: '派给谁',
      dataIndex: 'assignTo',
      key: 'assignTo',
      width: 90,
      render: (v: string) => ASSIGN_TO_LABELS[v] ?? v,
    },
    {
      title: '任务标题模板',
      dataIndex: 'titleTemplate',
      key: 'titleTemplate',
      ellipsis: { showTitle: true },
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <>
      <StandardListPage<StaffTaskRuleRecord>
        resource="staffTaskRule"
        title="员工任务规则"
        columns={columns}
        hideCreateButton
        renderHeader={() => (
          <Space direction="vertical" size={4} style={{ marginBottom: 16 }}>
            <Typography.Title level={4} style={{ margin: 0 }}>
              员工任务规则
            </Typography.Title>
            <Typography.Text type="secondary">
              顾客回访类规则的登记表：事件发生后按这里的开关与参数生成员工任务。规则清单由系统注册（不可增删），
              逻辑在代码内；保存即时生效，只影响之后生成的任务，已生成的保持原样。货类规则（流转单/退货/库存）暂不在此配置。
            </Typography.Text>
          </Space>
        )}
        renderRowActions={(record) => (
          <PermissionGuard permission="stafftaskrule:update">
            <Typography.Link onClick={() => setEditing(record)}>配置</Typography.Link>
          </PermissionGuard>
        )}
      />

      <Modal
        title={`配置「${editing?.name ?? ''}」`}
        width={560}
        open={!!editing}
        onCancel={() => setEditing(null)}
        onOk={save}
        okText="保存"
        confirmLoading={saving}
        destroyOnClose
      >
        {editing && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <div style={{ background: '#f6f5f8', borderRadius: 8, padding: '10px 12px' }}>
              <Space size={16} wrap>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  事件键 <Typography.Text code>{editing.eventType}</Typography.Text>
                </Typography.Text>
                {editing.taskType && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    任务类型 <Tag color="blue">{editing.taskType}</Tag>
                  </Typography.Text>
                )}
              </Space>
              {editing.description && (
                <Typography.Paragraph type="secondary" style={{ marginBottom: 0, fontSize: 12 }}>
                  {editing.description}
                </Typography.Paragraph>
              )}
            </div>
            <StaffTaskRuleForm form={form} isEdit={!!editing} record={editing} />
          </Space>
        )}
      </Modal>
    </>
  );
}
