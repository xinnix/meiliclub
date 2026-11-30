import { useState } from 'react';
import { Button, Drawer, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { DictDescriptions, fmtDateTime } from '../components/dictView';

/**
 * 一物一码事件收件箱（中台 → 商城反向通知的幂等接收记录，只读）。
 * FAILED 行是对账差异线索：本地找不到对应核销流水等终态错误。
 */

interface InboxRecord {
  id: string;
  eventId: string;
  type: string;
  payload: unknown;
  status: 'RECEIVED' | 'PROCESSED' | 'FAILED';
  processError: string | null;
  processedAt: string | null;
  createdAt: string;
  [key: string]: unknown;
}

const STATUS_TAGS: Record<InboxRecord['status'], { color: string; label: string }> = {
  RECEIVED: { color: 'processing', label: '待处理' },
  PROCESSED: { color: 'success', label: '已处理' },
  FAILED: { color: 'error', label: '失败' },
};

const columns: ColumnType<InboxRecord>[] = [
  { title: '接收时间', dataIndex: 'createdAt', key: 'createdAt', width: 160, render: fmtDateTime },
  {
    title: '类型',
    dataIndex: 'type',
    key: 'type',
    width: 200,
    render: (v) => <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</span>,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (v: InboxRecord['status']) => (
      <Tag color={STATUS_TAGS[v]?.color}>{STATUS_TAGS[v]?.label ?? v}</Tag>
    ),
  },
  {
    title: '事件 ID',
    dataIndex: 'eventId',
    key: 'eventId',
    width: 200,
    ellipsis: true,
    render: (v) => <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</span>,
  },
  {
    title: '处理错误',
    dataIndex: 'processError',
    key: 'processError',
    ellipsis: true,
    render: (v) => v ?? '—',
  },
  {
    title: '处理时间',
    dataIndex: 'processedAt',
    key: 'processedAt',
    width: 160,
    render: fmtDateTime,
  },
];

/** 一物一码事件收件箱（只读；FAILED 行人工跟进） */
export const ItemcodeInboxListPage = () => {
  const [detail, setDetail] = useState<InboxRecord | null>(null);
  return (
    <>
      <StandardListPage<InboxRecord>
        resource="itemcode"
        title="事件收件箱"
        columns={columns}
        hideCreateButton
        meta={{ method: 'inboxEvents' }}
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '状态',
            width: 110,
            options: [
              { value: 'RECEIVED', label: '待处理' },
              { value: 'PROCESSED', label: '已处理' },
              { value: 'FAILED', label: '失败' },
            ],
          },
        ]}
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetail(record)}>
            详情
          </Button>
        )}
      />
      <Drawer
        title="收件事件详情"
        width={560}
        open={!!detail}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && (
          <DictDescriptions
            items={[
              { label: '类型', value: detail.type },
              { label: '事件 ID', value: detail.eventId },
              {
                label: '状态',
                value: (
                  <Tag color={STATUS_TAGS[detail.status]?.color}>
                    {STATUS_TAGS[detail.status]?.label}
                  </Tag>
                ),
              },
              { label: '处理错误', value: detail.processError ?? '—' },
              { label: '接收时间', value: fmtDateTime(detail.createdAt) },
              { label: '处理时间', value: fmtDateTime(detail.processedAt) },
              {
                label: '载荷',
                value: (
                  <pre style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap' }}>
                    {JSON.stringify(detail.payload, null, 2)}
                  </pre>
                ),
              },
            ]}
          />
        )}
      </Drawer>
    </>
  );
};
