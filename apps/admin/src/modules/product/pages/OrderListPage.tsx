import { Space, Button, message, Modal, Input, Select, Typography, Tag } from 'antd';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { OrderStatusTag } from '../components/OrderStatusTag';
import { useUpdate, useInvalidate } from '@refinedev/core';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

const trpc = getTrpcClient() as LooseValue;

const sourceLabels: Record<string, { text: string; color: string }> = {
  KF_SESSION: { text: 'KF 会话', color: 'blue' },
  MINIAPP: { text: '小程序', color: 'green' },
  ADMIN_MANUAL: { text: '后台手工', color: 'default' },
  STORE: { text: '门店收银', color: 'cyan' },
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
  wechatShippingError?: string | null;
  product?: { id: string; name: string; coverImage?: string };
  gift?: { id: string; name: string; coverImage?: string };
  items?: { id: string; quantity: number; product?: { id: string; name: string } | null }[];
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
    render: (_: unknown, record: OrderRecord) => {
      const first = record.items?.[0]?.product?.name ?? record.product?.name ?? record.gift?.name;
      if (!first) return '-';
      if ((record.items?.length ?? 0) > 1) {
        return (
          <span>
            {first} <Tag style={{ marginLeft: 4 }}>+{record.items!.length - 1}</Tag>
          </span>
        );
      }
      return first;
    },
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
    render: (val: number, record: OrderRecord) => {
      if (record.source === 'POINTS_REDEEM') {
        // 积分+现金兑换单附现金部分
        const cash = val > 0 ? ` + ¥${(val / 100).toFixed(2)}` : '';
        return (
          <span style={{ color: '#fa8c16' }}>
            {record.pointsCost ?? 0} 积分{cash}
          </span>
        );
      }
      return `¥${(val / 100).toFixed(2)}`;
    },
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

interface DeliveryOption {
  value: string;
  label: string;
}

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
  const [shipModal, setShipModal] = useState<{
    visible: boolean;
    orderId: string;
    orderNo: string;
  }>({
    visible: false,
    orderId: '',
    orderNo: '',
  });
  const [verifyModal, setVerifyModal] = useState<{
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
  const [shipCompanyCode, setShipCompanyCode] = useState<string>();
  const [shipNo, setShipNo] = useState('');
  const { mutate: refundOrder } = useUpdate();
  const { mutate: cancelRedeemOrder } = useUpdate();
  const { mutate: shipOrderMutate } = useUpdate();
  const { mutate: retrySync } = useUpdate();
  const { mutate: verifyRedeemOrder } = useUpdate();
  const invalidate = useInvalidate();
  const navigate = useNavigate();

  // 微信运力列表：打开发货 Modal 时懒加载（后端 24h 内存缓存 + 常用快递兜底）
  const deliveryListQuery = useQuery<DeliveryOption[]>({
    queryKey: ['order', 'deliveryList'],
    queryFn: async () => trpc.order.deliveryList.query(),
    enabled: shipModal.visible,
    staleTime: 24 * 3600 * 1000,
  });

  const closeModalAndReset = (
    setter: React.Dispatch<
      React.SetStateAction<{ visible: boolean; orderId: string; orderNo: string }>
    >,
  ) => {
    setter({ visible: false, orderId: '', orderNo: '' });
    invalidate({ resource: 'order', invalidates: ['list'] });
  };

  const handleRefund = () => {
    if (!refundReason.trim()) {
      message.warning('请输入退款原因');
      return;
    }
    refundOrder(
      {
        resource: 'order',
        id: refundModal.orderId,
        meta: { method: 'refundOrder' },
        values: { data: { refundReason } },
      },
      {
        onSuccess: () => {
          message.success('退款申请已提交');
          closeModalAndReset(setRefundModal);
          setRefundReason('');
        },
        onError: (error) => {
          message.error(error?.message || '退款失败');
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
        meta: { method: 'cancelRedeemOrder' },
        values: { data: { cancelReason } },
      },
      {
        onSuccess: () => {
          message.success('兑换单已取消，积分已退回');
          closeModalAndReset(setCancelModal);
          setCancelReason('');
        },
        onError: (error) => {
          message.error(error?.message || '取消失败');
        },
      },
    );
  };

  const handleShip = () => {
    if (!shipCompanyCode) {
      message.warning('请选择快递公司');
      return;
    }
    if (!shipNo.trim()) {
      message.warning('请输入快递单号');
      return;
    }
    const deliveryLabel =
      deliveryListQuery.data?.find((d) => d.value === shipCompanyCode)?.label || shipCompanyCode;
    shipOrderMutate(
      {
        resource: 'order',
        id: shipModal.orderId,
        meta: { method: 'shipOrder' },
        values: {
          data: {
            shipCompany: deliveryLabel,
            shipCompanyCode,
            shipNo: shipNo.trim(),
          },
        },
      },
      {
        onSuccess: () => {
          message.success('发货成功，发货信息已同步微信');
          closeModalAndReset(setShipModal);
          setShipCompanyCode(undefined);
          setShipNo('');
        },
        onError: (error) => {
          message.error(error?.message || '发货失败');
        },
      },
    );
  };

  const handleRetrySync = (record: OrderRecord) => {
    retrySync(
      {
        resource: 'order',
        id: record.id,
        meta: { method: 'retryShippingSync' },
        values: {},
      },
      {
        onSuccess: () => {
          message.success('发货信息已同步微信');
          invalidate({ resource: 'order', invalidates: ['list'] });
        },
        onError: (error) => {
          message.error(`同步失败：${error?.message || '请稍后重试'}`);
        },
      },
    );
  };

  const handleVerifyRedeem = () => {
    verifyRedeemOrder(
      {
        resource: 'order',
        id: verifyModal.orderId,
        meta: { method: 'verifyRedeemOrder' },
        values: { orderNo: verifyModal.orderNo },
      },
      {
        onSuccess: () => {
          message.success('核销成功');
          closeModalAndReset(setVerifyModal);
        },
        onError: (error) => {
          message.error(error?.message || '核销失败');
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
              { value: 'PAID', label: '待发货' },
              { value: 'SHIPPED', label: '待收货' },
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
              { value: 'STORE', label: '门店收银' },
              { value: 'POINTS_REDEEM', label: '积分兑换' },
              { value: 'COUPON_REDEEM', label: '兑换卡' },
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
            {record.status === 'PAID' && (
              <Button
                size="small"
                type="link"
                onClick={() =>
                  setShipModal({ visible: true, orderId: record.id, orderNo: record.orderNo })
                }
              >
                发货
              </Button>
            )}
            {record.status === 'SHIPPED' && record.wechatShippingError && (
              <Button size="small" type="link" onClick={() => handleRetrySync(record)}>
                重试同步
              </Button>
            )}
            {record.status === 'PAID' &&
              record.source === 'POINTS_REDEEM' &&
              !record.totalAmountFen && (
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
            {/* 0 元兑换卡/礼品单核销（线下提货）：建单即 PAID，凭订单号原子核销 */}
            {record.status === 'PAID' &&
              (record.source === 'POINTS_REDEEM' || record.source === 'COUPON_REDEEM') &&
              !record.totalAmountFen && (
                <Button
                  size="small"
                  type="link"
                  onClick={() =>
                    setVerifyModal({ visible: true, orderId: record.id, orderNo: record.orderNo })
                  }
                >
                  核销
                </Button>
              )}
            {record.status === 'PAID' &&
              (record.source !== 'POINTS_REDEEM' || record.totalAmountFen > 0) && (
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
        title={`发货 - ${shipModal.orderNo}`}
        open={shipModal.visible}
        onOk={handleShip}
        onCancel={() => {
          setShipModal({ visible: false, orderId: '', orderNo: '' });
          setShipCompanyCode(undefined);
          setShipNo('');
        }}
        okText="确认发货"
        cancelText="取消"
      >
        <div style={{ marginBottom: 16 }}>
          <Typography.Text>快递公司：</Typography.Text>
          <Select
            style={{ width: '100%', marginTop: 4 }}
            placeholder="选择快递公司"
            showSearch
            optionFilterProp="label"
            loading={deliveryListQuery.isLoading}
            options={deliveryListQuery.data ?? []}
            value={shipCompanyCode}
            onChange={(val) => setShipCompanyCode(val)}
          />
        </div>
        <div>
          <Typography.Text>快递单号：</Typography.Text>
          <Input
            style={{ marginTop: 4 }}
            value={shipNo}
            onChange={(e) => setShipNo(e.target.value)}
            placeholder="物流单号"
          />
        </div>
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
          发货后将自动同步发货信息到微信（买家会收到发货通知）。
        </Typography.Text>
      </Modal>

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

      <Modal
        title={`核销 - ${verifyModal.orderNo}`}
        open={verifyModal.visible}
        onOk={handleVerifyRedeem}
        onCancel={() => {
          setVerifyModal({ visible: false, orderId: '', orderNo: '' });
        }}
        okText="确认核销"
        cancelText="返回"
      >
        <Typography.Text type="warning">
          确认客户已到店领取？核销后订单完成，不可再取消退积分。
        </Typography.Text>
      </Modal>
    </>
  );
}
