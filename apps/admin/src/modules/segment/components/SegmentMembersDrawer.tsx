import { Drawer, Table } from 'antd';
import { useEffect, useState } from 'react';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

interface MemberRow {
  id: string;
  nickname: string | null;
  phone: string | null;
  gender: number;
  status: string;
  intentLevel: string;
  ownerName: string | null;
  paidAmountFen: number | null;
  pointsBalance: number | null;
  lastActiveAt: string | null;
}

const GENDER_LABEL: Record<number, string> = { 0: '未知', 1: '男', 2: '女' };

/** 分群成员抽屉：实时执行 DSL 的分页成员列表（与列表页人数缓存独立） */
export function SegmentMembersDrawer({
  open,
  segment,
  onClose,
}: {
  open: boolean;
  segment: { id: string; name: string; filterSpec: unknown } | null;
  onClose: () => void;
}) {
  const [items, setItems] = useState<MemberRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const pageSize = 10;

  const load = async (p: number) => {
    if (!segment) return;
    setLoading(true);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = await trpc.segment.preview.query({
        filterSpec: segment.filterSpec,
        page: p,
        limit: pageSize,
      });
      setItems(res.items);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && segment) {
      setPage(1);
      load(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, segment?.id]);

  return (
    <Drawer
      title={`成员预览：${segment?.name ?? ''}`}
      width={640}
      open={open}
      onClose={onClose}
      destroyOnClose
    >
      <Table<MemberRow>
        size="small"
        rowKey="id"
        loading={loading}
        dataSource={items}
        pagination={{
          current: page,
          pageSize,
          total,
          showTotal: (t) => `共 ${t} 人（实时计算）`,
          onChange: (p) => {
            setPage(p);
            load(p);
          },
        }}
        columns={[
          { title: '昵称', dataIndex: 'nickname', ellipsis: true },
          {
            title: '性别',
            dataIndex: 'gender',
            width: 56,
            render: (g: number) => GENDER_LABEL[g] ?? '未知',
          },
          { title: '归属', dataIndex: 'ownerName', ellipsis: true, width: 90 },
          {
            title: '企微侧消费',
            dataIndex: 'paidAmountFen',
            width: 100,
            render: (v: number | null) => (v == null ? '—' : `¥${(v / 100).toFixed(0)}`),
          },
          {
            title: '积分',
            dataIndex: 'pointsBalance',
            width: 70,
            render: (v: number | null) => v ?? '—',
          },
          {
            title: '最近活跃',
            dataIndex: 'lastActiveAt',
            width: 100,
            render: (v: string | null) => (v ? new Date(v).toLocaleDateString() : '—'),
          },
        ]}
      />
    </Drawer>
  );
}
