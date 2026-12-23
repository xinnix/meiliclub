import { App as AntApp, Popconfirm, Space, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useSearchParams } from 'react-router-dom';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { CopilotTaskForm } from './CopilotTaskForm';
import { COPILOT_TASK_TYPE_META, COPILOT_TASK_SOURCE_META } from '@meiliclub/shared';
import type { LooseValue } from '../../../types/api';

interface CopilotTaskRecord {
  id: string;
  taskType: string;
  status: 'PENDING' | 'DONE' | 'DISMISSED' | 'EXPIRED';
  sourceType?: string | null;
  title?: string | null;
  assigneeId?: string | null;
  handledBy?: string | null;
  payload?: Record<string, LooseValue> | null;
  triggerAt: string;
  doneAt?: string | null;
  contact?: { id: string; nickname?: string | null; phone?: string | null } | null;
  assignee?: { id: string; name?: string | null } | null;
  [key: string]: unknown;
}

const STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待跟进', color: 'processing' },
  DONE: { label: '已完成', color: 'success' },
  DISMISSED: { label: '已忽略', color: 'default' },
  EXPIRED: { label: '已过期', color: 'warning' },
};

const STATUS_OPTIONS = Object.entries(STATUS_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

const TASK_TYPE_OPTIONS = Object.entries(COPILOT_TASK_TYPE_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

const fmtMoney = (fen?: number) => (typeof fen === 'number' ? `¥${(fen / 100).toFixed(0)}` : '-');

/**
 * 销售任务（通用任务引擎的 admin 督办面）
 * 任务来源：订单履约钩子自动排期（复购跟进）+ admin 手建（跟进提醒）；
 * 派单归属 = 客户的归属销售；admin 可手建、筛选督办与代处理。
 */
export function CopilotTaskListPage() {
  // 支持外部带参跳转（工作台待办等）：/copilot-tasks?status=PENDING|EXPIRED
  const [searchParams] = useSearchParams();
  const statusParam = searchParams.get('status') || undefined;
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();

  async function handleSetStatus(record: CopilotTaskRecord, action: 'sent' | 'dismissed') {
    try {
      const trpcClient = getTrpcClient();
      await trpcClient.copilotTask.setStatus.mutate({ id: record.id, action });
      message.success(action === 'sent' ? '已标记完成' : '已忽略该任务');
      invalidate({ resource: 'copilotTask', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    }
  }

  const columns: ColumnType<CopilotTaskRecord>[] = [
    {
      title: '客户',
      dataIndex: 'contact',
      key: 'contact',
      width: 130,
      ellipsis: true,
      render: (contact: CopilotTaskRecord['contact']) =>
        contact?.nickname || contact?.phone?.slice(-8) || '-',
    },
    {
      title: '任务类型',
      dataIndex: 'taskType',
      key: 'taskType',
      width: 100,
      render: (v: string) => {
        const label = COPILOT_TASK_TYPE_META[v]?.label ?? v;
        return v === 'REPURCHASE' ? (
          <Tag color="cyan">{label}</Tag>
        ) : (
          <Tag color="blue">{label}</Tag>
        );
      },
    },
    {
      title: '标题',
      dataIndex: 'title',
      key: 'title',
      width: 180,
      ellipsis: true,
      render: (v: string | null) => v || '-',
    },
    {
      title: '来源',
      dataIndex: 'sourceType',
      key: 'sourceType',
      width: 90,
      render: (v: string | null) => (v ? (COPILOT_TASK_SOURCE_META[v]?.label ?? v) : '-'),
    },
    {
      title: '来源订单',
      key: 'orderNo',
      width: 140,
      ellipsis: true,
      render: (_, record) => {
        const payload = record.payload ?? {};
        return payload.orderNo ? <Typography.Text code>{payload.orderNo}</Typography.Text> : '-';
      },
    },
    {
      title: '商品',
      key: 'productName',
      width: 160,
      ellipsis: true,
      render: (_, record) => (record.payload as LooseValue)?.productName || '-',
    },
    {
      title: '金额',
      key: 'totalAmountFen',
      width: 90,
      render: (_, record) => fmtMoney((record.payload as LooseValue)?.totalAmountFen),
    },
    {
      title: '触发时间',
      dataIndex: 'triggerAt',
      key: 'triggerAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (s: string) => {
        const meta = STATUS_META[s] ?? { label: s, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '归属销售（任务派单）',
      key: 'assignee',
      dataIndex: 'assignee',
      width: 150,
      ellipsis: true,
      render: (assignee: CopilotTaskRecord['assignee']) => assignee?.name || '无主',
    },
    {
      title: '处理人',
      dataIndex: 'handledBy',
      key: 'handledBy',
      width: 120,
      ellipsis: true,
      render: (v: string | null) => v || '-',
    },
    {
      title: '处理时间',
      dataIndex: 'doneAt',
      key: 'doneAt',
      width: 150,
      render: (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '-'),
    },
  ];

  return (
    <StandardListPage<CopilotTaskRecord>
      resource="copilotTask"
      title="员工跟进任务"
      columns={columns}
      formComponent={CopilotTaskForm}
      permissions={{ create: 'copilottask:write' }}
      defaultFilters={statusParam ? { status: statusParam } : undefined}
      searchFields={[{ field: 'search', placeholder: '搜索客户昵称 / 手机号' }]}
      filterFields={[
        { field: 'status', type: 'select', options: STATUS_OPTIONS, placeholder: '状态' },
        { field: 'taskType', type: 'select', options: TASK_TYPE_OPTIONS, placeholder: '任务类型' },
        {
          field: 'assigneeId',
          type: 'select',
          resource: 'employee',
          placeholder: '归属销售（任务派单）',
          width: 170,
        },
      ]}
      renderRowActions={(record) =>
        record.status === 'PENDING' ? (
          <PermissionGuard permission="copilottask:write">
            <Space size={8}>
              <Popconfirm
                title="确认为该客户完成跟进？（admin 代操作将记入处理人）"
                onConfirm={() => handleSetStatus(record, 'sent')}
              >
                <a style={{ color: '#389e0d' }}>标记完成</a>
              </Popconfirm>
              <Popconfirm
                title="忽略该任务？忽略后不再提醒。"
                onConfirm={() => handleSetStatus(record, 'dismissed')}
              >
                <a style={{ color: '#cf1322' }}>忽略</a>
              </Popconfirm>
            </Space>
          </PermissionGuard>
        ) : (
          <Typography.Text type="secondary">-</Typography.Text>
        )
      }
    />
  );
}
