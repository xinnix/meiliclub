import { useMemo, useState } from 'react';
import { App, Button, Drawer, Modal, Select, Space, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';

/**
 * 商户进件台账（微信支付服务商模式）：门店/经销商 → 特约商户。
 * 两端流转：staffapp 端提交/跟进，本页只做台账与运维（查单同步、分账接收方）。
 * 表单敏感字段服务端加密落库，任何视图只有掩码。
 */

const STATE_TAGS: Record<string, { color: string; label: string }> = {
  DRAFT: { color: 'default', label: '草稿' },
  CHECKING: { color: 'processing', label: '资料校验中' },
  ACCOUNT_NEED_VERIFY: { color: 'warning', label: '待账户验证' },
  AUDITING: { color: 'processing', label: '审核中' },
  REJECTED: { color: 'error', label: '已驳回' },
  NEED_SIGN: { color: 'warning', label: '待签约' },
  FINISH: { color: 'success', label: '进件完成' },
  FROZEN: { color: 'error', label: '已冻结' },
  CANCELED: { color: 'default', label: '已作废' },
};

const StateTag = ({ state }: { state?: string | null }) => {
  if (!state) return <Tag color="default">未进件</Tag>;
  const t = STATE_TAGS[state];
  return <Tag color={t?.color ?? 'default'}>{t?.label ?? state}</Tag>;
};

interface MerchantRow {
  id: string;
  ownerType: 'STORE' | 'DEALER';
  merchantShortname: string | null;
  servicePhone: string | null;
  subMchid: string | null;
  applyState: string | null;
  signState: string | null;
  profitSharingStatus: string;
  store?: { id: string; name: string; code?: string } | null;
  dealer?: { id: string; name: string; level?: string } | null;
  applyments?: MerchantApplymentRow[];
  updatedAt: string;
  [key: string]: unknown;
}

interface MerchantApplymentRow {
  id: string;
  businessCode: string;
  applymentId: number | null;
  state: string;
  stateDesc: string | null;
  signUrl: string | null;
  subMchid: string | null;
  auditDetail: { param_name: string; reject_reason: string }[] | null;
  accountValidation: Record<string, unknown> | null;
  form: Record<string, LooseValue> | null;
  submittedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

const columns: ColumnType<MerchantRow>[] = [
  {
    title: '主体',
    dataIndex: 'ownerType',
    key: 'ownerType',
    width: 200,
    render: (v: MerchantRow['ownerType'], row) => (
      <Space size={6}>
        <Tag color={v === 'STORE' ? 'blue' : 'purple'}>{v === 'STORE' ? '门店' : '经销商'}</Tag>
        <span>{row.store?.name || row.dealer?.name || '—'}</span>
      </Space>
    ),
  },
  {
    title: '商户简称',
    dataIndex: 'merchantShortname',
    key: 'merchantShortname',
    width: 140,
    render: (v: string | null) => v || '—',
  },
  {
    title: '申请状态',
    dataIndex: 'applyState',
    key: 'applyState',
    width: 120,
    render: (v: string | null) => <StateTag state={v} />,
  },
  {
    title: '特约商户号',
    dataIndex: 'subMchid',
    key: 'subMchid',
    width: 150,
    render: (v: string | null) =>
      v ? <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</span> : '—',
  },
  {
    title: '分账接收方',
    dataIndex: 'profitSharingStatus',
    key: 'profitSharingStatus',
    width: 110,
    render: (v: string) =>
      v === 'RECEIVER_ADDED' ? (
        <Tag color="success">已配置</Tag>
      ) : (
        <Tag color="default">未配置</Tag>
      ),
  },
  { title: '更新时间', dataIndex: 'updatedAt', key: 'updatedAt', width: 160, render: fmtTime },
];

function errMsg(e: unknown, fallback: string): string {
  return (e as { message?: string })?.message || fallback;
}

function fmtTime(v: string | null | undefined) {
  if (!v) return '—';
  return new Date(v).toLocaleString('zh-CN', { hour12: false });
}

const ApplymentBlock = ({ a }: { a: MerchantApplymentRow }) => {
  const av = a.accountValidation as Record<string, LooseValue> | null;
  const form = a.form;
  return (
    <div style={{ border: '1px solid #f0f0f0', borderRadius: 8, padding: 12, marginBottom: 12 }}>
      <Space style={{ marginBottom: 8 }}>
        <StateTag state={a.state} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {a.businessCode}
          {a.applymentId ? ` · 微信单号 ${a.applymentId}` : ''}
        </Typography.Text>
      </Space>
      <div style={{ fontSize: 13, lineHeight: 1.9 }}>
        <div>
          超管：{form?.contact?.contactName || '—'}（{form?.contact?.mobilePhone || '—'}）
        </div>
        <div>
          主体：{form?.subjectType === 'SUBJECT_TYPE_ENTERPRISE' ? '企业' : '个体工商户'} ·{' '}
          {form?.subject?.merchantName || '—'}
        </div>
        <div>
          结算账户：{form?.bank?.accountBank || '—'} {form?.bank?.accountNumber || ''}
        </div>
        {a.subMchid && <div>特约商户号：{a.subMchid}</div>}
        {a.signUrl && (
          <div style={{ wordBreak: 'break-all' }}>
            签约链接（超管本人微信扫码）：
            <Typography.Text copyable style={{ fontSize: 12 }}>
              {a.signUrl}
            </Typography.Text>
          </div>
        )}
        {av && (
          <div
            style={{ background: '#fffbe6', borderRadius: 6, padding: '6px 10px', marginTop: 4 }}
          >
            汇款验证：向 {av.destination_account_bank || '—'} {av.destination_account_number || '—'}{' '}
            汇 <b>{av.pay_amount ? `${(av.pay_amount / 100).toFixed(2)} 元` : '—'}</b>
            {av.deadline ? `，截止 ${av.deadline}` : ''}；备注 {av.remark || '—'}
          </div>
        )}
        {a.auditDetail && a.auditDetail.length > 0 && (
          <div
            style={{ background: '#fff1f0', borderRadius: 6, padding: '6px 10px', marginTop: 4 }}
          >
            {a.auditDetail.map((d, i) => (
              <div key={i}>
                <Typography.Text type="danger">驳回</Typography.Text> {d.param_name}：
                {d.reject_reason}
              </div>
            ))}
          </div>
        )}
        <div style={{ color: '#999', fontSize: 12 }}>
          提交：{fmtTime(a.submittedAt)} · 完成：{fmtTime(a.finishedAt)}
        </div>
      </div>
    </div>
  );
};

export function MerchantListPage() {
  const { message } = App.useApp();
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MerchantRow | null>(null);
  const [relationOpen, setRelationOpen] = useState<MerchantRow | null>(null);
  const [relationType, setRelationType] = useState('SERVICE_PROVIDER');
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);

  const openDetail = (row: MerchantRow) => {
    setDetailId(row.id);
    setDetail(row);
    // 详情抽屉拉全量（含历史申请单，列表里只有最近一张）
    (trpc.merchant as LooseValue).getOne
      .query({ id: row.id })
      .then((res: MerchantRow) => setDetail(res))
      .catch(() => message.error('加载商户详情失败'));
  };

  const doSync = async (row: MerchantRow) => {
    try {
      await (trpc.merchant as LooseValue).sync.mutate({ id: row.id });
      message.success('已同步微信状态');
      queryClient.invalidateQueries();
      if (detailId === row.id) openDetail(row);
    } catch (e) {
      message.error(errMsg(e, '同步失败'));
    }
  };

  const doAddReceiver = async () => {
    const row = relationOpen;
    if (!row) return;
    try {
      await (trpc.merchant as LooseValue).addReceiver.mutate({
        id: row.id,
        relationType,
      });
      message.success('分账接收方已添加');
      setRelationOpen(null);
      queryClient.invalidateQueries();
    } catch (e) {
      message.error(errMsg(e, '添加失败（NO_AUTH 通常是子商户未授权分账）'));
    }
  };

  return (
    <>
      <StandardListPage<MerchantRow>
        resource="merchant"
        title="商户进件"
        columns={columns}
        hideCreateButton
        searchFields={[{ field: 'name', placeholder: '搜索门店/经销商/商户简称' }]}
        filterFields={[
          {
            field: 'applyState',
            type: 'select',
            placeholder: '申请状态',
            width: 130,
            options: Object.entries(STATE_TAGS).map(([value, t]) => ({ value, label: t.label })),
          },
        ]}
        renderRowActions={(record) => (
          <Space size={0}>
            <Button type="link" size="small" onClick={() => openDetail(record)}>
              详情
            </Button>
            <PermissionGuard permission="merchant:manage">
              {record.applyState && record.applyState !== 'DRAFT' && (
                <Button type="link" size="small" onClick={() => doSync(record)}>
                  同步
                </Button>
              )}
              {record.subMchid && record.profitSharingStatus !== 'RECEIVER_ADDED' && (
                <Button type="link" size="small" onClick={() => setRelationOpen(record)}>
                  分账接收方
                </Button>
              )}
            </PermissionGuard>
          </Space>
        )}
      />
      <Drawer
        title={
          detail
            ? `商户详情 · ${detail.store?.name || detail.dealer?.name || detail.id}`
            : '商户详情'
        }
        width={640}
        open={!!detailId}
        onClose={() => {
          setDetailId(null);
          setDetail(null);
        }}
        destroyOnClose
      >
        {detail && (
          <>
            <div style={{ marginBottom: 12 }}>
              <Space>
                <StateTag state={detail.applyState} />
                {detail.subMchid && (
                  <Typography.Text code>特约商户号 {detail.subMchid}</Typography.Text>
                )}
                <Typography.Text type="secondary">
                  分账接收方：
                  {detail.profitSharingStatus === 'RECEIVER_ADDED' ? '已配置' : '未配置'}
                </Typography.Text>
              </Space>
            </div>
            {(detail.applyments || []).length === 0 && (
              <Typography.Text type="secondary">还没有申请单（staffapp 端发起）</Typography.Text>
            )}
            {(detail.applyments || []).map((a) => (
              <ApplymentBlock key={a.id} a={a} />
            ))}
          </>
        )}
      </Drawer>
      <Modal
        title={`添加分账接收方 · ${relationOpen?.store?.name || relationOpen?.dealer?.name || ''}`}
        open={!!relationOpen}
        onOk={doAddReceiver}
        onCancel={() => setRelationOpen(null)}
        okText="确认添加"
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text>
            把品牌（服务商）商户号加为该特约商户的分账接收方。前置：服务商平台已开通分账产品、
            子商户已授权分账（未授权会报 NO_AUTH）。
          </Typography.Text>
          <Select
            style={{ width: '100%' }}
            value={relationType}
            onChange={setRelationType}
            options={[
              { value: 'SERVICE_PROVIDER', label: '服务商（SERVICE_PROVIDER）' },
              { value: 'HEADQUARTER', label: '总部（HEADQUARTER）' },
              { value: 'BRAND', label: '品牌方（BRAND）' },
              { value: 'DISTRIBUTOR', label: '分销商（DISTRIBUTOR）' },
              { value: 'PARTNER', label: '合作伙伴（PARTNER）' },
            ]}
          />
        </Space>
      </Modal>
    </>
  );
}
