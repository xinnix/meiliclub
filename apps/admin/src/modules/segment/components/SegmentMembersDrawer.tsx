import { Alert, Drawer, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { GENDER_LABEL } from './conditionFormat';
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

/** 分群成员抽屉：实时执行 DSL 的分页成员列表 + 三口径统计（与列表页人数缓存独立） */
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
  const [reachableCount, setReachableCount] = useState(0);
  const [couponableCount, setCouponableCount] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pageSize = 10;

  const load = async (p: number) => {
    if (!segment) return;
    setLoading(true);
    setError(null);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = await trpc.segment.preview.query({
        filterSpec: segment.filterSpec,
        page: p,
        limit: pageSize,
      });
      setItems(res.items);
      setTotal(res.total);
      setReachableCount(res.reachableCount);
      setCouponableCount(res.couponableCount);
      setWarnings(res.warnings ?? []);
    } catch (e) {
      setError(e?.message ?? '成员加载失败');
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
      width={760}
      open={open}
      onClose={onClose}
      destroyOnClose
    >
      <Space size={8} wrap style={{ marginBottom: 12 }}>
        <Tag color="blue">全部命中 {total} 人</Tag>
        <Tag color="green">企微群发可达 {reachableCount} 人</Tag>
        <Tag color="purple">可发券（已归并小程序）{couponableCount} 人</Tag>
      </Space>
      <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 8 }}>
        群发可达 = 有企微 external_userid 且有归属销售；可发券 = 已归并小程序账号的成员。
      </Typography.Text>
      {warnings.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message={
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          }
          style={{ marginBottom: 12 }}
        />
      )}
      {error && <Alert type="error" message={error} showIcon style={{ marginBottom: 12 }} />}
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
            title: '手机号',
            dataIndex: 'phone',
            width: 110,
            render: (v: string | null) => v ?? '—',
          },
          {
            title: '性别',
            dataIndex: 'gender',
            width: 56,
            render: (g: number) => GENDER_LABEL[g] ?? '未知',
          },
          { title: '归属', dataIndex: 'ownerName', ellipsis: true, width: 90 },
          {
            title: '全渠道累计消费',
            dataIndex: 'paidAmountFen',
            width: 120,
            render: (v: number | null) => (v == null ? '—' : `¥${(v / 100).toFixed(2)}`),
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
