import { useMemo, useState } from 'react';
import {
  App,
  Button,
  Checkbox,
  Drawer,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import { useProfitSharingEngineStatus } from '../../settlement/useProfitSharingEngineStatus';
import type { LooseValue } from '../../../types/api';

/**
 * 商户进件台账（微信支付服务商模式）：门店/经销商 → 特约商户。
 * 两端流转：staffapp 端提交/跟进，本页只做台账与运维（查单同步、手工绑定、分账接收方）。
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

const BIND_SOURCE_TAGS: Record<string, { color: string; label: string }> = {
  APPLY4SUB: { color: 'blue', label: '进件' },
  MANUAL_BIND: { color: 'gold', label: '手工绑定' },
};

/** 连锁品牌分账接收方关系（品牌分账 6 枚举） */
const BRAND_RELATION_TYPE_OPTIONS = [
  { value: 'SUPPLIER', label: '供应商' },
  { value: 'DISTRIBUTOR', label: '分销商' },
  { value: 'SERVICE_PROVIDER', label: '服务商' },
  { value: 'PLATFORM', label: '平台' },
  { value: 'STAFF', label: '员工' },
  { value: 'OTHERS', label: '其他' },
];

/** 普通服务商分账接收方关系（11 枚举，CUSTOM 需同时填写自定义关系） */
const STANDARD_RELATION_TYPE_OPTIONS = [
  { value: 'SERVICE_PROVIDER', label: '服务商' },
  { value: 'STORE', label: '门店' },
  { value: 'STAFF', label: '员工' },
  { value: 'STORE_OWNER', label: '门店店主' },
  { value: 'PARTNER', label: '合作伙伴' },
  { value: 'HEADQUARTER', label: '总部' },
  { value: 'BRAND', label: '品牌' },
  { value: 'DISTRIBUTOR', label: '分销商' },
  { value: 'USER', label: '用户' },
  { value: 'SUPPLIER', label: '供应商' },
  { value: 'CUSTOM', label: '自定义' },
];

const StateTag = ({ state }: { state?: string | null }) => {
  if (!state) return <Tag color="default">未进件</Tag>;
  const t = STATE_TAGS[state];
  return <Tag color={t?.color ?? 'default'}>{t?.label ?? state}</Tag>;
};

const BindSourceTag = ({ source }: { source?: string | null }) => {
  const t = BIND_SOURCE_TAGS[source || 'APPLY4SUB'] ?? BIND_SOURCE_TAGS.APPLY4SUB;
  return <Tag color={t.color}>{t.label}</Tag>;
};

/** 门店是否免加分账接收方（直营共用品牌户；仅连锁品牌分账下已入品牌门店免加） */
const isReceiverExempt = (row: MerchantRow, brandSharingEnabled: boolean): boolean =>
  row.isDirectOperated ||
  (brandSharingEnabled && row.ownerType === 'STORE' && row.brandStoreJoined);

interface MerchantRow {
  id: string;
  ownerType: 'STORE' | 'DEALER';
  merchantShortname: string | null;
  merchantFullName: string | null;
  servicePhone: string | null;
  subMchid: string | null;
  applyState: string | null;
  signState: string | null;
  profitSharingStatus: string;
  brandStoreJoined: boolean;
  isDirectOperated: boolean;
  bindSource: string;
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

interface BindCandidates {
  stores: { id: string; name: string; code?: string | null }[];
  dealers: { id: string; name: string; level?: string | null }[];
}

interface BindFormState {
  ownerType: 'STORE' | 'DEALER';
  targetId: string;
  isDirectOperated: boolean;
  subMchid: string;
  merchantFullName: string;
  merchantShortname: string;
  brandStoreJoined: boolean;
}

const EMPTY_BIND_FORM: BindFormState = {
  ownerType: 'STORE',
  targetId: '',
  isDirectOperated: false,
  subMchid: '',
  merchantFullName: '',
  merchantShortname: '',
  brandStoreJoined: false,
};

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
  const [relationType, setRelationType] = useState('OTHERS');
  const [customRelation, setCustomRelation] = useState('');
  const [joinedPendingId, setJoinedPendingId] = useState<string | null>(null);
  const [bindOpen, setBindOpen] = useState(false);
  const [bindSubmitting, setBindSubmitting] = useState(false);
  const [bindForm, setBindForm] = useState<BindFormState>(EMPTY_BIND_FORM);
  const [candidates, setCandidates] = useState<BindCandidates>({ stores: [], dealers: [] });
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  // 普通服务商分账模式隐藏连锁品牌工具箱相关 UI；加载中/无权限时按品牌分账兼容处理
  const engineStatusQuery = useProfitSharingEngineStatus();
  const brandSharingEnabled = engineStatusQuery.data?.brandSharingEnabled !== false;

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

  const doToggleJoined = async (row: MerchantRow, joined: boolean) => {
    setJoinedPendingId(row.id);
    try {
      await (trpc.merchant as LooseValue).setBrandStoreJoined.mutate({ id: row.id, joined });
      message.success(joined ? '已标记入品牌（免加接收方）' : '已取消入品牌标记');
      queryClient.invalidateQueries();
      if (detailId === row.id) openDetail(row);
    } catch (e) {
      message.error(errMsg(e, '更新入品牌标记失败'));
    } finally {
      setJoinedPendingId(null);
    }
  };

  const openReceiver = (row: MerchantRow) => {
    setRelationType(
      brandSharingEnabled
        ? row.ownerType === 'DEALER'
          ? 'DISTRIBUTOR'
          : 'OTHERS'
        : row.ownerType === 'DEALER'
          ? 'DISTRIBUTOR'
          : 'STORE',
    );
    setCustomRelation('');
    setRelationOpen(row);
  };

  const doAddReceiver = async () => {
    const row = relationOpen;
    if (!row) return;
    const trimmedCustom = customRelation.trim();
    if (relationType === 'CUSTOM' && !trimmedCustom) {
      message.warning('请填写自定义关系（customRelation）');
      return;
    }
    try {
      await (trpc.merchant as LooseValue).addReceiver.mutate({
        id: row.id,
        relationType,
        ...(relationType === 'CUSTOM' ? { customRelation: trimmedCustom } : {}),
      });
      message.success('分账接收方已添加');
      setRelationOpen(null);
      queryClient.invalidateQueries();
    } catch (e) {
      message.error(
        errMsg(
          e,
          brandSharingEnabled
            ? '添加失败（若提示无权限，通常是品牌主商户号尚未开通连锁品牌分账权限）'
            : '添加失败（请确认服务商已开通普通服务商分账、收款子商户已开通分账）',
        ),
      );
    }
  };

  const openBindModal = async () => {
    setBindForm(EMPTY_BIND_FORM);
    setBindOpen(true);
    try {
      const res: BindCandidates = await (trpc.merchant as LooseValue).bindCandidates.query();
      setCandidates(res);
    } catch {
      message.error('加载门店/经销商候选失败');
    }
  };

  const doBindExisting = async () => {
    if (!bindForm.targetId) {
      message.warning(bindForm.ownerType === 'STORE' ? '请选择门店' : '请选择经销商');
      return;
    }
    const payload: Record<string, unknown> = {
      ownerType: bindForm.ownerType,
      isDirectOperated: bindForm.ownerType === 'STORE' ? bindForm.isDirectOperated : false,
      merchantFullName: bindForm.merchantFullName.trim() || undefined,
      merchantShortname: bindForm.merchantShortname.trim() || undefined,
    };
    if (bindForm.ownerType === 'STORE') {
      payload.storeId = bindForm.targetId;
      payload.brandStoreJoined = brandSharingEnabled
        ? !bindForm.isDirectOperated && bindForm.brandStoreJoined
        : false;
    } else {
      payload.dealerId = bindForm.targetId;
    }
    if (!bindForm.isDirectOperated) {
      payload.subMchid = bindForm.subMchid.trim();
    }
    setBindSubmitting(true);
    try {
      await (trpc.merchant as LooseValue).bindExisting.mutate(payload);
      message.success('商户绑定已保存');
      setBindOpen(false);
      queryClient.invalidateQueries();
    } catch (e) {
      message.error(errMsg(e, '绑定失败'));
    } finally {
      setBindSubmitting(false);
    }
  };

  const columns = useMemo<ColumnType<MerchantRow>[]>(
    () => {
      const allColumns: ColumnType<MerchantRow>[] = [
        {
          title: '主体',
          dataIndex: 'ownerType',
          key: 'ownerType',
          width: 220,
          render: (v: MerchantRow['ownerType'], row) => (
            <Space size={6}>
              <Tag color={v === 'STORE' ? 'blue' : 'purple'}>
                {v === 'STORE' ? '门店' : '经销商'}
              </Tag>
              {row.isDirectOperated && <Tag color="cyan">直营店</Tag>}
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
          title: '商户全称',
          dataIndex: 'merchantFullName',
          key: 'merchantFullName',
          width: 180,
          render: (v: string | null) => v || '—',
        },
        {
          title: '绑定来源',
          dataIndex: 'bindSource',
          key: 'bindSource',
          width: 100,
          render: (v: string) => <BindSourceTag source={v} />,
        },
        {
          title: '申请状态',
          dataIndex: 'applyState',
          key: 'applyState',
          width: 110,
          render: (v: string | null, row) =>
            row.isDirectOperated ? <Tag color="cyan">直营免进件</Tag> : <StateTag state={v} />,
        },
        {
          title: '特约商户号',
          dataIndex: 'subMchid',
          key: 'subMchid',
          width: 150,
          render: (v: string | null, row) =>
            row.isDirectOperated ? (
              <Tag color="cyan">共用品牌户</Tag>
            ) : v ? (
              <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</span>
            ) : (
              '—'
            ),
        },
        {
          title: '品牌工具箱',
          dataIndex: 'brandStoreJoined',
          key: 'brandStoreJoined',
          width: 130,
          render: (v: boolean, row) => {
            if (row.ownerType !== 'STORE') return '—';
            if (row.isDirectOperated) return <Tag color="cyan">直营免</Tag>;
            if (!row.subMchid) return '—';
            return (
              <Switch
                size="small"
                checked={v}
                loading={joinedPendingId === row.id}
                onChange={(checked) => doToggleJoined(row, checked)}
              />
            );
          },
        },
        {
          title: '分账接收方',
          dataIndex: 'profitSharingStatus',
          key: 'profitSharingStatus',
          width: 130,
          render: (v: string, row) => {
            if (row.isDirectOperated) return <Tag color="cyan">直营免</Tag>;
            if (brandSharingEnabled && row.ownerType === 'STORE' && row.brandStoreJoined) {
              return <Tag color="success">已入品牌免加</Tag>;
            }
            return v === 'RECEIVER_ADDED' ? (
              <Tag color="success">已配置</Tag>
            ) : (
              <Tag color="default">未配置</Tag>
            );
          },
        },
        {
          title: '更新时间',
          dataIndex: 'updatedAt',
          key: 'updatedAt',
          width: 160,
          render: fmtTime,
        },
      ];
      return brandSharingEnabled
        ? allColumns
        : allColumns.filter((column) => column.key !== 'brandStoreJoined');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [joinedPendingId, detailId, brandSharingEnabled],
  );

  return (
    <>
      <StandardListPage<MerchantRow>
        resource="merchant"
        title="商户进件"
        columns={columns}
        hideCreateButton
        specialActions={
          <PermissionGuard permission="merchant:manage">
            <Button type="primary" onClick={openBindModal}>
              绑定已有特约商户 / 标记直营
            </Button>
          </PermissionGuard>
        }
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
        renderRowActions={(record) => {
          const exempt = isReceiverExempt(record, brandSharingEnabled);
          return (
            <Space size={0}>
              <Button type="link" size="small" onClick={() => openDetail(record)}>
                详情
              </Button>
              <PermissionGuard permission="merchant:manage">
                {record.applyState && record.applyState !== 'DRAFT' && !record.isDirectOperated && (
                  <Button type="link" size="small" onClick={() => doSync(record)}>
                    同步
                  </Button>
                )}
                {record.subMchid && record.profitSharingStatus !== 'RECEIVER_ADDED' && !exempt && (
                  <Button type="link" size="small" onClick={() => openReceiver(record)}>
                    分账接收方
                  </Button>
                )}
              </PermissionGuard>
            </Space>
          );
        }}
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
              <Space wrap>
                <StateTag state={detail.applyState} />
                <BindSourceTag source={detail.bindSource} />
                {detail.isDirectOperated && <Tag color="cyan">直营店（共用品牌户）</Tag>}
                {brandSharingEnabled &&
                  detail.ownerType === 'STORE' &&
                  detail.brandStoreJoined &&
                  !detail.isDirectOperated && <Tag color="success">已入品牌（免加接收方）</Tag>}
                {detail.subMchid && (
                  <Typography.Text code>特约商户号 {detail.subMchid}</Typography.Text>
                )}
                <Typography.Text type="secondary">
                  分账接收方：
                  {detail.isDirectOperated
                    ? '直营免'
                    : brandSharingEnabled && detail.ownerType === 'STORE' && detail.brandStoreJoined
                      ? '已入品牌免加'
                      : detail.profitSharingStatus === 'RECEIVER_ADDED'
                        ? '已配置'
                        : '未配置'}
                </Typography.Text>
              </Space>
              <div style={{ marginTop: 8, fontSize: 13 }}>
                商户全称：{detail.merchantFullName || '—'}
              </div>
            </div>
            {(detail.applyments || []).length === 0 && (
              <Typography.Text type="secondary">还没有申请单（由门店员工端发起）</Typography.Text>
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
          {brandSharingEnabled ? (
            <Typography.Text>
              连锁品牌分账：将该特约商户号加为品牌主商户号的分账接收方。前置条件：品牌主商户号已开通连锁品牌分账权限。经销商默认选「分销商」，未通过品牌工具箱入品牌的门店默认选「其他」。
            </Typography.Text>
          ) : (
            <Typography.Text>
              普通服务商分账：将该特约商户号加为收款子商户（WX_PAY_SUB_MCH_ID）的分账接收方。前置条件：服务商已开通服务商分账、收款子商户已在商户平台开通分账并完成授权；商户全称须与微信登记全称一致。经销商默认选「分销商」，门店默认选「门店」。
            </Typography.Text>
          )}
          <Select
            style={{ width: '100%' }}
            value={relationType}
            onChange={setRelationType}
            options={
              brandSharingEnabled ? BRAND_RELATION_TYPE_OPTIONS : STANDARD_RELATION_TYPE_OPTIONS
            }
          />
          {!brandSharingEnabled && relationType === 'CUSTOM' && (
            <Input
              placeholder="自定义关系（customRelation，如：区域代理）"
              value={customRelation}
              onChange={(e) => setCustomRelation(e.target.value)}
            />
          )}
        </Space>
      </Modal>
      <Drawer
        title="绑定已有特约商户 / 标记直营"
        placement="right"
        open={bindOpen}
        onClose={() => setBindOpen(false)}
        width={640}
        destroyOnClose
        extra={
          <Space>
            <Button onClick={() => setBindOpen(false)}>取消</Button>
            <Button type="primary" loading={bindSubmitting} onClick={() => void doBindExisting()}>
              保存绑定
            </Button>
          </Space>
        }
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Tooltip title="技术说明：复用既有特约商户号 sub_mchid，无需重复发起微信 apply4sub 进件">
            <Typography.Text type="secondary">
              跨品牌复用提示：同一营业执照只需向服务商进件一次；进入其他品牌商城时，直接在此绑定已有特约商户号，切勿重复发起进件申请。
            </Typography.Text>
          </Tooltip>
          <Select
            style={{ width: '100%' }}
            value={bindForm.ownerType}
            onChange={(ownerType: 'STORE' | 'DEALER') =>
              setBindForm((prev) => ({
                ...prev,
                ownerType,
                targetId: '',
                isDirectOperated: ownerType === 'STORE' ? prev.isDirectOperated : false,
              }))
            }
            options={[
              { value: 'STORE', label: '门店' },
              { value: 'DEALER', label: '经销商' },
            ]}
          />
          <Select
            style={{ width: '100%' }}
            showSearch
            optionFilterProp="label"
            placeholder={bindForm.ownerType === 'STORE' ? '选择门店' : '选择经销商'}
            value={bindForm.targetId || undefined}
            onChange={(targetId: string) => setBindForm((prev) => ({ ...prev, targetId }))}
            options={
              bindForm.ownerType === 'STORE'
                ? candidates.stores.map((s) => ({
                    value: s.id,
                    label: s.code ? `${s.name}（${s.code}）` : s.name,
                  }))
                : candidates.dealers.map((d) => ({
                    value: d.id,
                    label: `${d.name}${d.level ? `（${d.level}）` : ''}`,
                  }))
            }
          />
          {bindForm.ownerType === 'STORE' && (
            <Checkbox
              checked={bindForm.isDirectOperated}
              onChange={(e) =>
                setBindForm((prev) => ({ ...prev, isDirectOperated: e.target.checked }))
              }
            >
              标记为品牌直营店（品牌子公司同主体，共用品牌商户号，无需独立进件、无需分账）
            </Checkbox>
          )}
          {!bindForm.isDirectOperated && (
            <>
              <Input
                placeholder="已有特约商户号（纯数字）"
                value={bindForm.subMchid}
                onChange={(e) => setBindForm((prev) => ({ ...prev, subMchid: e.target.value }))}
              />
              <Input
                placeholder="商户全称（营业执照全称；添加分账接收方时必填，须与微信登记全称一致）"
                value={bindForm.merchantFullName}
                onChange={(e) =>
                  setBindForm((prev) => ({ ...prev, merchantFullName: e.target.value }))
                }
              />
              <Input
                placeholder="商户简称（选填）"
                value={bindForm.merchantShortname}
                onChange={(e) =>
                  setBindForm((prev) => ({ ...prev, merchantShortname: e.target.value }))
                }
              />
            </>
          )}
          {brandSharingEnabled && bindForm.ownerType === 'STORE' && !bindForm.isDirectOperated && (
            <Checkbox
              checked={bindForm.brandStoreJoined}
              onChange={(e) =>
                setBindForm((prev) => ({ ...prev, brandStoreJoined: e.target.checked }))
              }
            >
              已通过连锁品牌工具箱加入本品牌（免加分账接收方）
            </Checkbox>
          )}
        </Space>
      </Drawer>
    </>
  );
}
