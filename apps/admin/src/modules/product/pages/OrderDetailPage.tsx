import { useParams, useNavigate } from 'react-router-dom';
import { useOne, useUpdate, useInvalidate } from '@refinedev/core';
import { Card, Descriptions, Button, Spin, Typography, Tag, message, Space, Table } from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { OrderStatusTag } from '../components/OrderStatusTag';
import type { LooseValue } from '../../../types/api';
import { LEDGER_STATUS_META, PAYEE_TYPE_META } from '../../settlement/constants';
import { bpsToPercent, fmtTime, fmtYuan } from '../../settlement/utils';

interface OrderProfitSharingLedger {
  id: string;
  status: string;
  payeeType: string;
  calcBaseFen: number;
  feeRateBps?: number;
  feeAmountFen?: number;
  distributableBaseFen?: number;
  dealerRateBps: number;
  dealerAmountFen: number;
  storeRateBps: number;
  storeAmountFen: number;
  beauticianRateBps: number;
  beauticianAmountFen: number;
  brandAmountFen: number;
  recordedAt: string;
  ruleSnapshot?: unknown;
}

interface OrderProfitSharing {
  ledger: OrderProfitSharingLedger | null;
}

/** 规则快照 → 展示用规则标识（快照无规则名称字段，取命中规则 ID；兼容历史分行形状） */
function resolveRuleLabel(snapshot: unknown): string {
  if (!snapshot || typeof snapshot !== 'object') return '—';
  const snap = snapshot as {
    rule?: { id?: string } | null;
    dealer?: { id?: string } | null;
    store?: { id?: string } | null;
    brand?: { id?: string } | null;
  };
  if ('rule' in snap) {
    if (!snap.rule) return '未命中规则';
    return snap.rule.id || '—';
  }
  const ids = [snap.dealer?.id, snap.store?.id, snap.brand?.id].filter(Boolean);
  return ids.length ? ids.join(' / ') : '—';
}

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

  const profitSharing = order.profitSharing as OrderProfitSharing | undefined;
  const ledger = profitSharing?.ledger ?? null;
  const payeeRows = ledger
    ? [
        {
          key: 'dealer',
          payee: '经销商',
          rateBps: ledger.dealerRateBps as number | null,
          amountFen: ledger.dealerAmountFen,
        },
        {
          key: 'store',
          payee: '门店',
          rateBps: ledger.storeRateBps as number | null,
          amountFen: ledger.storeAmountFen,
        },
        {
          key: 'beautician',
          payee: '美容师',
          rateBps: (ledger.beauticianRateBps ?? 0) as number | null,
          amountFen: ledger.beauticianAmountFen ?? 0,
        },
        {
          key: 'brand',
          payee: '品牌',
          rateBps: null as number | null,
          amountFen: ledger.brandAmountFen,
        },
      ]
    : [];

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

      {profitSharing !== undefined && (
        <Card title="分账信息" style={{ marginBottom: 16 }}>
          {ledger ? (
            <>
              <Descriptions column={2} bordered size="small">
                <Descriptions.Item label="状态">
                  <Tag color={LEDGER_STATUS_META[ledger.status]?.color ?? 'default'}>
                    {LEDGER_STATUS_META[ledger.status]?.label ?? ledger.status}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="计算基数">
                  {fmtYuan(ledger.calcBaseFen)}
                </Descriptions.Item>
                <Descriptions.Item label="手续费">
                  {fmtYuan(ledger.feeAmountFen ?? 0)}（费率 {bpsToPercent(ledger.feeRateBps ?? 0)}，
                  {ledger.feeRateBps ?? 0} bps）
                </Descriptions.Item>
                <Descriptions.Item label="可分配基数">
                  {fmtYuan(
                    ledger.distributableBaseFen ?? ledger.calcBaseFen - (ledger.feeAmountFen ?? 0),
                  )}
                </Descriptions.Item>
                <Descriptions.Item label="收款方类型">
                  <Tag color={PAYEE_TYPE_META[ledger.payeeType]?.color ?? 'default'}>
                    {PAYEE_TYPE_META[ledger.payeeType]?.label ?? ledger.payeeType}
                  </Tag>
                </Descriptions.Item>
                <Descriptions.Item label="记账时间">{fmtTime(ledger.recordedAt)}</Descriptions.Item>
                <Descriptions.Item label="规则">
                  {resolveRuleLabel(ledger.ruleSnapshot)}
                </Descriptions.Item>
                <Descriptions.Item label="分账流水">
                  <Typography.Link onClick={() => navigate('/settlement/ledgers')}>
                    查看分账流水
                  </Typography.Link>
                </Descriptions.Item>
              </Descriptions>
              <Table
                size="small"
                pagination={false}
                rowKey="key"
                style={{ marginTop: 12 }}
                dataSource={payeeRows}
                columns={[
                  { title: '受益方', dataIndex: 'payee', key: 'payee' },
                  {
                    title: '比例',
                    dataIndex: 'rateBps',
                    key: 'rateBps',
                    render: (val: number | null) => (val == null ? '—' : bpsToPercent(val)),
                  },
                  {
                    title: '金额',
                    dataIndex: 'amountFen',
                    key: 'amountFen',
                    render: (val: number) => fmtYuan(val),
                  },
                ]}
              />
            </>
          ) : (
            <Typography.Text type="secondary">
              {order.status === 'COMPLETED' ? '该订单未记账' : '订单完成后自动记账'}
            </Typography.Text>
          )}
        </Card>
      )}

      {order.source === 'POINTS_REDEEM' && order.gift && (
        <Card title="礼品信息" style={{ marginBottom: 16 }}>
          <Descriptions column={2} bordered size="small">
            <Descriptions.Item label="礼品名称">{order.gift.name}</Descriptions.Item>
            <Descriptions.Item label="消耗积分">{order.pointsCost ?? 0} 积分</Descriptions.Item>
            {order.totalAmountFen > 0 && (
              <Descriptions.Item label="现金部分">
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
