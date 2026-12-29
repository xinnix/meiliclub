import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { CouponTemplateStatusTag } from '../components/CouponStatusTag';
import type { LooseValue } from '../../../types/api';

export interface CouponTemplateRecord {
  id: string;
  name: string;
  kind: 'REDEEM' | 'STORE_VISIT' | 'MALL_DISCOUNT';
  product: { id: string; name: string; priceFen: number; coverImage?: string | null } | null;
  serviceItem: { id: string; name: string } | null;
  applyScopeType?: 'ALL' | 'CATEGORY' | 'PRODUCT';
  applyScopeIds?: string[] | null;
  minOrderFen?: number;
  discountFen?: number;
  validityType?: 'RELATIVE_DAYS' | 'FIXED_RANGE';
  validStartAt?: string | null;
  validEndAt?: string | null;
  totalCount: number | null;
  validDays: number;
  displayPriceFen: number;
  storeSettlementFen: number;
  perUserLimit: number;
  storeScopeType: 'ALL' | 'LIST';
  storeScopeIds: string[] | null;
  status: string;
  sort: number;
  coupons?: unknown[];
  _count?: { coupons: number };
  [key: string]: unknown;
}

const yuan = (fen?: number | null) => `¥${((fen ?? 0) / 100).toFixed(2)}`;

export const couponTemplateColumns: ColumnType<CouponTemplateRecord>[] = [
  { title: '券名', dataIndex: 'name', key: 'name', width: 180 },
  {
    title: '券型',
    dataIndex: 'kind',
    key: 'kind',
    width: 110,
    render: (kind: CouponTemplateRecord['kind']) =>
      kind === 'MALL_DISCOUNT' ? (
        <Tag color="magenta">商城抵扣券</Tag>
      ) : kind === 'STORE_VISIT' ? (
        <Tag color="purple">到店券</Tag>
      ) : (
        <Tag color="blue">兑换卡</Tag>
      ),
  },
  {
    title: '面额 / 适用范围',
    key: 'discountAndScope',
    width: 210,
    render: (_v, record) => {
      if (record.kind === 'MALL_DISCOUNT') {
        const discount = yuan(record.discountFen);
        const cond = (record.minOrderFen ?? 0) > 0 ? `满 ${yuan(record.minOrderFen)} 减 ` : '立减 ';
        const count = Array.isArray(record.applyScopeIds) ? record.applyScopeIds.length : 0;
        const scope =
          record.applyScopeType === 'ALL'
            ? '全场'
            : record.applyScopeType === 'CATEGORY'
              ? `指定 ${count} 分类`
              : `指定 ${count} 商品`;
        return `${cond}${discount}（${scope}）`;
      }
      const p = (record as LooseValue).product;
      return p?.name ? `${p.name} · ¥${((p.priceFen ?? 0) / 100).toFixed(0)}` : '-';
    },
  },
  {
    title: '关联服务项目',
    key: 'serviceItem',
    width: 160,
    render: (_v, record) => {
      const item = (record as LooseValue).serviceItem;
      return item?.name ?? '-';
    },
  },
  {
    title: '展示价',
    dataIndex: 'displayPriceFen',
    key: 'displayPriceFen',
    width: 95,
    render: (v: number, record) => (record.kind === 'STORE_VISIT' ? yuan(v) : '-'),
  },
  {
    title: '门店应结',
    dataIndex: 'storeSettlementFen',
    key: 'storeSettlementFen',
    width: 95,
    render: (v: number, record) => (record.kind === 'STORE_VISIT' ? yuan(v) : '-'),
  },
  {
    title: '每人限领',
    dataIndex: 'perUserLimit',
    key: 'perUserLimit',
    width: 85,
    render: (v: number, record) =>
      record.kind === 'STORE_VISIT' || record.kind === 'MALL_DISCOUNT'
        ? v > 0
          ? `${v} 张`
          : '不限'
        : '-',
  },
  {
    title: '门店范围',
    key: 'storeScope',
    width: 110,
    render: (_v, record) => {
      if (record.kind !== 'STORE_VISIT') return '-';
      if (record.storeScopeType === 'ALL') return '全部门店';
      const count = Array.isArray(record.storeScopeIds) ? record.storeScopeIds.length : 0;
      return `指定 ${count} 家`;
    },
  },
  {
    title: '已发/上限',
    key: 'issued',
    width: 95,
    render: (_v, record) => {
      const issued =
        record._count?.coupons ??
        (Array.isArray((record as LooseValue).coupons) ? (record as LooseValue).coupons.length : 0);
      return record.totalCount == null ? `${issued}/∞` : `${issued}/${record.totalCount}`;
    },
  },
  {
    title: '有效期',
    dataIndex: 'validDays',
    key: 'validDays',
    width: 140,
    render: (v: number, record) =>
      record.validityType === 'FIXED_RANGE' && record.validEndAt
        ? `${String(record.validStartAt ?? '').slice(0, 10)} ~ ${String(record.validEndAt).slice(0, 10)}`
        : `领后 ${v} 天`,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 80,
    render: (val: string) => <CouponTemplateStatusTag status={val} />,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 60 },
];
