import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useOne, useUpdate, useInvalidate } from '@refinedev/core';
import {
  Card,
  Descriptions,
  Button,
  Spin,
  Typography,
  Tag,
  message,
  Space,
  Table,
  Modal,
  Input,
  Popconfirm,
} from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { OrderStatusTag } from '../components/OrderStatusTag';
import type { LooseValue } from '../../../types/api';
import { LEDGER_STATUS_META, PAYEE_TYPE_META } from '../../settlement/constants';
import { bpsToPercent, fmtTime, fmtYuan } from '../../settlement/utils';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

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
  STORE: '门店收银',
  STORE_COUPON: '到店体验券',
};

const refundReqStatusLabels: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待审核', color: 'processing' },
  APPROVED: { label: '已通过', color: 'success' },
  REJECTED: { label: '已拒绝', color: 'error' },
};

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { query } = useOne({ resource: 'order', id });
  const { data: responseData, isLoading, refetch } = query;
  const order = (responseData?.data as LooseValue) ?? null;
  const { mutate: retrySync } = useUpdate();
  const invalidate = useInvalidate();
  const [cancelModalMode, setCancelModalMode] = useState<'zero' | 'store-visit' | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const handleConfirmCancel = async () => {
    if (!id || !cancelModalMode) return;
    if (!cancelReason.trim()) {
      message.warning('请输入取消原因');
      return;
    }
    setActionLoading(true);
    try {
      if (cancelModalMode === 'store-visit') {
        await getTrpcClient().order.cancelStoreVisitOrder.mutate({
          id,
          data: { cancelReason: cancelReason.trim() },
        });
        message.success('已取消到店单，到店券已退回「待选门店」态');
      } else {
        await getTrpcClient().order.cancelZeroAmountOrder.mutate({
          id,
          data: { cancelReason: cancelReason.trim() },
        });
        message.success('已取消 0 元单，库存与未过期优惠券已退回');
      }
      setCancelModalMode(null);
      setCancelReason('');
      refetch();
      invalidate({ resource: 'order', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '取消失败');
    } finally {
      setActionLoading(false);
    }
  };

  const handleApproveRefundReq = async () => {
    if (!id) return;
    setActionLoading(true);
    try {
      await getTrpcClient().order.approveRefundRequest.mutate({ id });
      message.success('售后申请已审核通过');
      refetch();
      invalidate({ resource: 'order', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '审核失败');
    } finally {
      setActionLoading(false);
    }
  };

  const handleRejectRefundReq = async () => {
    if (!id) return;
    if (!rejectReason.trim()) {
      message.warning('请填写拒绝理由');
      return;
    }
    setActionLoading(true);
    try {
      await getTrpcClient().order.rejectRefundRequest.mutate({
        id,
        data: { rejectReason: rejectReason.trim() },
      });
      message.success('已拒绝售后申请并通知用户');
      setRejectModalOpen(false);
      setRejectReason('');
      refetch();
      invalidate({ resource: 'order', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '拒绝失败');
    } finally {
      setActionLoading(false);
    }
  };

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

      <Card
        title={`订单 ${order.orderNo}`}
        style={{ marginBottom: 16 }}
        extra={
          <Space>
            {order.status === 'PAID' &&
              order.totalAmountFen === 0 &&
              order.source !== 'STORE_COUPON' &&
              order.source !== 'POINTS_REDEEM' && (
                <Button
                  danger
                  size="small"
                  onClick={() => {
                    setCancelReason('');
                    setCancelModalMode('zero');
                  }}
                >
                  取消 0 元单（退券/回补库存）
                </Button>
              )}
            {order.status === 'PAID' && order.source === 'STORE_COUPON' && (
              <Button
                danger
                size="small"
                onClick={() => {
                  setCancelReason('');
                  setCancelModalMode('store-visit');
                }}
              >
                取消到店单（退回待选门店）
              </Button>
            )}
          </Space>
        }
      >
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
              <span>
                ¥{(order.totalAmountFen / 100).toFixed(2)}
                {order.discountFen ? (
                  <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                    （原价 ¥
                    {(
                      (order.originalAmountFen ?? order.totalAmountFen + order.discountFen) / 100
                    ).toFixed(2)}
                    ，优惠抵扣 ¥{(order.discountFen / 100).toFixed(2)}）
                  </Typography.Text>
                ) : null}
              </span>
            )}
          </Descriptions.Item>
          {order.discountCoupon?.template?.name && (
            <Descriptions.Item label="使用优惠券">
              {order.discountCoupon.template.name}
            </Descriptions.Item>
          )}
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

      {order.refundRequestStatus && (
        <Card
          title="用户售后申请"
          style={{ marginBottom: 16 }}
          extra={
            order.refundRequestStatus === 'PENDING' ? (
              <Space>
                <Popconfirm
                  title={
                    order.totalAmountFen === 0
                      ? '确认通过？将取消该 0 元订单、回补库存并退回未过期优惠券'
                      : `确认通过？将向用户发起微信原路全额退款 ¥${(order.totalAmountFen / 100).toFixed(2)}`
                  }
                  onConfirm={handleApproveRefundReq}
                >
                  <Button type="primary" size="small" loading={actionLoading}>
                    审核通过
                  </Button>
                </Popconfirm>
                <Button
                  danger
                  size="small"
                  onClick={() => {
                    setRejectReason('');
                    setRejectModalOpen(true);
                  }}
                >
                  拒绝申请
                </Button>
              </Space>
            ) : null
          }
        >
          <Descriptions column={2} bordered size="small">
            <Descriptions.Item label="审核状态">
              <Tag color={refundReqStatusLabels[order.refundRequestStatus]?.color}>
                {refundReqStatusLabels[order.refundRequestStatus]?.label ??
                  order.refundRequestStatus}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="申请时间">
              {order.refundRequestedAt
                ? new Date(order.refundRequestedAt).toLocaleString('zh-CN')
                : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="申请原因" span={2}>
              {order.refundRequestReason || '-'}
            </Descriptions.Item>
            {order.refundRequestNote && (
              <Descriptions.Item label="补充说明" span={2}>
                {order.refundRequestNote}
              </Descriptions.Item>
            )}
            {order.refundRejectReason && (
              <Descriptions.Item label="拒绝理由" span={2}>
                <Typography.Text type="danger">{order.refundRejectReason}</Typography.Text>
              </Descriptions.Item>
            )}
          </Descriptions>
        </Card>
      )}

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

      <Modal
        open={Boolean(cancelModalMode)}
        title={
          cancelModalMode === 'store-visit'
            ? '取消未核销到店单（退回待选门店）'
            : '取消 0 元订单（回补库存并退回优惠券）'
        }
        onCancel={() => setCancelModalMode(null)}
        onOk={handleConfirmCancel}
        confirmLoading={actionLoading}
        okText="确认取消"
        destroyOnClose
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          {cancelModalMode === 'store-visit'
            ? '取消后订单将变为已取消，关联到店体验券将退回「待选门店」态（保留原有效期，用户可重新选店）。'
            : '取消后订单将变为已取消，已预扣商品库存将自动回补，仍在有效期内的抵扣券/兑换卡将退回可用态。'}
        </Typography.Paragraph>
        <Input.TextArea
          rows={3}
          maxLength={200}
          showCount
          placeholder="请输入取消原因（必填）"
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
        />
      </Modal>

      <Modal
        open={rejectModalOpen}
        title="拒绝售后申请"
        onCancel={() => setRejectModalOpen(false)}
        onOk={handleRejectRefundReq}
        confirmLoading={actionLoading}
        okText="确认拒绝并通知用户"
        destroyOnClose
      >
        <Input.TextArea
          rows={3}
          maxLength={200}
          showCount
          placeholder="请输入拒绝理由（必填，将通知用户）"
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
        />
      </Modal>
    </div>
  );
}
