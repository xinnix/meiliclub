import { useParams, useNavigate } from 'react-router-dom';
import { useOne, useUpdate, useInvalidate } from '@refinedev/core';
import { Card, Descriptions, Button, Spin, Typography, Tag, message, Space, Table } from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { OrderStatusTag } from '../components/OrderStatusTag';
import type { LooseValue } from '../../../types/api';

const billingCycleLabels: Record<string, string> = {
  ONE_TIME: '一次性',
  MONTHLY: '月付',
  YEARLY: '年付',
  LIFETIME: '终身',
};

const sourceLabels: Record<string, string> = {
  KF_SESSION: 'KF 会话',
  MINIAPP: '小程序',
  ADMIN_MANUAL: '后台手工',
  POINTS_REDEEM: '积分兑换',
  COUPON_REDEEM: '兑换卡',
};

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { query } = useOne({ resource: 'order', id });
  const { data: responseData, isLoading, refetch } = query;
  const order = (responseData?.data as LooseValue) ?? null;
  const { mutate: retrySync } = useUpdate();
  const invalidate = useInvalidate();

  const handleRetrySync = () => {
    retrySync(
      {
        resource: 'order',
        id,
        meta: { method: 'retryShippingSync' },
        values: {},
      },
      {
        onSuccess: () => {
          message.success('发货信息已同步微信');
          refetch();
          invalidate({ resource: 'order', invalidates: ['list'] });
        },
        onError: (error) => {
          message.error(`同步失败：${error?.message || '请稍后重试'}`);
        },
      },
    );
  };

  if (isLoading) return <Spin size="large" style={{ display: 'block', margin: '100px auto' }} />;
  if (!order) return <Typography.Text>订单不存在</Typography.Text>;

  const addressSnapshot = order.addressSnapshot as
    | {
        receiver?: string;
        phone?: string;
        province?: string;
        city?: string;
        district?: string;
        detail?: string;
      }
    | null
    | undefined;

  return (
    <div style={{ maxWidth: 900, margin: '0 auto', padding: '24px 0' }}>
      <Button
        icon={<ArrowLeftOutlined />}
        onClick={() => navigate('/orders')}
        style={{ marginBottom: 16 }}
      >
        返回订单列表
      </Button>

      <Card title={`订单 ${order.orderNo}`} style={{ marginBottom: 16 }}>
        <Descriptions column={2} bordered size="small">
          <Descriptions.Item label="订单号">{order.orderNo}</Descriptions.Item>
          <Descriptions.Item label="状态">
            <OrderStatusTag status={order.status} />
          </Descriptions.Item>
          <Descriptions.Item label="来源">
            <Tag color={order.source === 'POINTS_REDEEM' ? 'orange' : 'blue'}>
              {sourceLabels[order.source] || order.source}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="数量">{order.quantity}</Descriptions.Item>
          <Descriptions.Item label="金额">
            {order.source === 'POINTS_REDEEM' ? (
              <span style={{ color: '#fa8c16' }}>
                {order.pointsCost ?? 0} 积分
                {order.totalAmountFen > 0 ? ` + ¥${(order.totalAmountFen / 100).toFixed(2)}` : ''}
              </span>
            ) : (
              `¥${(order.totalAmountFen / 100).toFixed(2)}`
            )}
          </Descriptions.Item>
          <Descriptions.Item label="客户">{order.contact?.nickname || '-'}</Descriptions.Item>
          <Descriptions.Item label="下单时间">
            {new Date(order.createdAt).toLocaleString('zh-CN')}
          </Descriptions.Item>
          <Descriptions.Item label="支付时间">
            {order.paidAt ? new Date(order.paidAt).toLocaleString('zh-CN') : '-'}
          </Descriptions.Item>
          {(order.shipCompany || order.shipNo) && (
            <>
              <Descriptions.Item label="物流公司">{order.shipCompany || '-'}</Descriptions.Item>
              <Descriptions.Item label="物流单号">{order.shipNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="发货时间">
                {order.shippedAt ? new Date(order.shippedAt).toLocaleString('zh-CN') : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="确认收货时间">
                {order.confirmedAt ? new Date(order.confirmedAt).toLocaleString('zh-CN') : '-'}
              </Descriptions.Item>
            </>
          )}
          {order.paidTransactionId && (
            <Descriptions.Item label="微信发货上报" span={2}>
              {order.wechatShippingUploadedAt ? (
                <Typography.Text type="success">
                  已上报（{new Date(order.wechatShippingUploadedAt).toLocaleString('zh-CN')}）
                </Typography.Text>
              ) : order.wechatShippingError ? (
                <Space size="small">
                  <Typography.Text type="danger" style={{ whiteSpace: 'pre-wrap' }}>
                    {order.wechatShippingError}
                  </Typography.Text>
                  <Button size="small" onClick={handleRetrySync}>
                    重试同步
                  </Button>
                </Space>
              ) : (
                <Typography.Text type="secondary">待上报</Typography.Text>
              )}
            </Descriptions.Item>
          )}
        </Descriptions>
      </Card>

      {order.source === 'POINTS_REDEEM' && order.gift && (
        <Card title="礼品信息" style={{ marginBottom: 16 }}>
          <Descriptions column={2} bordered size="small">
            <Descriptions.Item label="礼品名称">{order.gift.name}</Descriptions.Item>
            <Descriptions.Item label="消耗积分">{order.pointsCost ?? 0} 积分</Descriptions.Item>
            {order.totalAmountFen > 0 && (
              <Descriptions.Item label="换购邮费">
                ¥{(order.totalAmountFen / 100).toFixed(2)}
              </Descriptions.Item>
            )}
          </Descriptions>
        </Card>
      )}

      {order.source === 'POINTS_REDEEM' && addressSnapshot && (
        <Card title="收货地址" style={{ marginBottom: 16 }}>
          <Descriptions column={2} bordered size="small">
            <Descriptions.Item label="收货人">{addressSnapshot.receiver || '-'}</Descriptions.Item>
            <Descriptions.Item label="联系电话">{addressSnapshot.phone || '-'}</Descriptions.Item>
            <Descriptions.Item label="地址" span={2}>
              {[
                addressSnapshot.province,
                addressSnapshot.city,
                addressSnapshot.district,
                addressSnapshot.detail,
              ]
                .filter(Boolean)
                .join(' ') || '-'}
            </Descriptions.Item>
          </Descriptions>
        </Card>
      )}

      {(order.status === 'REFUNDING' || order.status === 'REFUNDED') && (
        <Card title="退款信息" style={{ marginBottom: 16 }}>
          <Descriptions column={2} bordered size="small">
            <Descriptions.Item label="退款金额">
              {order.refundAmountFen ? `¥${(order.refundAmountFen / 100).toFixed(2)}` : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="退款原因">{order.refundReason || '-'}</Descriptions.Item>
            <Descriptions.Item label="退款时间">
              {order.refundedAt ? new Date(order.refundedAt).toLocaleString('zh-CN') : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="支付流水号">
              {order.paidTransactionId || '-'}
            </Descriptions.Item>
          </Descriptions>
        </Card>
      )}

      {order.items?.length > 1 && (
        <Card title="商品明细" style={{ marginBottom: 16 }}>
          <Table
            size="small"
            pagination={false}
            rowKey="id"
            dataSource={order.items}
            columns={[
              { title: '商品名称', dataIndex: ['product', 'name'], key: 'name' },
              {
                title: '单价',
                dataIndex: 'unitPriceFen',
                key: 'unitPriceFen',
                width: 120,
                render: (val: number) => `¥${(val / 100).toFixed(2)}`,
              },
              { title: '数量', dataIndex: 'quantity', key: 'quantity', width: 80 },
              {
                title: '小计',
                dataIndex: 'totalAmountFen',
                key: 'totalAmountFen',
                width: 120,
                render: (val: number) => `¥${(val / 100).toFixed(2)}`,
              },
            ]}
          />
        </Card>
      )}

      {order.product && (
        <Card title="产品信息">
          <Descriptions column={2} bordered size="small">
            <Descriptions.Item label="产品名称">{order.product.name}</Descriptions.Item>
            <Descriptions.Item label="标识">{order.product.slug}</Descriptions.Item>
            <Descriptions.Item label="单价">
              ¥{(order.unitPriceFen / 100).toFixed(2)}
            </Descriptions.Item>
            <Descriptions.Item label="计费周期">
              {billingCycleLabels[order.product.billingCycle] || '-'}
            </Descriptions.Item>
          </Descriptions>
        </Card>
      )}
    </div>
  );
}
