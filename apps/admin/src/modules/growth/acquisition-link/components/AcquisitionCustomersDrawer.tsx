import { useCallback, useEffect, useState } from 'react';
import { App as AntApp, Button, Drawer, Space, Table, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../../types/api';

interface CustomerRow {
  externalUserid: string;
  userid: string | null;
  useridName: string | null;
  chatStatus: number | null;
  state: string | null;
  contactExists: boolean;
  contactId: string | null;
  contactNickname: string | null;
}

const CHAT_STATUS_LABEL: Record<number, string> = {
  0: '未发消息',
  1: '已发消息',
  2: '未知',
};

interface AcquisitionCustomersDrawerProps {
  open: boolean;
  link: { id: string; linkName: string; campaignName?: string | null } | null;
  onClose: () => void;
}

/** 客户明细 Drawer（只读）：实时拉企微获客链接客户分页列表 */
export function AcquisitionCustomersDrawer({
  open,
  link,
  onClose,
}: AcquisitionCustomersDrawerProps) {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cursorStack, setCursorStack] = useState<Array<string | undefined>>([undefined]);

  const loadPage = useCallback(
    async (cursor: string | undefined) => {
      if (!link) return;
      setLoading(true);
      try {
        const res = (await (getTrpcClient() as LooseValue).acquisitionLink.customers.query({
          id: link.id,
          cursor,
          limit: 100,
        })) as { list?: CustomerRow[]; nextCursor?: string | null };
        setRows(res?.list ?? []);
        setNextCursor(res?.nextCursor ?? null);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '加载客户明细失败');
      } finally {
        setLoading(false);
      }
    },
    [link, message],
  );

  useEffect(() => {
    if (!open || !link) return;
    setCursorStack([undefined]);
    void loadPage(undefined);
  }, [open, link, loadPage]);

  const columns: ColumnType<CustomerRow>[] = [
    {
      title: '客户 external_userid',
      dataIndex: 'externalUserid',
      key: 'externalUserid',
      width: 200,
      ellipsis: true,
    },
    {
      title: '客户档案',
      key: 'contact',
      width: 180,
      render: (_, r) =>
        r.contactExists ? (
          <Space size={4}>
            <Tag color="success">已有 Contact</Tag>
            <Typography.Text ellipsis>{r.contactNickname ?? '-'}</Typography.Text>
          </Space>
        ) : (
          <Tag>未关联档案</Tag>
        ),
    },
    {
      title: '跟进人',
      key: 'userid',
      width: 180,
      render: (_, r) => (r.userid ? `${r.useridName ?? '-'}（${r.userid}）` : '-'),
    },
    {
      title: '聊天状态',
      dataIndex: 'chatStatus',
      key: 'chatStatus',
      width: 110,
      render: (v: number | null) =>
        v == null ? '-' : <Tag>{CHAT_STATUS_LABEL[v] ?? `未知(${v})`}</Tag>,
    },
    {
      title: '回调 state',
      dataIndex: 'state',
      key: 'state',
      width: 140,
      render: (v: string | null) => (v ? <Typography.Text code>{v}</Typography.Text> : '-'),
    },
  ];

  return (
    <Drawer
      title={`客户明细 · ${link?.campaignName || link?.linkName || ''}`}
      placement="right"
      open={open}
      onClose={onClose}
      width={820}
      destroyOnClose
    >
      <Table<CustomerRow>
        rowKey="externalUserid"
        size="small"
        columns={columns}
        dataSource={rows}
        loading={loading}
        pagination={false}
        scroll={{ x: 760 }}
      />
      <div style={{ marginTop: 16, display: 'flex', justifyContent: 'space-between' }}>
        <Typography.Text type="secondary">每页最多 100 条（企微分页游标）</Typography.Text>
        <Space>
          <Button
            disabled={cursorStack.length <= 1 || loading}
            onClick={() => {
              const next = cursorStack.slice(0, -1);
              setCursorStack(next);
              void loadPage(next[next.length - 1]);
            }}
          >
            上一页
          </Button>
          <Button
            disabled={!nextCursor || loading}
            onClick={() => {
              if (!nextCursor) return;
              const next = [...cursorStack, nextCursor];
              setCursorStack(next);
              void loadPage(nextCursor);
            }}
          >
            下一页
          </Button>
        </Space>
      </div>
    </Drawer>
  );
}
