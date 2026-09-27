import { Space, Button, message, Modal, Input, Typography, Tag } from 'antd';
import { useState } from 'react';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { OrderStatusTag } from '../components/OrderStatusTag';
import { useUpdate, useInvalidate } from '@refinedev/core';
import { useNavigate, useSearchParams } from 'react-router-dom';

const sourceLabels: Record<string, { text: string; color: string }> = {
  KF_SESSION: { text: 'KF 会话', color: 'blue' },
  MINIAPP: { text: '小程序', color: 'green' },
  ADMIN_MANUAL: { text: '后台手工', color: 'default' },
  POINTS_REDEEM: { text: '积分兑换', color: 'orange' },
  COUPON_REDEEM: { text: '兑换卡', color: 'purple' },
};

interface OrderRecord {
  id: string;
  orderNo: string;
  contactId: string;
  productId: string;
  quantity: number;
  totalAmountFen: number;
  pointsCost?: number;
  source: string;
  status: string;
  createdAt: string;
  product?: { id: string; name: string; coverImage?: string };
  gift?: { id: string; name: string; coverImage?: string };
  contact?: { id: string; nickname?: string; avatarUrl?: string };
  [key: string]: unknown;
}

const columns: ColumnType<OrderRecord>[] = [
  { title: '订单号', dataIndex: 'orderNo', key: 'orderNo', width: 180 },
  {
    title: '客户',
    key: 'contact',
    width: 120,
    render: (_: unknown, record: OrderRecord) => record.contact?.nickname || '-',
  },
  {
    title: '商品/礼品',
    key: 'item',
    width: 160,
    render: (_: unknown, record: OrderRecord) => record.product?.name || record.gift?.name || '-',
  },
  {
    title: '来源',
    dataIndex: 'source',
    key: 'source',
    width: 100,
    render: (val: string) => {
      const config = sourceLabels[val] || { text: val, color: 'default' };
      return <Tag color={config.color}>{config.text}</Tag>;
    },
  },
  {
    title: '金额',
    dataIndex: 'totalAmountFen',
    key: 'amount',
    width: 110,
    render: (val: number, record: OrderRecord) =>
      record.source === 'POINTS_REDEEM' ? (
        <span style={{ color: '#fa8c16' }}>{record.pointsCost ?? 0} 积分</span>
      ) : (
        `¥${(val / 100).toFixed(2)}`
      ),
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (val: string) => <OrderStatusTag status={val} />,
  },
  {
    title: '下单时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 170,
    render: (val: string) => (val ? new Date(val).toLocaleString('zh-CN') : '-'),
  },
];

export function OrderListPage() {
  // 支持外部带参跳转（工作台待办等）：/orders?status=PAID
  const [searchParams] = useSearchParams();
  const statusParam = searchParams.get('status') || undefined;
  const [refundModal, setRefundModal] = useState<{
    visible: boolean;
    orderId: string;
    orderNo: string;
  }>({
    visible: false,
    orderId: '',
    orderNo: '',
  });
  const [cancelModal, setCancelModal] = useState<{
    visible: boolean;
    orderId: string;
    orderNo: string;
  }>({
    visible: false,
    orderId: '',
    orderNo: '',
  });
  const [refundReason, setRefundReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const { mutate: refundOrder } = useUpdate();
  const { mutate: cancelRedeemOrder } = useUpdate();
  const invalidate = useInvalidate();
  const navigate = useNavigate();

  const handleRefund = () => {
    if (!refundReason.trim()) {
      message.warning('请输入退款原因');
      return;
    }
    refundOrder(
      {
        resource: 'order',
        id: refundModal.orderId,
        meta: { action: 'refundOrder' },
        values: { refundReason },
      },
      {
        onSuccess: () => {
          message.success('退款申请已提交');
          setRefundModal({ visible: false, orderId: '', orderNo: '' });
          setRefundReason('');
        },
      },
    );
  };

  const handleCancelRedeem = () => {
    if (!cancelReason.trim()) {
      message.warning('请输入取消原因');
      return;
    }
    cancelRedeemOrder(
      {
        resource: 'order',
        id: cancelModal.orderId,
        meta: { action: 'cancelRedeemOrder' },
        values: { cancelReason },
      },
      {
        onSuccess: () => {
          message.success('兑换单已取消，积分已退回');
          setCancelModal({ visible: false, orderId: '', orderNo: '' });
          setCancelReason('');
          invalidate({ resource: 'order', invalidates: ['list'] });
        },
        onError: (error: any) => {
          message.error(error?.message || '取消失败');
        },
      },
    );
  };

  return (
    <>
      <StandardListPage<OrderRecord>
        resource="order"
        title="订单管理"
        columns={columns}
        hideCreateButton
        defaultFilters={statusParam ? { status: statusParam } : undefined}
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '订单状态',
            options: [
              { value: 'PENDING', label: '待支付' },
              { value: 'PAID', label: '已支付' },
              { value: 'COMPLETED', label: '已完成' },
              { value: 'REFUNDING', label: '退款中' },
              { value: 'REFUNDED', label: '已退款' },
              { value: 'CANCELLED', label: '已取消' },
            ],
          },
          {
            field: 'source',
            type: 'select',
            placeholder: '订单来源',
            options: [
              { value: 'KF_SESSION', label: 'KF 会话' },
              { value: 'MINIAPP', label: '小程序' },
              { value: 'ADMIN_MANUAL', label: '后台手工' },
              { value: 'POINTS_REDEEM', label: '积分兑换' },
            ],
          },
        ]}
        permissions={{
          delete: 'order:refund',
        }}
        renderRowActions={(record) => (
          <Space size="small">
            <Button size="small" type="link" onClick={() => navigate(`/orders/${record.id}`)}>
              详情
            </Button>
            {record.status === 'PAID' && record.source === 'POINTS_REDEEM' && (
              <Button
                size="small"
                type="link"
                danger
                onClick={() =>
                  setCancelModal({ visible: true, orderId: record.id, orderNo: record.orderNo })
                }
              >
                取消退积分
              </Button>
            )}
            {record.status === 'PAID' && record.source !== 'POINTS_REDEEM' && (
              <Button
                size="small"
                type="link"
                danger
                onClick={() =>
                  setRefundModal({ visible: true, orderId: record.id, orderNo: record.orderNo })
                }
              >
                退款
              </Button>
            )}
          </Space>
        )}
      />

      <Modal
        title={`退款 - ${refundModal.orderNo}`}
        open={refundModal.visible}
        onOk={handleRefund}
        onCancel={() => {
          setRefundModal({ visible: false, orderId: '', orderNo: '' });
          setRefundReason('');
        }}
        okText="确认退款"
        cancelText="取消"
      >
        <div style={{ marginBottom: 16 }}>
          <Typography.Text>请输入退款原因：</Typography.Text>
          <Input.TextArea
            rows={3}
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            placeholder="请说明退款原因"
          />
        </div>
      </Modal>

      <Modal
        title={`取消兑换退积分 - ${cancelModal.orderNo}`}
        open={cancelModal.visible}
        onOk={handleCancelRedeem}
        onCancel={() => {
          setCancelModal({ visible: false, orderId: '', orderNo: '' });
          setCancelReason('');
        }}
        okText="确认取消"
        cancelText="返回"
      >
        <div style={{ marginBottom: 16 }}>
          <Typography.Text type="warning">
            取消后消耗的积分将退回用户账户、礼品库存回补，不可恢复。
          </Typography.Text>
          <Input.TextArea
            rows={3}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="请说明取消原因"
            style={{ marginTop: 12 }}
          />
        </div>
      </Modal>
    </>
  );
}
