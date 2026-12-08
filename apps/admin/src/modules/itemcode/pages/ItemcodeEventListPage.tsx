import { useState } from 'react';
import { Button, Drawer, message, Popconfirm, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { DictDescriptions, fmtDateTime } from '../components/dictView';

/**
 * M3-R 一物一码入站事件死信视图（itemcode_events 只读 + 重放）。
 * DEAD_LETTER/FAILED 行是规则引擎/契约问题线索：死因（processError）写明实收值；
 * 「重放」重置 RECEIVED 重走目录校验+规则（幂等，重放不会造重复任务）。
 */

interface EventRecord {
  id: string;
  eventId: string;
  type: string;
  payload: unknown;
  status: 'RECEIVED' | 'PROCESSED' | 'DEAD_LETTER' | 'FAILED';
  processError: string | null;
  occurredAt: string | null;
  processedAt: string | null;
  createdAt: string;
  [key: string]: unknown;
}

const STATUS_TAGS: Record<EventRecord['status'], { color: string; label: string }> = {
  RECEIVED: { color: 'processing', label: '待处理' },
  PROCESSED: { color: 'success', label: '已处理' },
  DEAD_LETTER: { color: 'error', label: '死信' },
  FAILED: { color: 'warning', label: '失败' },
};

/** 死因摘要（首行；详情抽屉看全文） */
function errorSummary(v: string | null): string {
  if (!v) return '—';
  return v.length > 80 ? `${v.slice(0, 80)}…` : v;
}

export const ItemcodeEventListPage = () => {
  const [detail, setDetail] = useState<EventRecord | null>(null);
  const [reloading, setReloading] = useState(0);
  const [replaying, setReplaying] = useState<string | null>(null);

  const replay = async (record: EventRecord) => {
    setReplaying(record.eventId);
    try {
      const res = (await (
        getTrpcClient() as {
          itemcode: {
            replayInboundEvent: { mutate: (i: { eventId: string }) => Promise<{ status: string }> };
          };
        }
      ).itemcode.replayInboundEvent.mutate({ eventId: record.eventId })) as { status: string };
      if (res.status === 'dead_letter') {
        void message.warning(`重放仍进死信，详情看死因`);
      } else {
        void message.success(`已重放 ${record.eventId}（${res.status}）`);
      }
      setReloading((n) => n + 1); // 刷新列表    } catch {
      void message.error('重放失败，请看后端日志');
    } finally {
      setReplaying(null);
    }
  };

  const columns: ColumnType<EventRecord>[] = [
    {
      title: '接收时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 160,
      render: fmtDateTime,
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 220,
      render: (v) => <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</span>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (v: EventRecord['status']) => (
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
      title: '死因',
      dataIndex: 'processError',
      key: 'processError',
      ellipsis: true,
      render: errorSummary,
    },
    {
      title: '处理时间',
      dataIndex: 'processedAt',
      key: 'processedAt',
      width: 160,
      render: fmtDateTime,
    },
  ];

  return (
    <>
      <StandardListPage<EventRecord>
        key={reloading} // 重放后重挂以刷新列表（StandardListPage 无外部刷新口）
        resource="itemcode"
        title="入站事件死信"
        columns={columns}
        hideCreateButton
        meta={{ method: 'inboundEvents' }}
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '状态',
            width: 110,
            options: [
              { value: 'RECEIVED', label: '待处理' },
              { value: 'PROCESSED', label: '已处理' },
              { value: 'DEAD_LETTER', label: '死信' },
              { value: 'FAILED', label: '失败' },
            ],
          },
          { field: 'type', type: 'input', placeholder: '事件类型（模糊）', width: 180 },
        ]}
        renderRowActions={(record) => (
          <>
            <Button type="link" size="small" onClick={() => setDetail(record)}>
              详情
            </Button>
            {(record.status === 'DEAD_LETTER' || record.status === 'FAILED') && (
              <Popconfirm
                title="重放将重走目录校验与规则引擎，确定？"
                onConfirm={() => void replay(record)}
              >
                <Button type="link" size="small" loading={replaying === record.eventId}>
                  重放
                </Button>
              </Popconfirm>
            )}
          </>
        )}
      />
      <Drawer
        title="入站事件详情"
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
              { label: '死因', value: detail.processError ?? '—' },
              { label: '接收时间', value: fmtDateTime(detail.createdAt) },
              { label: '业务时间', value: fmtDateTime(detail.occurredAt) },
              { label: '处理时间', value: fmtDateTime(detail.processedAt) },
              {
                label: '实收载荷',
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
