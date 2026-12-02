import { Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { REFERRAL_RELATION_STATUS_META, REFERRAL_REJECT_REASON_META } from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';

interface ReferralRelationRecord {
  id: string;
  status: string;
  boundSource: string;
  rejectReason?: string | null;
  firstOrderNo?: string | null;
  rewardedAt?: string | null;
  createdAt: string;
  referrer?: {
    id: string;
    nickname?: string | null;
    phone?: string | null;
    referralCode?: string | null;
  } | null;
  referee?: { id: string; nickname?: string | null; phone?: string | null } | null;
  [key: string]: unknown;
}

const statusColor: Record<string, string> = {
  BOUND: 'blue',
  COMPLETED: 'green',
  REJECTED: 'red',
};

const columns: ColumnsType<ReferralRelationRecord> = [
  {
    title: '推荐人',
    key: 'referrer',
    width: 160,
    render: (_v, record) =>
      record.referrer?.nickname || record.referrer?.phone || record.referrer?.id.slice(-8) || '-',
  },
  {
    title: '推荐码',
    key: 'referralCode',
    width: 110,
    render: (_v, record) =>
      record.referrer?.referralCode ? <Tag>{record.referrer.referralCode}</Tag> : '-',
  },
  {
    title: '被推荐人',
    key: 'referee',
    width: 160,
    render: (_v, record) =>
      record.referee?.nickname || record.referee?.phone || record.referee?.id.slice(-8) || '-',
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 100,
    render: (v: string, record) => (
      <Tooltip
        title={
          record.rejectReason
            ? `不计奖原因：${REFERRAL_REJECT_REASON_META[record.rejectReason]?.label ?? record.rejectReason}`
            : record.status
        }
      >
        <Tag color={statusColor[v] ?? 'default'}>
          {REFERRAL_RELATION_STATUS_META[v]?.label ?? v}
        </Tag>
      </Tooltip>
    ),
  },
  {
    title: '不计奖原因',
    key: 'rejectReason',
    width: 110,
    render: (_v, record) =>
      record.rejectReason
        ? (REFERRAL_REJECT_REASON_META[record.rejectReason]?.label ?? record.rejectReason)
        : '-',
  },
  {
    title: '入口',
    dataIndex: 'boundSource',
    key: 'boundSource',
    width: 110,
    render: (v: string) => ({ SHARE_PRODUCT: '商品分享', SHARE_MALL: '商城分享' })[v] ?? v,
  },
  {
    title: '首单',
    dataIndex: 'firstOrderNo',
    key: 'firstOrderNo',
    width: 150,
    render: (v?: string | null) => (v ? <Tag>{v}</Tag> : '-'),
  },
  {
    title: '奖励时间',
    dataIndex: 'rewardedAt',
    key: 'rewardedAt',
    width: 160,
    render: (v?: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '-'),
  },
  {
    title: '归因时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 160,
    render: (v: string) => new Date(v).toLocaleString('zh-CN'),
  },
];

export function ReferralRelationListPage() {
  return (
    <StandardListPage<ReferralRelationRecord>
      resource="referral.relation"
      title="推荐关系"
      hideCreateButton
      columns={columns}
      searchFields={[{ field: 'search', placeholder: '按推荐人/被推荐人昵称或手机号搜索' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: Object.entries(REFERRAL_RELATION_STATUS_META).map(([value, meta]) => ({
            value,
            label: meta.label,
          })),
        },
      ]}
      permissions={{
        create: 'referral:read',
        update: 'referral:read',
        delete: 'referral:read',
      }}
    />
  );
}
