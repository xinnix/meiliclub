import { useState } from 'react';
import { App as AntApp, Button, Popconfirm, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

interface NotificationRecord {
  id: string;
  bizType: string;
  channel: string;
  recipientType: string;
  recipientId: string;
  wecomUserid: string | null;
  title: string;
  body: string;
  linkAppid: string | null;
  linkPage: string | null;
  status: 'PENDING' | 'SENT' | 'SKIPPED' | 'FAILED' | 'READ';
  /** 卡片被拒后降级纯文本已发送（error 带 FALLBACK_TEXT 前缀），重试可重发卡片 */
  degradedToText?: boolean;
  retryCount: number;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  [key: string]: unknown;
}

const STATUS_META: Record<NotificationRecord['status'], { color: string; label: string }> = {
  PENDING: { color: 'processing', label: '待发送' },
  SENT: { color: 'success', label: '已发送' },
  SKIPPED: { color: 'default', label: '已跳过' },
  FAILED: { color: 'error', label: '失败' },
  READ: { color: 'blue', label: '已读' },
};

function fmtTime(v: string | null): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('zh-CN');
}

function errorSummary(v: string | null): string {
  if (!v) return '—';
  return v.length > 80 ? `${v.slice(0, 80)}…` : v;
}

/**
 * 通知推送记录（2026-12-21 通知中心 P0）：
 * 列员工/顾客外发通知的投递记录（状态/企微 userid/错误），FAILED/SKIPPED 支持单条重试。
 */
export function NotifyRecordListPage() {
  const { message } = AntApp.useApp();
  const [reloading, setReloading] = useState(0);
  const [retrying, setRetrying] = useState<string | null>(null);

  const retry = async (record: NotificationRecord) => {
    setRetrying(record.id);
    try {
      const res = (await (getTrpcClient() as LooseValue).notify.retry.mutate({
        id: record.id,
      })) as NotificationRecord;
      const meta = STATUS_META[res.status];
      if (res.status === 'SENT' && !res.degradedToText) {
        void message.success('已重新发送成功');
      } else if (res.status === 'SENT') {
        void message.warning(`已重新发送，但仍降级为纯文本${res.error ? `（${res.error}）` : ''}`);
      } else {
        void message.warning(
          `重试结果：${meta?.label ?? res.status}${res.error ? `（${res.error}）` : ''}`,
        );
      }
      setReloading((n) => n + 1);
    } catch (e) {
      void message.error(e instanceof Error ? e.message : '重试失败');
    } finally {
      setRetrying(null);
    }
  };

  const columns: ColumnType<NotificationRecord>[] = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 160,
      render: fmtTime,
    },
    {
      title: '通知类型',
      dataIndex: 'bizType',
      key: 'bizType',
      width: 210,
      render: (v: string) => <Typography.Text code>{v}</Typography.Text>,
    },
    {
      title: '接收人',
      key: 'recipient',
      width: 180,
      render: (_: unknown, record) => (
        <div style={{ fontSize: 12 }}>
          <div>
            {record.recipientType} · {record.recipientId}
          </div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {record.wecomUserid ?? '无企微 userid'}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: '内容',
      key: 'content',
      ellipsis: true,
      render: (_: unknown, record) => (
        <div>
          <div>{record.title}</div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {record.body}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (v: NotificationRecord['status'], record) => (
        <div>
          <Tag color={record.degradedToText ? 'warning' : STATUS_META[v]?.color}>
            {record.degradedToText ? '已发送（降级文本）' : (STATUS_META[v]?.label ?? v)}
          </Tag>
          {record.retryCount > 0 && (
            <div style={{ fontSize: 11, color: '#999' }}>重试 {record.retryCount} 次</div>
          )}
        </div>
      ),
    },
    {
      title: '错误',
      dataIndex: 'error',
      key: 'error',
      width: 180,
      ellipsis: true,
      render: errorSummary,
    },
    {
      title: '发送时间',
      dataIndex: 'sentAt',
      key: 'sentAt',
      width: 160,
      render: fmtTime,
    },
  ];

  return (
    <StandardListPage<NotificationRecord>
      key={reloading}
      resource="notify"
      title="通知推送记录"
      columns={columns}
      hideCreateButton
      meta={{ method: 'list' }}
      searchFields={[{ field: 'wecomUserid', placeholder: '企微 userid' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          width: 110,
          options: (Object.keys(STATUS_META) as NotificationRecord['status'][]).map((key) => ({
            value: key,
            label: STATUS_META[key].label,
          })),
        },
      ]}
      renderHeader={() => (
        <div style={{ marginBottom: 16 }}>
          <Typography.Title level={4} style={{ margin: 0 }}>
            通知推送记录
          </Typography.Title>
          <Typography.Text type="secondary">
            员工企微应用消息（模板卡片）投递记录；失败/跳过/降级纯文本的记录可单条重试，发送失败的记录每
            5 分钟自动重试（最多 3 次）。
          </Typography.Text>
        </div>
      )}
      renderRowActions={(record) =>
        record.status === 'FAILED' ||
        record.status === 'SKIPPED' ||
        (record.status === 'SENT' && record.degradedToText) ? (
          <PermissionGuard permission="notify:update">
            <Popconfirm title="确定重新发送这条通知？" onConfirm={() => void retry(record)}>
              <Button type="link" size="small" loading={retrying === record.id}>
                重试
              </Button>
            </Popconfirm>
          </PermissionGuard>
        ) : null
      }
    />
  );
}
