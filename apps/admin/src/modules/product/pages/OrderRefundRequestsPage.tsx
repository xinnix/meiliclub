import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  App as AntApp,
  Button,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import dayjs from 'dayjs';
import type { OrderRefundRequestStatus } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { OrderStatusTag } from '../components/OrderStatusTag';

interface RefundRequestOrderRow {
  id: string;
  orderNo: string;
  source: string;
  status: string;
  totalAmountFen: number;
  originalAmountFen?: number | null;
  discountFen?: number | null;
  refundRequestStatus: OrderRefundRequestStatus;
  refundRequestReason: string | null;
  refundRequestNote: string | null;
  refundRequestedAt: string | null;
  refundReviewedAt: string | null;
  refundRejectReason: string | null;
  user?: { nickname?: string | null; username?: string | null; phone?: string | null } | null;
  contact?: { nickname?: string | null } | null;
  product?: { name?: string | null } | null;
  gift?: { name?: string | null } | null;
  discountCoupon?: { template?: { name?: string | null } | null } | null;
  items?: Array<{ product?: { name?: string | null } | null }>;
}

const REQUEST_STATUS_META: Record<OrderRefundRequestStatus, { label: string; color: string }> = {
  PENDING: { label: '待审核', color: 'processing' },
  APPROVED: { label: '已通过', color: 'success' },
  REJECTED: { label: '已拒绝', color: 'error' },
};

const yuan = (fen?: number | null) => `¥${((fen ?? 0) / 100).toFixed(2)}`;

export function OrderRefundRequestsPage() {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<RefundRequestOrderRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<OrderRefundRequestStatus | undefined>('PENDING');
  const [search, setSearch] = useState('');
  const [processingId, setProcessingId] = useState<string | null>(null);

  const [rejectingRow, setRejectingRow] = useState<RefundRequestOrderRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectSaving, setRejectSaving] = useState(false);

  const load = useCallback(
    async (p = page) => {
      setLoading(true);
      try {
        const res = await getTrpcClient().order.refundRequests.query({
          page: p,
          pageSize: 20,
          status: statusFilter,
          search: search.trim() || undefined,
        });
        setRows((res.items ?? []) as unknown as RefundRequestOrderRow[]);
        setTotal(res.total ?? 0);
        setPage(p);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '加载售后申请失败');
      } finally {
        setLoading(false);
      }
    },
    [page, statusFilter, search, message],
  );

  useEffect(() => {
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, search]);

  async function handleApprove(row: RefundRequestOrderRow) {
    setProcessingId(row.id);
    try {
      await getTrpcClient().order.approveRefundRequest.mutate({ id: row.id });
      message.success(
        row.totalAmountFen === 0
          ? '审核通过，已取消 0 元单并回补库存/退券'
          : '审核通过，已发起微信原路全额退款',
      );
      await load(page);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '审核通过失败');
    } finally {
      setProcessingId(null);
    }
  }

  async function handleReject() {
    if (!rejectingRow) return;
    if (!rejectReason.trim()) {
      message.warning('请填写拒绝理由');
      return;
    }
    setRejectSaving(true);
    try {
      await getTrpcClient().order.rejectRefundRequest.mutate({
        id: rejectingRow.id,
        data: { rejectReason: rejectReason.trim() },
      });
      message.success('已拒绝售后申请并通知用户');
      setRejectingRow(null);
      setRejectReason('');
      await load(page);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '拒绝失败');
    } finally {
      setRejectSaving(false);
    }
  }

  const columns: ColumnType<RefundRequestOrderRow>[] = [
    {
      title: '订单号',
      dataIndex: 'orderNo',
      key: 'orderNo',
      width: 190,
      render: (v: string, r) => <Link to={`/orders/${r.id}`}>{v}</Link>,
    },
    {
      title: '订单状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (s: string) => <OrderStatusTag status={s} />,
    },
    {
      title: '实付 / 优惠',
      key: 'amount',
      width: 150,
      render: (_, r) => (
        <div>
          <Typography.Text strong>{yuan(r.totalAmountFen)}</Typography.Text>
          {r.discountFen ? (
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                已抵 {yuan(r.discountFen)}
                {r.discountCoupon?.template?.name ? `（${r.discountCoupon.template.name}）` : ''}
              </Typography.Text>
            </div>
          ) : null}
        </div>
      ),
    },
    {
      title: '顾客',
      key: 'customer',
      width: 140,
      render: (_, r) => (
        <div>
          <div>{r.user?.nickname || r.contact?.nickname || r.user?.username || '-'}</div>
          {r.user?.phone && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {r.user.phone}
            </Typography.Text>
          )}
        </div>
      ),
    },
    {
      title: '申请原因与说明',
      key: 'reason',
      render: (_, r) => (
        <div>
          <Typography.Text>{r.refundRequestReason || '-'}</Typography.Text>
          {r.refundRequestNote && (
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                说明：{r.refundRequestNote}
              </Typography.Text>
            </div>
          )}
          {r.refundRejectReason && (
            <div>
              <Typography.Text type="danger" style={{ fontSize: 12 }}>
                拒绝理由：{r.refundRejectReason}
              </Typography.Text>
            </div>
          )}
        </div>
      ),
    },
    {
      title: '申请时间',
      dataIndex: 'refundRequestedAt',
      key: 'refundRequestedAt',
      width: 160,
      render: (v: string | null) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '-'),
    },
    {
      title: '审核状态',
      dataIndex: 'refundRequestStatus',
      key: 'refundRequestStatus',
      width: 90,
      render: (s: OrderRefundRequestStatus) => (
        <Tag color={REQUEST_STATUS_META[s]?.color}>{REQUEST_STATUS_META[s]?.label ?? s}</Tag>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 160,
      render: (_, r) =>
        r.refundRequestStatus === 'PENDING' ? (
          <Space size="small">
            <Popconfirm
              title={
                r.totalAmountFen === 0
                  ? '确认通过？将取消该 0 元订单、回补库存并退回未过期优惠券'
                  : `确认通过？将向用户发起微信原路全额退款 ${yuan(r.totalAmountFen)}`
              }
              onConfirm={() => handleApprove(r)}
            >
              <Button
                type="link"
                size="small"
                loading={processingId === r.id}
                style={{ padding: 0 }}
              >
                审核通过
              </Button>
            </Popconfirm>
            <Button
              type="link"
              size="small"
              danger
              style={{ padding: 0 }}
              onClick={() => {
                setRejectingRow(r);
                setRejectReason('');
              }}
            >
              拒绝
            </Button>
          </Space>
        ) : (
          <Link to={`/orders/${r.id}`}>查看订单</Link>
        ),
    },
  ];

  return (
    <div>
      <Space style={{ marginBottom: 16 }} wrap>
        <Input.Search
          placeholder="搜索订单号"
          allowClear
          style={{ width: 220 }}
          onSearch={(val) => setSearch(val)}
          onChange={(e) => {
            if (!e.target.value) setSearch('');
          }}
        />
        <Select
          style={{ width: 140 }}
          allowClear
          placeholder="全部申请"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'PENDING', label: '待审核' },
            { value: 'APPROVED', label: '已通过' },
            { value: 'REJECTED', label: '已拒绝' },
          ]}
        />
        <Button onClick={() => load(page)}>刷新</Button>
      </Space>

      <Table<RefundRequestOrderRow>
        rowKey="id"
        loading={loading}
        dataSource={rows}
        columns={columns}
        pagination={{
          current: page,
          pageSize: 20,
          total,
          onChange: (p) => void load(p),
        }}
      />

      <Modal
        open={Boolean(rejectingRow)}
        title={`拒绝售后申请 - ${rejectingRow?.orderNo ?? ''}`}
        onCancel={() => setRejectingRow(null)}
        onOk={handleReject}
        confirmLoading={rejectSaving}
        okText="确认拒绝并通知用户"
        destroyOnClose
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          拒绝后将通过站内服务提醒通知用户，并在订单详情页展示拒绝理由。
        </Typography.Paragraph>
        <Input.TextArea
          rows={3}
          maxLength={200}
          showCount
          placeholder="请输入拒绝理由（必填）"
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
        />
      </Modal>
    </div>
  );
}
