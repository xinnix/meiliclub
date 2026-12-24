import { useState } from 'react';
import { Button, Drawer, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { SourceOriginBadge } from '../../../shared/components';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { DictDescriptions, fmtDateTime } from '../components/dictView';

/**
 * 一物一码核销流水（A-P1 扫码领取的本地账，只读）。
 * 状态机：PENDING（核销未确认，补发任务接管）→ POSTED（已入账）/
 * FAILED（终态拒绝）/ REVOKED（退货撤销已处理）。运营关注 PENDING 堆积与
 * FAILED 原因；对账差异线索看「事件收件箱」页。
 */

interface ClaimRecord {
  id: string;
  claimRequestId: string;
  claimId: string | null;
  code: string;
  userId: string;
  phone: string;
  status: 'PENDING' | 'POSTED' | 'FAILED' | 'REVOKED';
  points: number | null;
  brandId: number | null;
  expertBonus: unknown;
  attemptCount: number;
  lastError: string | null;
  postedAt: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

const STATUS_TAGS: Record<ClaimRecord['status'], { color: string; label: string }> = {
  PENDING: { color: 'processing', label: '待确认' },
  POSTED: { color: 'success', label: '已入账' },
  FAILED: { color: 'error', label: '失败' },
  REVOKED: { color: 'default', label: '已撤销' },
};

const columns: ColumnType<ClaimRecord>[] = [
  { title: '手机号', dataIndex: 'phone', key: 'phone', width: 130 },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (v: ClaimRecord['status']) => (
      <Tag color={STATUS_TAGS[v]?.color}>{STATUS_TAGS[v]?.label ?? v}</Tag>
    ),
  },
  { title: '积分', dataIndex: 'points', key: 'points', width: 90, render: (v) => v ?? '—' },
  {
    title: '码段',
    dataIndex: 'code',
    key: 'code',
    width: 200,
    ellipsis: true,
    render: (v) => <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</span>,
  },
  {
    title: '核销 ID',
    dataIndex: 'claimId',
    key: 'claimId',
    width: 140,
    ellipsis: true,
    render: (v) => v ?? '—',
  },
  {
    title: '补发次数',
    dataIndex: 'attemptCount',
    key: 'attemptCount',
    width: 90,
    render: (v: number) => (v > 0 ? <Tag color={v > 10 ? 'warning' : 'default'}>{v}</Tag> : '0'),
  },
  {
    title: '最近错误',
    dataIndex: 'lastError',
    key: 'lastError',
    ellipsis: true,
    render: (v) => v ?? '—',
  },
  { title: '领取时间', dataIndex: 'createdAt', key: 'createdAt', width: 160, render: fmtDateTime },
  { title: '入账时间', dataIndex: 'postedAt', key: 'postedAt', width: 160, render: fmtDateTime },
];

/** 一物一码核销流水（只读；对账与补发运维入口） */
export const ItemcodeClaimListPage = () => {
  const [detail, setDetail] = useState<ClaimRecord | null>(null);
  return (
    <>
      <StandardListPage<ClaimRecord>
        resource="itemcode"
        title="核销流水"
        headerBadge={<SourceOriginBadge source="itemcode" />}
        columns={columns}
        hideCreateButton
        meta={{ method: 'claims' }}
        searchFields={[
          { field: 'phone', placeholder: '按手机号搜索' },
          { field: 'code', placeholder: '按码段搜索' },
        ]}
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '状态',
            width: 110,
            options: [
              { value: 'PENDING', label: '待确认' },
              { value: 'POSTED', label: '已入账' },
              { value: 'FAILED', label: '失败' },
              { value: 'REVOKED', label: '已撤销' },
            ],
          },
        ]}
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetail(record)}>
            详情
          </Button>
        )}
      />
      <Drawer
        title="核销流水详情"
        width={560}
        open={!!detail}
        onClose={() => setDetail(null)}
        destroyOnClose
      >
        {detail && (
          <DictDescriptions
            items={[
              {
                label: '状态',
                value: (
                  <Tag color={STATUS_TAGS[detail.status]?.color}>
                    {STATUS_TAGS[detail.status]?.label}
                  </Tag>
                ),
              },
              { label: '幂等键 claimRequestId', value: detail.claimRequestId },
              { label: '核销 ID（中台）', value: detail.claimId },
              { label: '码段（密文）', value: detail.code },
              { label: '用户 ID', value: detail.userId },
              { label: '手机号', value: detail.phone },
              { label: '积分', value: detail.points ?? '—' },
              { label: '品牌 ID', value: detail.brandId ?? '—' },
              {
                label: '美容师积分凭证',
                value: detail.expertBonus ? (
                  <pre style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap' }}>
                    {JSON.stringify(detail.expertBonus, null, 2)}
                  </pre>
                ) : (
                  '—'
                ),
              },
              { label: '补发次数', value: detail.attemptCount },
              { label: '最近错误', value: detail.lastError ?? '—' },
              { label: '撤销原因', value: detail.revokeReason ?? '—' },
              { label: '领取时间', value: fmtDateTime(detail.createdAt) },
              { label: '入账时间', value: fmtDateTime(detail.postedAt) },
              { label: '撤销时间', value: fmtDateTime(detail.revokedAt) },
            ]}
          />
        )}
      </Drawer>
    </>
  );
};
