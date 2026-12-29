import { useMemo, useState } from 'react';
import {
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Descriptions,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import type { ProfitSharingLedgerView, ProfitSharingLedgerSums } from '@meiliclub/shared';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import {
  LEDGER_STATUS_META,
  LEDGER_STATUS_OPTIONS,
  ORDER_SOURCE_META,
  ORDER_SOURCE_OPTIONS,
  PAYEE_TYPE_META,
  PAYEE_TYPE_OPTIONS,
  SHARE_SETTLE_STATE_META,
} from '../constants';
import {
  bpsToPercent,
  downloadCsv,
  exportStamp,
  extractErrorMessage,
  fmtTime,
  fmtYuan,
  fmtYuanPlain,
} from '../utils';

interface LedgerFilterState {
  range: [Dayjs, Dayjs] | null;
  status?: string;
  source?: string;
  payeeType?: string;
  dealerExternalId?: number | null;
  storeExternalId?: number | null;
  orderNo?: string;
}

const EMPTY_FILTERS: LedgerFilterState = {
  range: null,
  status: undefined,
  source: undefined,
  payeeType: undefined,
  dealerExternalId: null,
  storeExternalId: null,
  orderNo: '',
};

interface LedgerExportRow {
  orderNo: string;
  recordedAt: string;
  source: string;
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
  dealerExternalId: number | null;
  dealerName?: string | null;
  storeExternalId: number | null;
  storeName?: string | null;
  beauticianExternalId: number | null;
  beauticianName?: string | null;
  storeId: string | null;
  status: string;
  settledAt: string | null;
  settledBy: string | null;
  settleNote: string | null;
}

const EMPTY_SUMS: ProfitSharingLedgerSums = {
  totalCalcBaseFen: 0,
  totalDealerAmountFen: 0,
  totalStoreAmountFen: 0,
  totalBeauticianAmountFen: 0,
  totalBrandAmountFen: 0,
  pendingCount: 0,
};

/** 筛选状态 → tRPC 入参（日期左闭右闭：开始日 00:00:00，结束日 23:59:59.999） */
function buildLedgerParams(filters: LedgerFilterState) {
  return {
    ...(filters.range
      ? {
          recordedFrom: filters.range[0].startOf('day').toDate().toISOString(),
          recordedTo: filters.range[1].endOf('day').toDate().toISOString(),
        }
      : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.source ? { source: filters.source } : {}),
    ...(filters.payeeType ? { payeeType: filters.payeeType } : {}),
    ...(filters.dealerExternalId != null ? { dealerExternalId: filters.dealerExternalId } : {}),
    ...(filters.storeExternalId != null ? { storeExternalId: filters.storeExternalId } : {}),
    ...(filters.orderNo?.trim() ? { orderNo: filters.orderNo.trim() } : {}),
  };
}

interface RuleHit {
  id?: string;
  scope?: string;
  payeeType?: string | null;
  rateBps?: number;
  dealerRateBps?: number;
  storeRateBps?: number;
  beauticianRateBps?: number;
  brandRateBps?: number;
  categoryId?: string | null;
  categoryName?: string | null;
  category?: string | null;
  productId?: string | null;
}

/** 新形状快照（一条规则：收款主体 + 剩余三方比例）的可读化描述 */
function renderRuleHit(rule: RuleHit | null | undefined): string {
  if (!rule) return '未命中规则（金额 0）';
  const rates = [
    `经销商 ${rule.dealerRateBps ?? 0} bps`,
    `门店 ${rule.storeRateBps ?? 0} bps`,
    `美容师 ${rule.beauticianRateBps ?? 0} bps`,
    `品牌 ${rule.brandRateBps ?? 0} bps`,
  ].join(' / ');
  // 新快照带 categoryName；旧快照可能只有 category 文本
  const categoryLabel = rule.categoryName ?? rule.category;
  return [
    `${rule.id ?? '—'} · 范围 ${rule.scope ?? '—'}`,
    rule.payeeType ? `收款主体 ${PAYEE_TYPE_META[rule.payeeType]?.label ?? rule.payeeType}` : '',
    rates,
    categoryLabel ? `类目 ${categoryLabel}` : '',
    rule.productId ? `商品 ${rule.productId}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** 旧形状快照（按受益方分行）的可读化描述（历史只读展示） */
function renderLegacyHit(hit: RuleHit | null | undefined): string {
  if (!hit) return '未命中规则（金额 0）';
  return [
    `${hit.id ?? '—'} · 范围 ${hit.scope ?? '—'} · ${bpsToPercent(hit.rateBps)}（${hit.rateBps ?? 0} bps）`,
    hit.category ? `类目 ${hit.category}` : '',
    hit.productId ? `商品 ${hit.productId}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** 规则快照可读化展示（兼容新形状 rule 与历史旧形状 dealer/store/brand） */
function RuleSnapshotView({ snapshot }: { snapshot: unknown }) {
  if (snapshot == null) return <Typography.Text type="secondary">无快照</Typography.Text>;
  const snap = snapshot as {
    unattributed?: boolean;
    storeCoupon?: boolean;
    payeeType?: string;
    declaredPayeeType?: string | null;
    capBps?: number;
    feeRateBps?: number;
    feeAmountFen?: number;
    distributableBaseFen?: number;
    rule?: RuleHit | null;
    dealer?: RuleHit | null;
    store?: RuleHit | null;
    brand?: RuleHit | null;
    computedAt?: string;
    [key: string]: unknown;
  };
  const isNewShape = 'rule' in snap;
  const knownKeys = new Set([
    'unattributed',
    'storeCoupon',
    'payeeType',
    'declaredPayeeType',
    'capBps',
    'feeRateBps',
    'feeAmountFen',
    'distributableBaseFen',
    'rule',
    'dealer',
    'store',
    'brand',
    'computedAt',
  ]);
  const extra = Object.fromEntries(Object.entries(snap).filter(([k]) => !knownKeys.has(k)));
  return (
    <div style={{ fontSize: 13 }}>
      <Descriptions size="small" bordered column={1}>
        <Descriptions.Item label="无归属订单">
          {snap.unattributed ? <Tag color="warning">是（品牌得全部）</Tag> : '否'}
        </Descriptions.Item>
        <Descriptions.Item label="到店券单">
          {snap.storeCoupon ? <Tag color="gold">是（只结门店，不套比例）</Tag> : '否'}
        </Descriptions.Item>
        {snap.payeeType && (
          <Descriptions.Item label="实际收款方（算账依据）">
            {PAYEE_TYPE_META[snap.payeeType]?.label ?? snap.payeeType}
          </Descriptions.Item>
        )}
        {snap.declaredPayeeType && (
          <Descriptions.Item label="规则声明收款主体">
            {PAYEE_TYPE_META[snap.declaredPayeeType]?.label ?? snap.declaredPayeeType}
            {snap.payeeType && snap.declaredPayeeType !== snap.payeeType && (
              <Tag color="warning" style={{ marginLeft: 8 }}>
                与实际不一致（已按实际口径算账）
              </Tag>
            )}
          </Descriptions.Item>
        )}
        <Descriptions.Item label="当时上限">
          {snap.capBps != null ? `${bpsToPercent(snap.capBps)}（${snap.capBps} bps）` : '—'}
        </Descriptions.Item>
        {snap.feeRateBps != null && (
          <Descriptions.Item label="当时手续费率">
            {bpsToPercent(snap.feeRateBps)}（{snap.feeRateBps} bps）
            {snap.feeAmountFen != null &&
              ` · 手续费 ${fmtYuan(snap.feeAmountFen)}${
                snap.distributableBaseFen != null
                  ? ` · 可分配 ${fmtYuan(snap.distributableBaseFen)}`
                  : ''
              }`}
          </Descriptions.Item>
        )}
        {isNewShape ? (
          <Descriptions.Item label="命中规则">{renderRuleHit(snap.rule)}</Descriptions.Item>
        ) : (
          <>
            <Descriptions.Item label="经销商命中规则">
              {renderLegacyHit(snap.dealer)}
            </Descriptions.Item>
            <Descriptions.Item label="门店命中规则">
              {renderLegacyHit(snap.store)}
            </Descriptions.Item>
            {snap.brand && (
              <Descriptions.Item label="品牌命中规则">
                {renderLegacyHit(snap.brand)}
              </Descriptions.Item>
            )}
          </>
        )}
        <Descriptions.Item label="计算时间">
          {snap.computedAt ? fmtTime(snap.computedAt) : '—'}
        </Descriptions.Item>
      </Descriptions>
      {Object.keys(extra).length > 0 && (
        <pre
          style={{
            marginTop: 8,
            background: '#fafafa',
            border: '1px solid #f0f0f0',
            borderRadius: 6,
            padding: 8,
            fontSize: 12,
            maxHeight: 180,
            overflow: 'auto',
          }}
        >
          {JSON.stringify(extra, null, 2)}
        </pre>
      )}
    </div>
  );
}

/** 单条流水某受益方份额的结算状态 + 批次号标签 */
function ShareSettleBadge({
  state,
  batchNo,
}: {
  state: string | undefined;
  batchNo: string | null | undefined;
}) {
  const meta = SHARE_SETTLE_STATE_META[state ?? ''] ?? {
    label: state ?? '—',
    color: 'default',
  };
  return (
    <span style={{ whiteSpace: 'nowrap' }}>
      <Tag color={meta.color}>{meta.label}</Tag>
      {batchNo && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {batchNo}
        </Typography.Text>
      )}
    </span>
  );
}

/** 记账流水页：筛选 + 汇总卡片 + 分页表格 + 详情 + CSV 导出 + 历史已完单补记 */
export function LedgerListPage({ embedded: embeddedProp }: { embedded?: boolean } = {}) {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message, modal } = App.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const [draft, setDraft] = useState<LedgerFilterState>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<LedgerFilterState>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [exporting, setExporting] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  const params = useMemo(
    () => ({ page, pageSize, ...buildLedgerParams(applied) }),
    [page, pageSize, applied],
  );

  const query = useQuery({
    queryKey: ['settlement', 'ledgers', params],
    queryFn: () => trpc.settlement.listLedgers.query(params),
  });

  const detailQuery = useQuery({
    queryKey: ['settlement', 'ledger', detailId],
    queryFn: () => trpc.settlement.getLedger.query({ id: detailId }),
    enabled: !!detailId,
  });

  const items = (query.data?.items ?? []) as ProfitSharingLedgerView[];
  const total: number = query.data?.total ?? 0;
  const sums: ProfitSharingLedgerSums = query.data?.sums ?? EMPTY_SUMS;

  const applyFilters = (next: LedgerFilterState = draft) => {
    setApplied(next);
    setPage(1);
  };

  const resetFilters = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await trpc.settlement.exportLedgers.query(buildLedgerParams(applied));
      const rows = (res?.rows ?? []) as LedgerExportRow[];
      if (rows.length === 0) {
        message.warning('当前筛选条件下没有可导出的流水');
        return;
      }
      const headers = [
        '订单号',
        '订单来源',
        '记账时间',
        '算账基数(元)',
        '手续费率(%)',
        '手续费(元)',
        '可分配金额(元)',
        '经销商比例(%)',
        '经销商应结(元)',
        '门店比例(%)',
        '门店应结(元)',
        '美容师比例(%)',
        '美容师应结(元)',
        '品牌应得(元)',
        '经销商外部ID',
        '经销商名称',
        '门店外部ID',
        '门店名称',
        '美容师外部ID',
        '美容师名称',
        '门店ID',
        '状态',
        '结算时间',
        '结算人',
        '结算备注',
      ];
      const csvRows = rows.map((r) => [
        r.orderNo,
        ORDER_SOURCE_META[r.source]?.label ?? r.source,
        fmtTime(r.recordedAt),
        fmtYuanPlain(r.calcBaseFen),
        bpsToPercent(r.feeRateBps ?? 0),
        fmtYuanPlain(r.feeAmountFen ?? 0),
        fmtYuanPlain(r.distributableBaseFen ?? r.calcBaseFen - (r.feeAmountFen ?? 0)),
        bpsToPercent(r.dealerRateBps),
        fmtYuanPlain(r.dealerAmountFen),
        bpsToPercent(r.storeRateBps),
        fmtYuanPlain(r.storeAmountFen),
        bpsToPercent(r.beauticianRateBps),
        fmtYuanPlain(r.beauticianAmountFen),
        fmtYuanPlain(r.brandAmountFen),
        r.dealerExternalId ?? '',
        r.dealerName ?? '',
        r.storeExternalId ?? '',
        r.storeName ?? '',
        r.beauticianExternalId ?? '',
        r.beauticianName ?? '',
        r.storeId ?? '',
        LEDGER_STATUS_META[r.status]?.label ?? r.status,
        r.settledAt ? fmtTime(r.settledAt) : '',
        r.settledBy ?? '',
        r.settleNote ?? '',
      ]);
      downloadCsv(`profit-sharing-ledgers-${exportStamp()}.csv`, headers, csvRows);
      message.success(`已导出 ${rows.length} 条流水`);
    } catch (e) {
      message.error(extractErrorMessage(e, '导出失败'));
    } finally {
      setExporting(false);
    }
  };

  const handleBackfill = () => {
    modal.confirm({
      title: '历史已完单补记',
      content:
        '将扫描已完成且带成交归属快照、尚无分账流水的历史订单并幂等补记（已有流水自动跳过；超上限订单不入账并计为拦截）。是否继续？',
      okText: '开始补记',
      cancelText: '取消',
      onOk: async () => {
        setBackfilling(true);
        try {
          const res = await trpc.settlement.backfillCompletedOrders.mutate();
          message.success(
            `补记完成：扫描 ${res?.scanned ?? 0} 单，补记 ${res?.recorded ?? 0} 笔，跳过 ${
              res?.skipped ?? 0
            } 笔，失败 ${res?.failed ?? 0} 笔${
              res?.capBlocked ? `，超上限拦截 ${res.capBlocked} 笔` : ''
            }`,
          );
          await queryClient.invalidateQueries({ queryKey: ['settlement'] });
        } catch (e) {
          message.error(extractErrorMessage(e, '补记失败'));
        } finally {
          setBackfilling(false);
        }
      },
    });
  };

  const columns = useMemo<ColumnType<ProfitSharingLedgerView>[]>(
    () => [
      {
        title: '订单号',
        dataIndex: 'orderNo',
        key: 'orderNo',
        width: 150,
        render: (v: string) => <Typography.Text copyable={{ text: v }}>{v}</Typography.Text>,
      },
      {
        title: '订单来源',
        dataIndex: 'source',
        key: 'source',
        width: 90,
        render: (v: string) => {
          const meta = ORDER_SOURCE_META[v] ?? { label: v, color: 'default' };
          return <Tag color={meta.color}>{meta.label}</Tag>;
        },
      },
      {
        title: '收款方式',
        dataIndex: 'payeeType',
        key: 'payeeType',
        width: 100,
        render: (v: string | undefined) => {
          if (!v) return <Typography.Text type="secondary">—</Typography.Text>;
          const meta = PAYEE_TYPE_META[v] ?? { label: v, color: 'default' };
          return <Tag color={meta.color}>{meta.label}</Tag>;
        },
      },
      {
        title: '记账时间',
        dataIndex: 'recordedAt',
        key: 'recordedAt',
        width: 150,
        render: fmtTime,
      },
      {
        title: '算账基数',
        dataIndex: 'calcBaseFen',
        key: 'calcBaseFen',
        width: 100,
        align: 'right',
        render: (v: number) => fmtYuan(v),
      },
      {
        title: '手续费 / 可分配',
        key: 'fee',
        width: 130,
        align: 'right',
        render: (_: unknown, row) => {
          const feeAmountFen = row.feeAmountFen ?? 0;
          const feeRateBps = row.feeRateBps ?? 0;
          const distributableBaseFen = row.distributableBaseFen ?? row.calcBaseFen - feeAmountFen;
          return (
            <div>
              <div>{fmtYuan(feeAmountFen)}</div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {bpsToPercent(feeRateBps)} · 可分配 {fmtYuan(distributableBaseFen)}
              </Typography.Text>
            </div>
          );
        },
      },
      {
        title: '经销商 比例 / 应结',
        key: 'dealer',
        width: 140,
        align: 'right',
        render: (_: unknown, row) => (
          <div>
            <div>{fmtYuan(row.dealerAmountFen)}</div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {bpsToPercent(row.dealerRateBps)}（{row.dealerRateBps} bps）
            </Typography.Text>
          </div>
        ),
      },
      {
        title: '门店 比例 / 应结',
        key: 'store',
        width: 140,
        align: 'right',
        render: (_: unknown, row) => (
          <div>
            <div>{fmtYuan(row.storeAmountFen)}</div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {bpsToPercent(row.storeRateBps)}（{row.storeRateBps} bps）
            </Typography.Text>
          </div>
        ),
      },
      {
        title: '美容师 比例 / 应结',
        key: 'beautician',
        width: 140,
        align: 'right',
        render: (_: unknown, row) => (
          <div>
            <div>{fmtYuan(row.beauticianAmountFen ?? 0)}</div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {bpsToPercent(row.beauticianRateBps ?? 0)}（{row.beauticianRateBps ?? 0} bps）
            </Typography.Text>
          </div>
        ),
      },
      {
        title: '品牌应得',
        dataIndex: 'brandAmountFen',
        key: 'brandAmountFen',
        width: 100,
        align: 'right',
        render: (v: number) => fmtYuan(v),
      },
      {
        title: '份额结算状态',
        key: 'shareStates',
        width: 250,
        render: (_: unknown, row) => {
          if (row.status === 'VOID') {
            return (
              <Tag color={SHARE_SETTLE_STATE_META.VOID.color}>
                {SHARE_SETTLE_STATE_META.VOID.label}
              </Tag>
            );
          }
          const shares = [
            {
              key: 'DEALER',
              label: '经销商',
              state: row.dealerSettleState,
              batchNo: row.dealerBatchNo,
              amountFen: row.dealerAmountFen,
            },
            {
              key: 'STORE',
              label: '门店',
              state: row.storeSettleState,
              batchNo: row.storeBatchNo,
              amountFen: row.storeAmountFen,
            },
            {
              key: 'BEAUTICIAN',
              label: '美容师',
              state: row.beauticianSettleState,
              batchNo: row.beauticianBatchNo,
              amountFen: row.beauticianAmountFen ?? 0,
            },
          ].filter((s) => s.amountFen > 0);
          if (shares.length === 0) return <Typography.Text type="secondary">—</Typography.Text>;
          return (
            <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 2 }}>
              {shares.map((s) => {
                const meta = SHARE_SETTLE_STATE_META[s.state] ?? {
                  label: s.state ?? '—',
                  color: 'default',
                };
                return (
                  <div key={s.key} style={{ whiteSpace: 'nowrap' }}>
                    <Typography.Text type="secondary">{s.label}</Typography.Text>{' '}
                    <Tag color={meta.color} style={{ marginInlineEnd: 4 }}>
                      {meta.label}
                    </Tag>
                    {s.batchNo && (
                      <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                        {s.batchNo}
                      </Typography.Text>
                    )}
                  </div>
                );
              })}
            </div>
          );
        },
      },
      {
        title: '操作',
        key: 'actions',
        fixed: 'right',
        width: 70,
        render: (_: unknown, row) => (
          <Button type="link" size="small" onClick={() => setDetailId(row.id)}>
            详情
          </Button>
        ),
      },
    ],
    [],
  );

  const detail = detailQuery.data as ProfitSharingLedgerView | null | undefined;

  const actionButtons = (
    <Space wrap>
      <Button onClick={() => void handleExport()} loading={exporting}>
        导出 CSV
      </Button>
      <PermissionGuard permission="settlement:manage">
        <Button onClick={handleBackfill} loading={backfilling}>
          历史已完单补记
        </Button>
      </PermissionGuard>
    </Space>
  );

  const summaryRow = (
    <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
      <Col flex="1 1 180px">
        <Card size="small">
          <Statistic title="合计算账基数" value={fmtYuan(sums.totalCalcBaseFen)} />
        </Card>
      </Col>
      <Col flex="1 1 180px">
        <Card size="small">
          <Statistic title="经销商应结合计" value={fmtYuan(sums.totalDealerAmountFen)} />
        </Card>
      </Col>
      <Col flex="1 1 180px">
        <Card size="small">
          <Statistic title="门店应结合计" value={fmtYuan(sums.totalStoreAmountFen)} />
        </Card>
      </Col>
      <Col flex="1 1 180px">
        <Card size="small">
          <Statistic title="美容师应结合计" value={fmtYuan(sums.totalBeauticianAmountFen ?? 0)} />
        </Card>
      </Col>
      <Col flex="1 1 180px">
        <Card size="small">
          <Statistic title="品牌应得合计" value={fmtYuan(sums.totalBrandAmountFen)} />
        </Card>
      </Col>
      <Col flex="1 1 180px">
        <Card size="small">
          <Statistic
            title="待结算笔数"
            value={sums.pendingCount}
            suffix="笔"
            valueStyle={sums.pendingCount > 0 ? { color: '#d48806' } : undefined}
          />
        </Card>
      </Col>
    </Row>
  );

  const mainContent = (
    <>
      {embedded && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
          {actionButtons}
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
          placeholder={['记账开始日期', '记账结束日期']}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 130 }}
          value={draft.status}
          options={LEDGER_STATUS_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, status: v }))}
        />
        <Select
          allowClear
          placeholder="订单来源"
          style={{ width: 130 }}
          value={draft.source}
          options={ORDER_SOURCE_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, source: v }))}
        />
        <Select
          allowClear
          placeholder="收款方式"
          style={{ width: 130 }}
          value={draft.payeeType}
          options={PAYEE_TYPE_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, payeeType: v }))}
        />
        <InputNumber
          placeholder="经销商外部ID"
          style={{ width: 130 }}
          value={draft.dealerExternalId ?? null}
          onChange={(v) =>
            setDraft((prev) => ({ ...prev, dealerExternalId: v == null ? null : Number(v) }))
          }
        />
        <InputNumber
          placeholder="门店外部ID"
          style={{ width: 130 }}
          value={draft.storeExternalId ?? null}
          onChange={(v) =>
            setDraft((prev) => ({ ...prev, storeExternalId: v == null ? null : Number(v) }))
          }
        />
        <Input
          placeholder="订单号"
          style={{ width: 170 }}
          value={draft.orderNo}
          allowClear
          onChange={(e) => setDraft((prev) => ({ ...prev, orderNo: e.target.value }))}
          onPressEnter={() => applyFilters()}
        />
        <Button type="primary" onClick={() => applyFilters()}>
          查询
        </Button>
        <Button onClick={resetFilters}>重置</Button>
      </Space>

      <Typography.Text
        type="secondary"
        style={{ fontSize: 12, display: 'block', marginBottom: 12 }}
      >
        份额结算状态按受益方独立派生（待结 / 在批 / 已结 / 作废）+ 所属批次号；旧状态（兼容展示）：
        PENDING 待结算、SETTLED_OFFLINE 线下已结算（全部正数份额均已结）、VOID 已作废。
      </Typography.Text>

      <Table<ProfitSharingLedgerView>
        rowKey="id"
        size="middle"
        loading={query.isLoading}
        dataSource={items}
        columns={columns}
        scroll={{ x: 1280 }}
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
      {!embedded && <PageHeader title="记账流水" extra={actionButtons} />}
      {summaryRow}
      {embedded ? (
        mainContent
      ) : (
        <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
          {mainContent}
        </Card>
      )}

      <Drawer
        title={detail ? `记账流水详情 · ${detail.orderNo}` : '记账流水详情'}
        width={680}
        open={!!detailId}
        onClose={() => setDetailId(null)}
        destroyOnClose
      >
        {detailQuery.isLoading && <Typography.Text type="secondary">加载中…</Typography.Text>}
        {detail && (
          <>
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="订单号">{detail.orderNo}</Descriptions.Item>
              <Descriptions.Item label="订单 ID">
                <Typography.Text copyable style={{ fontSize: 12 }}>
                  {detail.orderId}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="订单来源">
                {ORDER_SOURCE_META[detail.source]?.label ?? detail.source}
              </Descriptions.Item>
              <Descriptions.Item label="收款方式">
                {detail.payeeType ? (
                  <Tag color={PAYEE_TYPE_META[detail.payeeType]?.color ?? 'default'}>
                    {PAYEE_TYPE_META[detail.payeeType]?.label ?? detail.payeeType}
                  </Tag>
                ) : (
                  '—'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="记账时间">{fmtTime(detail.recordedAt)}</Descriptions.Item>
              <Descriptions.Item label="旧状态（兼容）">
                <Tag color={LEDGER_STATUS_META[detail.status]?.color ?? 'default'}>
                  {LEDGER_STATUS_META[detail.status]?.label ?? detail.status}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="经销商份额结算">
                <ShareSettleBadge state={detail.dealerSettleState} batchNo={detail.dealerBatchNo} />
              </Descriptions.Item>
              <Descriptions.Item label="门店份额结算">
                <ShareSettleBadge state={detail.storeSettleState} batchNo={detail.storeBatchNo} />
              </Descriptions.Item>
              <Descriptions.Item label="美容师份额结算">
                <ShareSettleBadge
                  state={detail.beauticianSettleState}
                  batchNo={detail.beauticianBatchNo}
                />
              </Descriptions.Item>
              <Descriptions.Item label="算账基数">{fmtYuan(detail.calcBaseFen)}</Descriptions.Item>
              <Descriptions.Item label="手续费">
                {fmtYuan(detail.feeAmountFen ?? 0)}（费率 {bpsToPercent(detail.feeRateBps ?? 0)}，
                {detail.feeRateBps ?? 0} bps）
              </Descriptions.Item>
              <Descriptions.Item label="可分配金额">
                {fmtYuan(
                  detail.distributableBaseFen ?? detail.calcBaseFen - (detail.feeAmountFen ?? 0),
                )}
              </Descriptions.Item>
              <Descriptions.Item label="经销商比例 / 应结">
                {bpsToPercent(detail.dealerRateBps)}（{detail.dealerRateBps} bps） /{' '}
                <b>{fmtYuan(detail.dealerAmountFen)}</b>
              </Descriptions.Item>
              <Descriptions.Item label="门店比例 / 应结">
                {bpsToPercent(detail.storeRateBps)}（{detail.storeRateBps} bps） /{' '}
                <b>{fmtYuan(detail.storeAmountFen)}</b>
              </Descriptions.Item>
              <Descriptions.Item label="美容师比例 / 应结">
                {bpsToPercent(detail.beauticianRateBps ?? 0)}（{detail.beauticianRateBps ?? 0} bps）
                / <b>{fmtYuan(detail.beauticianAmountFen ?? 0)}</b>
              </Descriptions.Item>
              <Descriptions.Item label="品牌应得">
                {fmtYuan(detail.brandAmountFen)}
              </Descriptions.Item>
              <Descriptions.Item label="更新时间">{fmtTime(detail.updatedAt)}</Descriptions.Item>
              <Descriptions.Item label="经销商">
                <div>{detail.dealerName ?? '—'}</div>
                <Typography.Text type="secondary" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                  ID：{detail.dealerId ?? '—'} · 外部 ID：{detail.dealerExternalId ?? '—'}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="门店">
                <div>{detail.storeName ?? '—'}</div>
                <Typography.Text type="secondary" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                  ID：{detail.storeId ?? '—'} · 外部 ID：{detail.storeExternalId ?? '—'}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="美容师">
                <div>{detail.beauticianName ?? '—'}</div>
                <Typography.Text type="secondary" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                  外部 ID：{detail.beauticianExternalId ?? '—'}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="经销商商户 ID">
                {detail.dealerMerchantId ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="门店商户 ID">
                {detail.storeMerchantId ?? '—'}
              </Descriptions.Item>
            </Descriptions>

            <Typography.Title level={5} style={{ marginTop: 8 }}>
              结算信息
            </Typography.Title>
            <Descriptions size="small" bordered column={1} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="结算时间">
                {detail.settledAt ? fmtTime(detail.settledAt) : '未结算'}
              </Descriptions.Item>
              <Descriptions.Item label="结算人">{detail.settledBy ?? '—'}</Descriptions.Item>
              <Descriptions.Item label="结算备注">{detail.settleNote || '—'}</Descriptions.Item>
            </Descriptions>

            <Typography.Title level={5} style={{ marginTop: 8 }}>
              规则快照
            </Typography.Title>
            <RuleSnapshotView snapshot={detail.ruleSnapshot} />
          </>
        )}
      </Drawer>
    </div>
  );
}
