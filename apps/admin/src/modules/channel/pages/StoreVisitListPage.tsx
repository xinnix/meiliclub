import { Tag, Tabs, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';

/**
 * 到店单与应结凭证（A-P3 / C2 数据 + C4 页面）：
 * - 到店单：source=STORE_COUPON 的 0 元单（领券即建单 PAID，员工核销后 COMPLETED）；
 * - 应结凭证：store_settlement_records 只读流水（M5 对账前只记 PENDING，不入账）。
 */

const yuan = (fen?: number | null) => (fen == null ? '-' : `¥${(fen / 100).toFixed(2)}`);
const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '-');

const ORDER_STATUS: Record<string, { label: string; color: string }> = {
  PAID: { label: '待到店核销', color: 'processing' },
  COMPLETED: { label: '已核销', color: 'success' },
  CANCELLED: { label: '已关闭', color: 'default' },
  REFUNDED: { label: '已退款', color: 'default' },
};

const SETTLEMENT_STATUS: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待结算', color: 'processing' },
};

interface StoreVisitRecord {
  id: string;
  orderNo: string;
  status: string;
  originalAmountFen: number | null;
  discountFen: number | null;
  confirmedAt: string | null;
  createdAt: string;
  user: {
    id: string;
    username: string | null;
    nickname: string | null;
    phone: string | null;
  } | null;
  store: { id: string; name: string } | null;
  product: { id: string; name: string } | null;
  discountCoupon: {
    id: string;
    status: string;
    template: {
      id: string;
      name: string;
      storeSettlementFen: number;
      displayPriceFen: number;
    } | null;
  } | null;
  settlementRecord: {
    id: string;
    amountFen: number;
    status: string;
    createdAt: string;
    storeStaff: { id: string; name: string } | null;
  } | null;
  [key: string]: unknown;
}

const storeVisitColumns: ColumnType<StoreVisitRecord>[] = [
  { title: '订单号', dataIndex: 'orderNo', key: 'orderNo', width: 190 },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 110,
    render: (v: string) => {
      const meta = ORDER_STATUS[v];
      return meta ? <Tag color={meta.color}>{meta.label}</Tag> : <Tag>{v}</Tag>;
    },
  },
  {
    title: '顾客',
    key: 'user',
    width: 130,
    render: (_v, record) => record.user?.nickname || record.user?.username || '-',
  },
  {
    title: '门店',
    key: 'store',
    width: 160,
    ellipsis: true,
    render: (_v, record) => record.store?.name ?? '-',
  },
  {
    title: '券模板',
    key: 'template',
    width: 180,
    ellipsis: true,
    render: (_v, record) => record.discountCoupon?.template?.name ?? '-',
  },
  {
    title: '券面价',
    key: 'displayPrice',
    width: 100,
    render: (_v, record) =>
      yuan(record.discountCoupon?.template?.displayPriceFen ?? record.originalAmountFen),
  },
  {
    title: '应结',
    key: 'settlementAmount',
    width: 100,
    render: (_v, record) => yuan(record.settlementRecord?.amountFen),
  },
  {
    title: '核销人',
    key: 'fulfilledBy',
    width: 110,
    render: (_v, record) => record.settlementRecord?.storeStaff?.name ?? '-',
  },
  {
    title: '核销时间',
    dataIndex: 'confirmedAt',
    key: 'confirmedAt',
    width: 160,
    render: fmtTime,
  },
  { title: '建单时间', dataIndex: 'createdAt', key: 'createdAt', width: 160, render: fmtTime },
];

interface SettlementRecord {
  id: string;
  amountFen: number;
  source: string;
  status: string;
  createdAt: string;
  store: { id: string; name: string } | null;
  order: { id: string; orderNo: string; status: string } | null;
  coupon: { id: string; token: string; template: { id: string; name: string } | null } | null;
  storeStaff: { id: string; name: string } | null;
  [key: string]: unknown;
}

const settlementColumns: ColumnType<SettlementRecord>[] = [
  {
    title: '门店',
    key: 'store',
    width: 170,
    ellipsis: true,
    render: (_v, record) => record.store?.name ?? '-',
  },
  {
    title: '订单号',
    key: 'orderNo',
    width: 190,
    render: (_v, record) => record.order?.orderNo ?? '-',
  },
  {
    title: '券模板',
    key: 'template',
    width: 180,
    ellipsis: true,
    render: (_v, record) => record.coupon?.template?.name ?? '-',
  },
  {
    title: '应结金额',
    dataIndex: 'amountFen',
    key: 'amountFen',
    width: 110,
    render: (v: number) => yuan(v),
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 100,
    render: (v: string) => {
      const meta = SETTLEMENT_STATUS[v];
      return meta ? <Tag color={meta.color}>{meta.label}</Tag> : <Tag>{v}</Tag>;
    },
  },
  {
    title: '核销美容师',
    key: 'storeStaff',
    width: 120,
    render: (_v, record) => record.storeStaff?.name ?? '-',
  },
  {
    title: '来源',
    dataIndex: 'source',
    key: 'source',
    width: 130,
    render: (v: string) => (v === 'STORE_COUPON_FULFILL' ? '到店券核销' : v),
  },
  { title: '入账时间', dataIndex: 'createdAt', key: 'createdAt', width: 160, render: fmtTime },
];

export function StoreVisitListPage() {
  return (
    <Tabs
      items={[
        {
          key: 'orders',
          label: '到店单',
          children: (
            <>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
                领到店券即建 0
                元到店单（建单即已付）；员工扫码核销后转「已核销」并写入门店应结凭证。
                超时未核销由定时任务关单退券。
              </Typography.Paragraph>
              <StandardListPage<StoreVisitRecord>
                resource="channel.storeVisit"
                title="到店单"
                columns={storeVisitColumns}
                hideCreateButton
                searchFields={[{ field: 'search', placeholder: '搜索订单号', width: 260 }]}
                filterFields={[
                  {
                    field: 'status',
                    type: 'select',
                    placeholder: '状态',
                    options: [
                      { value: 'PAID', label: '待到店核销' },
                      { value: 'COMPLETED', label: '已核销' },
                      { value: 'CANCELLED', label: '已关闭' },
                    ],
                  },
                ]}
              />
            </>
          ),
        },
        {
          key: 'settlements',
          label: '应结凭证',
          children: (
            <>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
                到店券核销后按模板「门店应结」金额入账的凭证流水（一单一凭证，orderId
                唯一幂等）。当前仅记账、状态固定为待结算，M5 对账引擎接管后消费。
              </Typography.Paragraph>
              <StandardListPage<SettlementRecord>
                resource="channel.settlement"
                title="门店应结凭证"
                columns={settlementColumns}
                hideCreateButton
                searchFields={[{ field: 'search', placeholder: '搜索订单号', width: 260 }]}
                filterFields={[
                  {
                    field: 'status',
                    type: 'select',
                    placeholder: '状态',
                    options: [{ value: 'PENDING', label: '待结算' }],
                  },
                  {
                    field: 'storeId',
                    type: 'select',
                    placeholder: '门店',
                    width: 180,
                    resource: 'store',
                    resourceFilter: { field: 'status', value: 'ACTIVE' },
                  },
                ]}
              />
            </>
          ),
        },
      ]}
    />
  );
}
