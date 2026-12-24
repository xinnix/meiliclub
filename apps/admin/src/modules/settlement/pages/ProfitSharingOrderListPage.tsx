import { useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Collapse,
  DatePicker,
  Descriptions,
  Drawer,
  Input,
  Popover,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import type { ProfitSharingOrderView, ProfitSharingReceiverSnapshot } from '@meiliclub/shared';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import {
  BENEFICIARY_META,
  PAYEE_TYPE_META,
  PROFIT_SHARING_ORDER_STATUS_META,
  PROFIT_SHARING_ORDER_STATUS_OPTIONS,
} from '../constants';
import {
  extractErrorMessage,
  fmtTime,
  fmtYuan,
  resolvePayeeSubMchid,
  resolvePayeeType,
} from '../utils';
import { ProfitSharingEngineStatusCard } from '../components/ProfitSharingEngineStatusCard';
import { useProfitSharingEngineStatus } from '../useProfitSharingEngineStatus';
import { CreateProfitSharingReturnModal } from '../components/CreateProfitSharingReturnModal';

interface OrderFilterState {
  range: [Dayjs, Dayjs] | null;
  status?: string;
  orderNo?: string;
  outOrderNo?: string;
}

const EMPTY_FILTERS: OrderFilterState = {
  range: null,
  status: undefined,
  orderNo: '',
  outOrderNo: '',
};

function buildOrderParams(filters: OrderFilterState) {
  return {
    ...(filters.range
      ? {
          recordedFrom: filters.range[0].startOf('day').toDate().toISOString(),
          recordedTo: filters.range[1].endOf('day').toDate().toISOString(),
        }
      : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.orderNo?.trim() ? { orderNo: filters.orderNo.trim() } : {}),
    ...(filters.outOrderNo?.trim() ? { outOrderNo: filters.outOrderNo.trim() } : {}),
  };
}

/** 接收方快照汇总：按受益方合计金额，点击展开逐方明细（未知类型归「其他」） */
function ReceiversSummary({ receivers }: { receivers: ProfitSharingReceiverSnapshot[] }) {
  if (!receivers.length) return <Typography.Text type="secondary">—</Typography.Text>;
  const totals = receivers.reduce(
    (acc, r) => {
      if (r.beneficiary === 'DEALER') acc.dealer += r.amountFen ?? 0;
      else if (r.beneficiary === 'STORE') acc.store += r.amountFen ?? 0;
      else if (r.beneficiary === 'BEAUTICIAN') acc.beautician += r.amountFen ?? 0;
      else if (r.beneficiary === 'BRAND') acc.brand += r.amountFen ?? 0;
      else acc.other += r.amountFen ?? 0;
      return acc;
    },
    { dealer: 0, store: 0, beautician: 0, brand: 0, other: 0 },
  );
  const hasKnown =
    totals.dealer > 0 ||
    totals.store > 0 ||
    totals.beautician > 0 ||
    totals.brand > 0 ||
    totals.other > 0;
  return (
    <Popover
      title="接收方明细"
      trigger="click"
      content={
        <Table<ProfitSharingReceiverSnapshot>
          size="small"
          rowKey={(r) => `${r.account}-${r.amountFen}-${r.beneficiary ?? ''}`}
          pagination={false}
          dataSource={receivers}
          style={{ minWidth: 540 }}
          columns={[
            { title: '类型', dataIndex: 'type', width: 90 },
            { title: '账号', dataIndex: 'account', width: 130 },
            {
              title: '名称',
              dataIndex: 'name',
              render: (v: string | null | undefined) => v || '—',
            },
            {
              title: '受益方',
              dataIndex: 'beneficiary',
              width: 80,
              render: (v: string | undefined) => {
                if (!v) return '—';
                const meta = BENEFICIARY_META[v] ?? { label: v, color: 'default' };
                return <Tag color={meta.color}>{meta.label}</Tag>;
              },
            },
            {
              title: '金额',
              dataIndex: 'amountFen',
              width: 100,
              align: 'right',
              render: (v: number) => fmtYuan(v),
            },
            { title: '说明', dataIndex: 'description', width: 140, ellipsis: true },
          ]}
        />
      }
    >
      <span
        style={{
          cursor: 'pointer',
          borderBottom: '1px dashed #d9d9d9',
          display: 'inline-block',
        }}
      >
        {totals.dealer > 0 && <div>经销商 {fmtYuan(totals.dealer)}</div>}
        {totals.store > 0 && <div>门店 {fmtYuan(totals.store)}</div>}
        {totals.beautician > 0 && <div>美容师 {fmtYuan(totals.beautician)}</div>}
        {totals.brand > 0 && <div>品牌 {fmtYuan(totals.brand)}</div>}
        {totals.other > 0 && <div>其他 {fmtYuan(totals.other)}</div>}
        {!hasKnown && <div>{fmtYuan(receivers.reduce((s, r) => s + (r.amountFen ?? 0), 0))}</div>}
        {receivers.length > 1 && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {receivers.length} 方，点击展开
          </Typography.Text>
        )}
      </span>
    </Popover>
  );
}

function statusTag(status: string) {
  const meta = PROFIT_SHARING_ORDER_STATUS_META[status] ?? { label: status, color: 'default' };
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

function payeeTypeTag(
  payeeSubMchid: string | null | undefined,
  brandMchid: string | null | undefined,
) {
  const payeeType = resolvePayeeType(payeeSubMchid, brandMchid);
  const meta = PAYEE_TYPE_META[payeeType] ?? { label: payeeType, color: 'default' };
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

function PayeeCell({
  payeeSubMchid,
  brandMchid,
}: {
  payeeSubMchid: string | null | undefined;
  brandMchid: string | null | undefined;
}) {
  const { mchid, isBrandFallback } = resolvePayeeSubMchid(payeeSubMchid, brandMchid);
  return (
    <div>
      <Typography.Text copyable={mchid !== '—'} style={{ fontSize: 12 }}>
        {mchid}
      </Typography.Text>
      {isBrandFallback && (
        <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
          品牌主商户号
        </Typography.Text>
      )}
    </div>
  );
}

/** 分账执行记录页：引擎状态 + 筛选列表 + 详情/查单/重试 + 立即扫描 + 发起回退 */
export function ProfitSharingOrderListPage({
  embedded: embeddedProp,
}: { embedded?: boolean } = {}) {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message, modal } = App.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const engine = useProfitSharingEngineStatus();
  const engineReady = engine.data?.effectiveEnabled === true;
  const manageHint = engine.data
    ? engineReady
      ? null
      : '引擎未启用，操作已禁用'
    : '正在加载引擎状态…';

  const [draft, setDraft] = useState<OrderFilterState>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<OrderFilterState>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [scanning, setScanning] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailRow, setDetailRow] = useState<ProfitSharingOrderView | null>(null);
  const [returnOpen, setReturnOpen] = useState(false);

  const params = useMemo(
    () => ({ page, pageSize, ...buildOrderParams(applied) }),
    [page, pageSize, applied],
  );

  const query = useQuery({
    queryKey: ['settlement', 'profit-sharing', 'orders', params],
    queryFn: () => trpc.settlement.listProfitSharingOrders.query(params),
  });

  const detailQuery = useQuery({
    queryKey: ['settlement', 'profit-sharing', 'order', detailId],
    queryFn: () => trpc.settlement.getProfitSharingOrder.query({ id: detailId }),
    enabled: !!detailId,
  });

  const orders = (query.data?.items ?? []) as ProfitSharingOrderView[];
  const total: number = query.data?.total ?? 0;
  const detail: ProfitSharingOrderView | null =
    (detailQuery.data as ProfitSharingOrderView | undefined) ?? detailRow;

  const applyFilters = (next: OrderFilterState = draft) => {
    setApplied(next);
    setPage(1);
  };

  const resetFilters = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  };

  const handleScan = () => {
    modal.confirm({
      title: '立即扫描',
      content:
        '将扫描已完单、已过售后期且尚无执行记录的订单，发起分账或解冻，并轮询处理中记录与失败重试（幂等，复用本地单号）。是否继续？',
      okText: '开始扫描',
      cancelText: '取消',
      onOk: async () => {
        setScanning(true);
        try {
          const res = await trpc.settlement.runProfitSharingScan.mutate();
          if (res?.skipped) {
            message.warning(`引擎未启用（${res.reason ?? 'UNKNOWN'}），未执行扫描`);
          } else {
            message.success(
              `扫描 ${res?.scanned ?? 0} 单：发起 ${res?.requested ?? 0} 笔、解冻 ${
                res?.unfrozen ?? 0
              } 笔、失败 ${res?.failed ?? 0} 笔；轮询分账单 ${res?.polledOrders ?? 0} 笔 / 回退 ${
                res?.polledReturns ?? 0
              } 笔；重试 ${res?.retried ?? 0} 笔；退款回退补扫 ${res?.refundReturns ?? 0} 笔`,
            );
          }
          await queryClient.invalidateQueries({ queryKey: ['settlement'] });
        } catch (e) {
          message.error(extractErrorMessage(e, '扫描失败'));
        } finally {
          setScanning(false);
        }
      },
    });
  };

  const handleQueryOrder = async (row: ProfitSharingOrderView) => {
    setActingId(row.id);
    try {
      const res = await trpc.settlement.queryProfitSharingOrder.mutate({ id: row.id });
      const status = res?.status as string | undefined;
      message.success(
        `查单完成${status ? `：${PROFIT_SHARING_ORDER_STATUS_META[status]?.label ?? status}` : ''}`,
      );
      await queryClient.invalidateQueries({ queryKey: ['settlement'] });
    } catch (e) {
      message.error(extractErrorMessage(e, '查单失败'));
    } finally {
      setActingId(null);
    }
  };

  const handleRetry = (row: ProfitSharingOrderView) => {
    modal.confirm({
      title: '重试分账请求',
      content: `将复用本地唯一单号 ${row.outOrderNo} 重新发起或查询，不会生成新的分账请求编号；当前状态「${
        PROFIT_SHARING_ORDER_STATUS_META[row.status]?.label ?? row.status
      }」。是否继续？`,
      okText: '确认重试',
      cancelText: '取消',
      onOk: async () => {
        setActingId(row.id);
        try {
          const res = await trpc.settlement.retryProfitSharingOrder.mutate({ id: row.id });
          const status = res?.status as string | undefined;
          message.success(
            `重试完成${status ? `：${PROFIT_SHARING_ORDER_STATUS_META[status]?.label ?? status}` : ''}`,
          );
          await queryClient.invalidateQueries({ queryKey: ['settlement'] });
        } catch (e) {
          message.error(extractErrorMessage(e, '重试失败'));
        } finally {
          setActingId(null);
        }
      },
    });
  };

  // 列定义随引擎状态/操作中 id 变化（禁用态与 loading 都要实时），不做 memo
  const columns: ColumnType<ProfitSharingOrderView>[] = [
    {
      title: '订单号',
      dataIndex: 'orderNo',
      key: 'orderNo',
      width: 150,
      render: (v: string) => <Typography.Text copyable={{ text: v }}>{v}</Typography.Text>,
    },
    {
      title: '分账单号（outOrderNo）',
      dataIndex: 'outOrderNo',
      key: 'outOrderNo',
      width: 190,
      render: (v: string) => (
        <Typography.Text copyable={{ text: v }} style={{ fontSize: 12 }}>
          {v}
        </Typography.Text>
      ),
    },
    {
      title: '收款方式',
      key: 'payeeType',
      width: 100,
      render: (_: unknown, row) => payeeTypeTag(row.payeeSubMchid, row.brandMchid),
    },
    {
      title: '收款方',
      key: 'payee',
      width: 160,
      render: (_: unknown, row) => (
        <PayeeCell payeeSubMchid={row.payeeSubMchid} brandMchid={row.brandMchid} />
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 110,
      render: (v: string) => statusTag(v),
    },
    {
      title: '订单金额',
      dataIndex: 'amountFen',
      key: 'amountFen',
      width: 105,
      align: 'right',
      render: (v: number) => fmtYuan(v),
    },
    {
      title: '接收方摘要',
      key: 'receivers',
      width: 180,
      render: (_: unknown, row) => (
        <ReceiversSummary receivers={Array.isArray(row.receivers) ? row.receivers : []} />
      ),
    },
    {
      title: '重试次数',
      dataIndex: 'retryCount',
      key: 'retryCount',
      width: 80,
      align: 'right',
    },
    {
      title: '最近错误',
      key: 'error',
      width: 190,
      render: (_: unknown, row) => {
        if (!row.lastErrorCode && !row.lastErrorMsg) {
          return <Typography.Text type="secondary">—</Typography.Text>;
        }
        return (
          <Tooltip title={row.lastErrorMsg || row.lastErrorCode || ''}>
            <div style={{ fontSize: 12 }}>
              {row.lastErrorCode && <div>{row.lastErrorCode}</div>}
              {row.lastErrorMsg && (
                <Typography.Text type="danger" ellipsis style={{ maxWidth: 170 }}>
                  {row.lastErrorMsg}
                </Typography.Text>
              )}
            </div>
          </Tooltip>
        );
      },
    },
    {
      title: '记录时间',
      dataIndex: 'recordedAt',
      key: 'recordedAt',
      width: 150,
      render: fmtTime,
    },
    {
      title: '完成时间',
      dataIndex: 'completedAt',
      key: 'completedAt',
      width: 150,
      render: fmtTime,
    },
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: 190,
      render: (_: unknown, row) => (
        <Space size={0} wrap>
          <Button
            type="link"
            size="small"
            onClick={() => {
              setDetailRow(row);
              setDetailId(row.id);
            }}
          >
            详情
          </Button>
          <PermissionGuard permission="settlement:manage">
            <Tooltip title={manageHint}>
              <span>
                <Button
                  type="link"
                  size="small"
                  disabled={!engineReady}
                  loading={actingId === row.id}
                  onClick={() => void handleQueryOrder(row)}
                >
                  查单
                </Button>
              </span>
            </Tooltip>
          </PermissionGuard>
          {!['FINISHED', 'UNFROZEN', 'CANCELLED'].includes(row.status) && (
            <PermissionGuard permission="settlement:manage">
              <Tooltip title={manageHint}>
                <span>
                  <Button
                    type="link"
                    size="small"
                    disabled={!engineReady}
                    loading={actingId === row.id}
                    onClick={() => handleRetry(row)}
                  >
                    重试
                  </Button>
                </span>
              </Tooltip>
            </PermissionGuard>
          )}
        </Space>
      ),
    },
  ];

  const retryable =
    detail != null && !['FINISHED', 'UNFROZEN', 'CANCELLED'].includes(detail.status);

  const scanButton = (
    <PermissionGuard permission="settlement:manage">
      <Tooltip title={manageHint}>
        <span>
          <Button type="primary" disabled={!engineReady} loading={scanning} onClick={handleScan}>
            立即扫描
          </Button>
        </span>
      </Tooltip>
    </PermissionGuard>
  );

  const mainContent = (
    <>
      {embedded && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            与记账流水 1:1 对应；先落库再调用微信分账，重试复用同一分账单号，防重复出款
          </Typography.Text>
          {scanButton}
        </div>
      )}

      <Space wrap style={{ marginBottom: 16 }}>
        <DatePicker.RangePicker
          value={draft.range}
          onChange={(range) =>
            setDraft((prev) => ({
              ...prev,
              range: range && range[0] && range[1] ? [range[0], range[1]] : null,
            }))
          }
          placeholder={['记录开始日期', '记录结束日期']}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 140 }}
          value={draft.status}
          options={PROFIT_SHARING_ORDER_STATUS_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, status: v }))}
        />
        <Input
          placeholder="订单号"
          style={{ width: 170 }}
          value={draft.orderNo}
          allowClear
          onChange={(e) => setDraft((prev) => ({ ...prev, orderNo: e.target.value }))}
          onPressEnter={() => applyFilters()}
        />
        <Input
          placeholder="分账单号"
          style={{ width: 200 }}
          value={draft.outOrderNo}
          allowClear
          onChange={(e) => setDraft((prev) => ({ ...prev, outOrderNo: e.target.value }))}
          onPressEnter={() => applyFilters()}
        />
        <Button type="primary" onClick={() => applyFilters()}>
          查询
        </Button>
        <Button onClick={resetFilters}>重置</Button>
      </Space>

      {query.isError && (
        <Alert
          type="error"
          showIcon
          message="执行记录加载失败"
          description={extractErrorMessage(query.error, '请稍后重试')}
          style={{ marginBottom: 12 }}
        />
      )}

      <Table<ProfitSharingOrderView>
        rowKey="id"
        size="middle"
        loading={query.isLoading}
        dataSource={orders}
        columns={columns}
        scroll={{ x: 1840 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => {
            setPage(p);
            if (ps !== pageSize) {
              setPageSize(ps);
              setPage(1);
            }
          },
        }}
      />
    </>
  );

  return (
    <div>
      {!embedded && (
        <PageHeader
          title="分账执行记录"
          subtitle="与记账流水 1:1 对应；先落库再调用微信分账，重试复用同一分账单号，防重复出款"
          extra={scanButton}
        />
      )}
      <ProfitSharingEngineStatusCard />
      {embedded ? (
        mainContent
      ) : (
        <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
          {mainContent}
        </Card>
      )}

      <Drawer
        title={detail ? `分账执行详情 · ${detail.orderNo}` : '分账执行详情'}
        width={760}
        open={!!detailId}
        onClose={() => {
          setDetailId(null);
          setDetailRow(null);
        }}
        destroyOnClose
        extra={
          detail && (
            <Space wrap>
              <PermissionGuard permission="settlement:manage">
                <Tooltip title={manageHint}>
                  <span>
                    <Button
                      size="small"
                      disabled={!engineReady}
                      loading={actingId === detail.id}
                      onClick={() => void handleQueryOrder(detail)}
                    >
                      手动查单
                    </Button>
                  </span>
                </Tooltip>
              </PermissionGuard>
              {retryable && (
                <PermissionGuard permission="settlement:manage">
                  <Tooltip title={manageHint}>
                    <span>
                      <Button
                        size="small"
                        disabled={!engineReady}
                        loading={actingId === detail.id}
                        onClick={() => handleRetry(detail)}
                      >
                        重试
                      </Button>
                    </span>
                  </Tooltip>
                </PermissionGuard>
              )}
              {detail.status === 'FINISHED' && (
                <PermissionGuard permission="settlement:manage">
                  <Tooltip title={manageHint}>
                    <span>
                      <Button
                        size="small"
                        danger
                        disabled={!engineReady}
                        onClick={() => setReturnOpen(true)}
                      >
                        发起回退
                      </Button>
                    </span>
                  </Tooltip>
                </PermissionGuard>
              )}
            </Space>
          )
        }
      >
        {detailQuery.isError && (
          <Alert
            type="error"
            showIcon
            message="详情加载失败"
            description={extractErrorMessage(detailQuery.error, '请稍后重试')}
            style={{ marginBottom: 12 }}
          />
        )}
        {detailQuery.isLoading && <Typography.Text type="secondary">加载中…</Typography.Text>}
        {detail && (
          <>
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="状态">{statusTag(detail.status)}</Descriptions.Item>
              <Descriptions.Item label="订单金额">{fmtYuan(detail.amountFen)}</Descriptions.Item>
              <Descriptions.Item label="订单号">{detail.orderNo}</Descriptions.Item>
              <Descriptions.Item label="订单 ID">
                <Typography.Text copyable style={{ fontSize: 12 }}>
                  {detail.orderId}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item
                label={
                  <Tooltip title="技术字段：outOrderNo">
                    <span>分账单号</span>
                  </Tooltip>
                }
              >
                <Typography.Text copyable style={{ fontSize: 12 }}>
                  {detail.outOrderNo}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="微信交易号">
                {detail.transactionId ? (
                  <Typography.Text copyable style={{ fontSize: 12 }}>
                    {detail.transactionId}
                  </Typography.Text>
                ) : (
                  '—'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="收款方式">
                {payeeTypeTag(detail.payeeSubMchid, detail.brandMchid)}
              </Descriptions.Item>
              <Descriptions.Item
                label={
                  <Tooltip title="微信分账技术参数：sub_mchid">
                    <span>收款方商户号</span>
                  </Tooltip>
                }
              >
                <PayeeCell payeeSubMchid={detail.payeeSubMchid} brandMchid={detail.brandMchid} />
              </Descriptions.Item>
              <Descriptions.Item
                label={
                  <Tooltip title="技术字段：brandMchid">
                    <span>品牌主商户号</span>
                  </Tooltip>
                }
              >
                {detail.brandMchid}
              </Descriptions.Item>
              <Descriptions.Item
                label={
                  <Tooltip title="技术字段：spMchid">
                    <span>服务商商户号</span>
                  </Tooltip>
                }
              >
                {detail.spMchid}
              </Descriptions.Item>
              <Descriptions.Item label="重试次数">{detail.retryCount}</Descriptions.Item>
              <Descriptions.Item label="记录时间">{fmtTime(detail.recordedAt)}</Descriptions.Item>
              <Descriptions.Item label="完成时间">{fmtTime(detail.completedAt)}</Descriptions.Item>
              <Descriptions.Item label="最近查询">
                {fmtTime(detail.lastQueriedAt)}
              </Descriptions.Item>
              <Descriptions.Item label="最近错误码">
                {detail.lastErrorCode ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="最近错误信息">
                {detail.lastErrorMsg ?? '—'}
              </Descriptions.Item>
            </Descriptions>

            <Typography.Title level={5}>接收方明细</Typography.Title>
            <Table<ProfitSharingReceiverSnapshot>
              rowKey={(r) => `${r.account}-${r.amountFen}-${r.beneficiary ?? ''}`}
              size="small"
              pagination={false}
              dataSource={Array.isArray(detail.receivers) ? detail.receivers : []}
              style={{ marginBottom: 16 }}
              columns={[
                { title: '类型', dataIndex: 'type', width: 100 },
                { title: '接收方账号', dataIndex: 'account', width: 140 },
                {
                  title: '名称',
                  dataIndex: 'name',
                  render: (v: string | null | undefined) => v || '—',
                },
                {
                  title: '受益方',
                  dataIndex: 'beneficiary',
                  width: 90,
                  render: (v: string | undefined) => {
                    if (!v) return '—';
                    const meta = BENEFICIARY_META[v] ?? { label: v, color: 'default' };
                    return <Tag color={meta.color}>{meta.label}</Tag>;
                  },
                },
                {
                  title: '金额',
                  dataIndex: 'amountFen',
                  width: 100,
                  align: 'right',
                  render: (v: number) => fmtYuan(v),
                },
                { title: '说明', dataIndex: 'description' },
              ]}
            />

            <Typography.Title level={5}>技术原始报文</Typography.Title>
            {detail.rawResponse == null ? (
              <Typography.Text type="secondary">暂无原始响应</Typography.Text>
            ) : (
              <Collapse
                size="small"
                items={[
                  {
                    key: 'raw',
                    label: '展开微信接口原始响应 JSON',
                    children: (
                      <pre
                        style={{
                          background: '#fafafa',
                          border: '1px solid #f0f0f0',
                          borderRadius: 6,
                          padding: 8,
                          fontSize: 12,
                          maxHeight: 320,
                          overflow: 'auto',
                        }}
                      >
                        {JSON.stringify(detail.rawResponse, null, 2)}
                      </pre>
                    ),
                  },
                ]}
              />
            )}
          </>
        )}
      </Drawer>

      <CreateProfitSharingReturnModal
        open={returnOpen}
        order={detail}
        disabled={!engineReady}
        onClose={() => setReturnOpen(false)}
      />
    </div>
  );
}
