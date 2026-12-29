import { useMemo, useState, type Key } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Image,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import type {
  ProfitSharingBatchDetail,
  ProfitSharingBatchItemView,
  ProfitSharingBatchView,
  SettlementBatchCandidateItem,
  SettlementBatchPreview,
} from '@meiliclub/shared';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { OSSUploadMultiple } from '../../../shared/components/OSSUploadMultiple';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import {
  ORDER_SOURCE_META,
  SETTLEMENT_BATCH_BENEFICIARY_META,
  SETTLEMENT_BATCH_BENEFICIARY_OPTIONS,
  SETTLEMENT_BATCH_STATUS_META,
  SETTLEMENT_BATCH_STATUS_OPTIONS,
  SETTLEMENT_METHOD_META,
} from '../constants';
import {
  bpsToPercent,
  downloadCsv,
  exportStamp,
  extractErrorMessage,
  fmtDate,
  fmtTime,
  fmtYuan,
  fmtYuanPlain,
} from '../utils';
import { useProfitSharingEngineStatus } from '../useProfitSharingEngineStatus';

interface BatchFilterState {
  beneficiaryType?: string;
  status?: string;
  keyword?: string;
  periodStartFrom?: Dayjs | null;
  periodEndTo?: Dayjs | null;
}

const EMPTY_FILTERS: BatchFilterState = {
  beneficiaryType: undefined,
  status: undefined,
  keyword: '',
  periodStartFrom: null,
  periodEndTo: null,
};

function buildBatchParams(filters: BatchFilterState) {
  return {
    ...(filters.beneficiaryType ? { beneficiaryType: filters.beneficiaryType } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.keyword?.trim() ? { keyword: filters.keyword.trim() } : {}),
    ...(filters.periodStartFrom
      ? { periodStartFrom: filters.periodStartFrom.startOf('day').toDate().toISOString() }
      : {}),
    ...(filters.periodEndTo
      ? { periodEndTo: filters.periodEndTo.endOf('day').toDate().toISOString() }
      : {}),
  };
}

function canReleaseStatus(status: string): boolean {
  return status === 'DRAFT' || status === 'INVOICED';
}

interface BatchExportRow {
  batchNo: string;
  beneficiaryType: string;
  beneficiaryKey: string;
  beneficiaryName: string;
  periodStart: string | Date | null;
  periodEnd: string | Date | null;
  orderCount: number;
  totalAmountFen: number;
  status: string;
  invoiceNo: string | null;
  invoiceAmountFen: number | null;
  invoicedAt: string | Date | null;
  settlementMethod: string | null;
  settledAt: string | Date | null;
  settledBy: string | null;
  settleNote: string | null;
  createdAt: string | Date;
}

const EXPORT_HEADERS = [
  '批次号',
  '受益方类型',
  '受益方名称',
  '受益方Key',
  '周期开始(含)',
  '周期结束(不含)',
  '订单数',
  '应结合计(元)',
  '状态',
  '发票号',
  '发票金额(元)',
  '开票日期',
  '结算方式',
  '结算时间',
  '结算人',
  '结算备注',
  '创建时间',
];

function buildExportCsvRows(rows: BatchExportRow[]): unknown[][] {
  return rows.map((r) => [
    r.batchNo,
    SETTLEMENT_BATCH_BENEFICIARY_META[r.beneficiaryType]?.label ?? r.beneficiaryType,
    r.beneficiaryName,
    r.beneficiaryKey,
    r.periodStart ? fmtDate(r.periodStart) : '',
    r.periodEnd ? fmtDate(r.periodEnd) : '',
    r.orderCount,
    fmtYuanPlain(r.totalAmountFen),
    SETTLEMENT_BATCH_STATUS_META[r.status]?.label ?? r.status,
    r.invoiceNo ?? '',
    fmtYuanPlain(r.invoiceAmountFen),
    r.invoicedAt ? fmtDate(r.invoicedAt) : '',
    r.settlementMethod
      ? (SETTLEMENT_METHOD_META[r.settlementMethod]?.label ?? r.settlementMethod)
      : '',
    r.settledAt ? fmtTime(r.settledAt) : '',
    r.settledBy ?? '',
    r.settleNote ?? '',
    fmtTime(r.createdAt),
  ]);
}

interface CreateBatchFormValues {
  beneficiaryType: string;
  beneficiaryKey: string;
  beneficiaryName?: string;
  periodStart: Dayjs;
  periodEnd: Dayjs;
  keyword?: string;
}

interface InvoiceFormValues {
  invoiceNo: string;
  invoiceAmountYuan: number;
  invoicedAt: Dayjs;
  invoiceRemark?: string;
  invoiceImageUrls?: string[];
}

function BatchStatusTag({ status }: { status: string }) {
  const meta = SETTLEMENT_BATCH_STATUS_META[status] ?? { label: status, color: 'default' };
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

function BeneficiaryTag({ type }: { type: string }) {
  const meta = SETTLEMENT_BATCH_BENEFICIARY_META[type] ?? { label: type, color: 'default' };
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

function ImageThumbnails({ urls, size = 56 }: { urls: string[]; size?: number }) {
  if (!urls.length) return <Typography.Text type="secondary">—</Typography.Text>;
  return (
    <Image.PreviewGroup>
      <Space wrap size={8}>
        {urls.map((url, index) => (
          <Image
            key={`${url}-${index}`}
            src={url}
            alt={`凭证 ${index + 1}`}
            width={size}
            height={size}
            style={{ objectFit: 'cover', borderRadius: 4 }}
          />
        ))}
      </Space>
    </Image.PreviewGroup>
  );
}

const SUMMARY_KEYS = ['DRAFT', 'INVOICED', 'EXECUTING', 'SETTLED'] as const;

/** 批量分账（结算批次）页：汇总 + 筛选列表 + 新建批次 + 详情/发票/放行/取消 + CSV 导出 */
export function SettlementBatchListPage({ embedded: embeddedProp }: { embedded?: boolean } = {}) {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message } = App.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const engine = useProfitSharingEngineStatus();
  const engineReady = engine.data?.effectiveEnabled === true;

  const monthStart = useMemo(() => dayjs().startOf('month'), []);
  const nextMonthStart = useMemo(() => monthStart.add(1, 'month'), [monthStart]);

  const [draft, setDraft] = useState<BatchFilterState>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<BatchFilterState>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [exporting, setExporting] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([]);

  // 详情
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailRow, setDetailRow] = useState<ProfitSharingBatchView | null>(null);

  // 新建批次
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm] = Form.useForm<CreateBatchFormValues>();
  const [preview, setPreview] = useState<SettlementBatchPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [selectedLedgerIds, setSelectedLedgerIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // 发票
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceTarget, setInvoiceTarget] = useState<ProfitSharingBatchView | null>(null);
  const [invoiceSaving, setInvoiceSaving] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [invoiceUploadKey, setInvoiceUploadKey] = useState(0);
  const [invoiceForm] = Form.useForm<InvoiceFormValues>();

  // 放行方式选择
  const [releaseChoice, setReleaseChoice] = useState<ProfitSharingBatchView | null>(null);

  // 线下放行
  const [offlineTarget, setOfflineTarget] = useState<ProfitSharingBatchView | null>(null);
  const [offlineNote, setOfflineNote] = useState('');
  const [offlineVoucherUrls, setOfflineVoucherUrls] = useState<string[]>([]);
  const [offlineReleasing, setOfflineReleasing] = useState(false);
  const [offlineError, setOfflineError] = useState<string | null>(null);

  // 微信分账放行（单批/多批）
  const [wxIds, setWxIds] = useState<string[]>([]);
  const [wxNote, setWxNote] = useState('');
  const [wxReleasing, setWxReleasing] = useState(false);
  const [wxError, setWxError] = useState<string | null>(null);

  // 取消批次
  const [cancelTarget, setCancelTarget] = useState<ProfitSharingBatchView | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const params = useMemo(
    () => ({ page, pageSize, ...buildBatchParams(applied) }),
    [page, pageSize, applied],
  );
  const summaryParams = useMemo(
    () => ({ page: 1, pageSize: 500, ...buildBatchParams({ ...applied, status: undefined }) }),
    [applied],
  );

  const query = useQuery({
    queryKey: ['settlement', 'batches', params],
    queryFn: () => trpc.settlement.listSettlementBatches.query(params),
  });

  const summaryQuery = useQuery({
    queryKey: ['settlement', 'batches-summary', summaryParams],
    queryFn: () => trpc.settlement.listSettlementBatches.query(summaryParams),
  });

  const detailQuery = useQuery({
    queryKey: ['settlement', 'batch', detailId],
    queryFn: () => trpc.settlement.getSettlementBatch.query({ id: detailId }),
    enabled: !!detailId,
  });

  const batches = (query.data?.items ?? []) as ProfitSharingBatchView[];
  const total: number = query.data?.total ?? 0;

  const summaryStats = useMemo(() => {
    const stats: Record<string, { count: number; amountFen: number }> = {};
    for (const key of SUMMARY_KEYS) stats[key] = { count: 0, amountFen: 0 };
    const items = (summaryQuery.data?.items ?? []) as ProfitSharingBatchView[];
    for (const item of items) {
      if (stats[item.status]) {
        stats[item.status].count += 1;
        stats[item.status].amountFen += item.totalAmountFen ?? 0;
      }
    }
    return stats;
  }, [summaryQuery.data]);

  const detail = detailQuery.data as ProfitSharingBatchDetail | undefined;
  const detailBatch: ProfitSharingBatchView | null = detail?.batch ?? detailRow;
  const detailItems = (detail?.items ?? []) as ProfitSharingBatchItemView[];

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['settlement'] });

  const applyFilters = (next: BatchFilterState = draft) => {
    setApplied(next);
    setPage(1);
    setSelectedKeys([]);
  };

  const resetFilters = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
    setSelectedKeys([]);
  };

  // ============================================
  // 新建批次
  // ============================================

  const openCreate = () => {
    setPreview(null);
    setPreviewError(null);
    setCreateError(null);
    setSelectedLedgerIds([]);
    createForm.resetFields();
    createForm.setFieldsValue({
      beneficiaryType: 'DEALER',
      beneficiaryKey: '',
      beneficiaryName: '',
      periodStart: monthStart,
      periodEnd: nextMonthStart,
      keyword: '',
    });
    setCreateOpen(true);
  };

  const handlePreview = async () => {
    let values: CreateBatchFormValues;
    try {
      values = await createForm.validateFields();
    } catch {
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    setCreateError(null);
    try {
      const res = (await trpc.settlement.previewSettlementBatchCandidates.query({
        beneficiaryType: values.beneficiaryType,
        beneficiaryKey: values.beneficiaryKey.trim(),
        periodStart: values.periodStart.startOf('day').toDate().toISOString(),
        periodEnd: values.periodEnd.startOf('day').toDate().toISOString(),
        ...(values.keyword?.trim() ? { keyword: values.keyword.trim() } : {}),
      })) as SettlementBatchPreview;
      setPreview(res);
      setSelectedLedgerIds((res.items ?? []).map((item) => item.ledgerId));
    } catch (e) {
      setPreview(null);
      setSelectedLedgerIds([]);
      setPreviewError(extractErrorMessage(e, '查询候选明细失败'));
    } finally {
      setPreviewLoading(false);
    }
  };

  const candidateItems = useMemo(
    () => (preview?.items ?? []) as SettlementBatchCandidateItem[],
    [preview],
  );

  const selectedCandidates = useMemo(() => {
    const set = new Set(selectedLedgerIds);
    return candidateItems.filter((item) => set.has(item.ledgerId));
  }, [candidateItems, selectedLedgerIds]);

  const selectedAmountFen = useMemo(
    () => selectedCandidates.reduce((sum, item) => sum + item.amountFen, 0),
    [selectedCandidates],
  );

  const handleCreate = async () => {
    if (!preview) return;
    if (selectedLedgerIds.length === 0) {
      setCreateError('请至少勾选一条候选明细');
      return;
    }
    let values: CreateBatchFormValues;
    try {
      values = await createForm.validateFields();
    } catch {
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const res = (await trpc.settlement.createSettlementBatch.mutate({
        beneficiaryType: values.beneficiaryType,
        beneficiaryKey: values.beneficiaryKey.trim(),
        ...(values.beneficiaryName?.trim()
          ? { beneficiaryName: values.beneficiaryName.trim() }
          : {}),
        periodStart: values.periodStart.startOf('day').toDate().toISOString(),
        periodEnd: values.periodEnd.startOf('day').toDate().toISOString(),
        ...(values.keyword?.trim() ? { keyword: values.keyword.trim() } : {}),
        ledgerIds: selectedLedgerIds,
      })) as ProfitSharingBatchDetail;
      message.success(`已创建结算批次 ${res?.batch?.batchNo ?? ''}`);
      setCreateOpen(false);
      setPreview(null);
      setSelectedLedgerIds([]);
      await refresh();
      if (res?.batch?.id) {
        setDetailRow(res.batch);
        setDetailId(res.batch.id);
      }
    } catch (e) {
      setCreateError(extractErrorMessage(e, '创建批次失败'));
    } finally {
      setCreating(false);
    }
  };

  // ============================================
  // 发票
  // ============================================

  const openInvoiceModal = (batch: ProfitSharingBatchView) => {
    setInvoiceTarget(batch);
    setInvoiceError(null);
    setInvoiceUploadKey((k) => k + 1);
    invoiceForm.resetFields();
    invoiceForm.setFieldsValue({
      invoiceNo: batch.invoiceNo ?? '',
      invoiceAmountYuan:
        batch.invoiceAmountFen != null ? batch.invoiceAmountFen / 100 : batch.totalAmountFen / 100,
      invoicedAt: batch.invoicedAt ? dayjs(batch.invoicedAt) : dayjs(),
      invoiceRemark: batch.invoiceRemark ?? '',
      invoiceImageUrls: batch.invoiceImageUrls ?? [],
    });
    setInvoiceOpen(true);
  };

  const handleSaveInvoice = async () => {
    if (!invoiceTarget) return;
    let values: InvoiceFormValues;
    try {
      values = await invoiceForm.validateFields();
    } catch {
      return;
    }
    setInvoiceSaving(true);
    setInvoiceError(null);
    try {
      await trpc.settlement.updateSettlementBatchInvoice.mutate({
        id: invoiceTarget.id,
        invoiceNo: values.invoiceNo.trim(),
        invoiceAmountFen: Math.round(Number(values.invoiceAmountYuan) * 100),
        invoicedAt: values.invoicedAt.startOf('day').toDate().toISOString(),
        invoiceImageUrls: values.invoiceImageUrls ?? [],
        invoiceRemark: values.invoiceRemark?.trim() || null,
      });
      message.success('发票信息已保存');
      setInvoiceOpen(false);
      await refresh();
    } catch (e) {
      setInvoiceError(extractErrorMessage(e, '保存发票失败'));
    } finally {
      setInvoiceSaving(false);
    }
  };

  // ============================================
  // 线下放行 / 微信放行 / 取消
  // ============================================

  const openOfflineModal = (batch: ProfitSharingBatchView) => {
    setOfflineTarget(batch);
    setOfflineNote('');
    setOfflineVoucherUrls([]);
    setOfflineError(null);
  };

  const handleOfflineRelease = async () => {
    if (!offlineTarget) return;
    setOfflineReleasing(true);
    setOfflineError(null);
    try {
      const res = await trpc.settlement.releaseSettlementBatch.mutate({
        id: offlineTarget.id,
        method: 'OFFLINE',
        settleNote: offlineNote.trim() || null,
        voucherImageUrls: offlineVoucherUrls.length > 0 ? offlineVoucherUrls : null,
      });
      message.success(
        `线下结算已放行，批次 ${res?.batch?.batchNo ?? offlineTarget.batchNo} 已结算（${
          res?.settledCount ?? 0
        } 笔份额）`,
      );
      setOfflineTarget(null);
      await refresh();
    } catch (e) {
      setOfflineError(extractErrorMessage(e, '线下放行失败'));
    } finally {
      setOfflineReleasing(false);
    }
  };

  const openWxModal = (ids: string[]) => {
    setWxIds(ids);
    setWxNote('');
    setWxError(null);
  };

  const handleWxRelease = async () => {
    if (wxIds.length === 0) return;
    setWxReleasing(true);
    setWxError(null);
    try {
      const res = await trpc.settlement.releaseSettlementBatches.mutate({
        ids: wxIds,
        method: 'WX_PROFIT_SHARING',
        settleNote: wxNote.trim() || null,
      });
      message.success(`已放行 ${res?.batches?.length ?? wxIds.length} 个批次进入微信分账执行`);
      setWxIds([]);
      setSelectedKeys([]);
      await refresh();
    } catch (e) {
      setWxError(extractErrorMessage(e, '微信分账放行失败'));
    } finally {
      setWxReleasing(false);
    }
  };

  const openCancelModal = (batch: ProfitSharingBatchView) => {
    setCancelTarget(batch);
    setCancelReason('');
    setCancelError(null);
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await trpc.settlement.cancelSettlementBatch.mutate({
        id: cancelTarget.id,
        reason: cancelReason.trim() || null,
      });
      message.success('批次已取消，份额明细已释放');
      setCancelTarget(null);
      await refresh();
    } catch (e) {
      setCancelError(extractErrorMessage(e, '取消批次失败'));
    } finally {
      setCancelling(false);
    }
  };

  // ============================================
  // 导出
  // ============================================

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await trpc.settlement.exportSettlementBatches.query(buildBatchParams(applied));
      const rows = (res?.rows ?? []) as BatchExportRow[];
      if (rows.length === 0) {
        message.warning('当前筛选条件下没有可导出的批次');
        return;
      }
      downloadCsv(
        `settlement-batches-${exportStamp()}.csv`,
        EXPORT_HEADERS,
        buildExportCsvRows(rows),
      );
      message.success(`已导出 ${rows.length} 个批次`);
    } catch (e) {
      message.error(extractErrorMessage(e, '导出失败'));
    } finally {
      setExporting(false);
    }
  };

  const handleRowExport = async (row: ProfitSharingBatchView) => {
    try {
      const res = await trpc.settlement.exportSettlementBatches.query({
        keyword: row.batchNo,
      });
      const rows = (res?.rows ?? []) as BatchExportRow[];
      const matched = rows.filter((r) => r.batchNo === row.batchNo);
      if (matched.length === 0) {
        message.warning('没有可导出的批次');
        return;
      }
      downloadCsv(
        `settlement-batch-${row.batchNo}-${exportStamp()}.csv`,
        EXPORT_HEADERS,
        buildExportCsvRows(matched),
      );
      message.success(`已导出批次 ${row.batchNo}`);
    } catch (e) {
      message.error(extractErrorMessage(e, '导出失败'));
    }
  };

  // ============================================
  // 列定义
  // ============================================

  const columns = useMemo<ColumnType<ProfitSharingBatchView>[]>(
    () => [
      {
        title: '批次号',
        dataIndex: 'batchNo',
        key: 'batchNo',
        width: 160,
        fixed: 'left',
        render: (v: string) => <Typography.Text copyable>{v}</Typography.Text>,
      },
      {
        title: '受益方',
        key: 'beneficiary',
        width: 170,
        render: (_: unknown, row) => (
          <div>
            <div>
              <BeneficiaryTag type={row.beneficiaryType} /> {row.beneficiaryName}
            </div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Key：{row.beneficiaryKey}
            </Typography.Text>
          </div>
        ),
      },
      {
        title: '周期（结束不含）',
        key: 'period',
        width: 175,
        render: (_: unknown, row) =>
          row.periodStart && row.periodEnd
            ? `${fmtDate(row.periodStart)} ~ ${fmtDate(row.periodEnd)}`
            : '—',
      },
      {
        title: '订单数',
        dataIndex: 'orderCount',
        key: 'orderCount',
        width: 70,
        align: 'right',
      },
      {
        title: '应结合计',
        dataIndex: 'totalAmountFen',
        key: 'totalAmountFen',
        width: 110,
        align: 'right',
        render: (v: number) => <Typography.Text strong>{fmtYuan(v)}</Typography.Text>,
      },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 95,
        render: (v: string) => <BatchStatusTag status={v} />,
      },
      {
        title: '发票',
        key: 'invoice',
        width: 180,
        render: (_: unknown, row) => {
          if (!row.invoiceNo) return <Tag>未登记</Tag>;
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ fontSize: 12 }}>
                <div>{row.invoiceNo}</div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {row.invoiceAmountFen != null ? fmtYuan(row.invoiceAmountFen) : ''}
                </Typography.Text>
              </div>
              {row.invoiceImageUrls?.length > 0 && (
                <Image
                  src={row.invoiceImageUrls[0]}
                  alt="发票图片"
                  width={32}
                  height={32}
                  style={{ objectFit: 'cover', borderRadius: 4 }}
                />
              )}
            </div>
          );
        },
      },
      {
        title: '结算方式',
        dataIndex: 'settlementMethod',
        key: 'settlementMethod',
        width: 100,
        render: (v: string | null) => {
          if (!v) return <Typography.Text type="secondary">—</Typography.Text>;
          const meta = SETTLEMENT_METHOD_META[v] ?? { label: v, color: 'default' };
          return <Tag color={meta.color}>{meta.label}</Tag>;
        },
      },
      {
        title: '创建 / 结算信息',
        key: 'timeline',
        width: 200,
        render: (_: unknown, row) => (
          <div style={{ fontSize: 12 }}>
            <div>
              <Typography.Text type="secondary">创建：</Typography.Text>
              {fmtTime(row.createdAt)}
              {row.createdByName ? ` · ${row.createdByName}` : ''}
            </div>
            {row.settledAt && (
              <div>
                <Typography.Text type="secondary">结算：</Typography.Text>
                {fmtTime(row.settledAt)}
                {row.settledBy ? ` · ${row.settledBy}` : ''}
              </div>
            )}
          </div>
        ),
      },
      {
        title: '操作',
        key: 'actions',
        fixed: 'right',
        width: 230,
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
              {canReleaseStatus(row.status) && (
                <Button type="link" size="small" onClick={() => setReleaseChoice(row)}>
                  放行
                </Button>
              )}
              {canReleaseStatus(row.status) && (
                <Button type="link" size="small" danger onClick={() => openCancelModal(row)}>
                  取消
                </Button>
              )}
            </PermissionGuard>
            <Button type="link" size="small" onClick={() => void handleRowExport(row)}>
              导出
            </Button>
          </Space>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const detailColumns = useMemo<ColumnType<ProfitSharingBatchItemView>[]>(
    () => [
      {
        title: '订单号',
        dataIndex: 'orderNo',
        key: 'orderNo',
        width: 160,
        render: (v: string | null) => v ?? '—',
      },
      {
        title: '订单来源',
        dataIndex: 'source',
        key: 'source',
        width: 100,
        render: (v: string | null) => (v ? (ORDER_SOURCE_META[v]?.label ?? v) : '—'),
      },
      {
        title: '记账时间',
        dataIndex: 'recordedAt',
        key: 'recordedAt',
        width: 160,
        render: (v: string | null) => fmtTime(v),
      },
      {
        title: '算账基数',
        dataIndex: 'calcBaseFen',
        key: 'calcBaseFen',
        width: 110,
        align: 'right',
        render: (v: number | null) => fmtYuan(v),
      },
      {
        title: '手续费 / 可分配',
        key: 'fee',
        width: 130,
        align: 'right',
        render: (_: unknown, row) => {
          const feeAmountFen = row.feeAmountFen ?? 0;
          const feeRateBps = row.feeRateBps ?? 0;
          const distributableBaseFen =
            row.distributableBaseFen ??
            (row.calcBaseFen != null ? row.calcBaseFen - feeAmountFen : null);
          return (
            <div>
              <div>{fmtYuan(feeAmountFen)}</div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {bpsToPercent(feeRateBps)}
                {distributableBaseFen != null && ` · 可分配 ${fmtYuan(distributableBaseFen)}`}
              </Typography.Text>
            </div>
          );
        },
      },
      {
        title: '本受益方金额',
        dataIndex: 'amountFen',
        key: 'amountFen',
        width: 120,
        align: 'right',
        render: (v: number) => <Typography.Text strong>{fmtYuan(v)}</Typography.Text>,
      },
    ],
    [],
  );

  const candidateColumns = useMemo<ColumnType<SettlementBatchCandidateItem>[]>(
    () => [
      {
        title: '订单号',
        dataIndex: 'orderNo',
        key: 'orderNo',
        width: 160,
      },
      {
        title: '订单来源',
        dataIndex: 'source',
        key: 'source',
        width: 100,
        render: (v: string) => ORDER_SOURCE_META[v]?.label ?? v,
      },
      {
        title: '记账时间',
        dataIndex: 'recordedAt',
        key: 'recordedAt',
        width: 160,
        render: (v: string) => fmtTime(v),
      },
      {
        title: '算账基数',
        dataIndex: 'calcBaseFen',
        key: 'calcBaseFen',
        width: 110,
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
        title: '本受益方金额',
        dataIndex: 'amountFen',
        key: 'amountFen',
        width: 120,
        align: 'right',
        render: (v: number) => <Typography.Text strong>{fmtYuan(v)}</Typography.Text>,
      },
    ],
    [],
  );

  const actionButtons = (
    <Space wrap>
      <Button onClick={() => void handleExport()} loading={exporting}>
        导出 CSV
      </Button>
      <PermissionGuard permission="settlement:manage">
        <Button
          disabled={selectedKeys.length === 0}
          onClick={() => openWxModal(selectedKeys.map(String))}
        >
          微信分账放行（已选 {selectedKeys.length}）
        </Button>
      </PermissionGuard>
      <PermissionGuard permission="settlement:manage">
        <Button type="primary" onClick={openCreate}>
          新建批次
        </Button>
      </PermissionGuard>
    </Space>
  );

  const summaryRow = (
    <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
      {SUMMARY_KEYS.map((key) => {
        const meta = SETTLEMENT_BATCH_STATUS_META[key];
        const stat = summaryStats[key] ?? { count: 0, amountFen: 0 };
        return (
          <Col flex="1 1 200px" key={key}>
            <Card size="small">
              <Statistic
                title={meta?.label ?? key}
                value={stat.count}
                suffix="批"
                valueStyle={
                  stat.count > 0
                    ? {
                        color:
                          key === 'DRAFT'
                            ? '#d48806'
                            : key === 'INVOICED'
                              ? '#1677ff'
                              : key === 'SETTLED'
                                ? '#389e0d'
                                : undefined,
                      }
                    : undefined
                }
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                金额 {fmtYuan(stat.amountFen)}
              </Typography.Text>
            </Card>
          </Col>
        );
      })}
    </Row>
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
            批次 = 一个受益方 + 一组流水份额明细；周期左闭右开；待开票 → 登记发票 →
            放行（线下打款登记 / 微信分账）
          </Typography.Text>
          {actionButtons}
        </div>
      )}

      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          allowClear
          placeholder="受益方类型"
          style={{ width: 130 }}
          value={draft.beneficiaryType}
          options={SETTLEMENT_BATCH_BENEFICIARY_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, beneficiaryType: v }))}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 130 }}
          value={draft.status}
          options={SETTLEMENT_BATCH_STATUS_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, status: v }))}
        />
        <DatePicker
          placeholder="周期开始 ≥"
          value={draft.periodStartFrom ?? null}
          onChange={(v) => setDraft((prev) => ({ ...prev, periodStartFrom: v }))}
        />
        <DatePicker
          placeholder="周期结束 ≤"
          value={draft.periodEndTo ?? null}
          onChange={(v) => setDraft((prev) => ({ ...prev, periodEndTo: v }))}
        />
        <Input
          placeholder="批次号 / 受益方名称"
          style={{ width: 180 }}
          allowClear
          value={draft.keyword}
          onChange={(e) => setDraft((prev) => ({ ...prev, keyword: e.target.value }))}
          onPressEnter={() => applyFilters()}
        />
        <Button type="primary" onClick={() => applyFilters()}>
          查询
        </Button>
        <Button onClick={resetFilters}>重置</Button>
      </Space>

      <Table<ProfitSharingBatchView>
        rowKey="id"
        size="middle"
        loading={query.isLoading}
        dataSource={batches}
        columns={columns}
        scroll={{ x: 1450 }}
        rowSelection={{
          selectedRowKeys: selectedKeys,
          onChange: (keys) => setSelectedKeys(keys),
          getCheckboxProps: (row) => ({
            disabled: !canReleaseStatus(row.status) || row.beneficiaryType === 'BEAUTICIAN',
          }),
        }}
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
          title="批量分账"
          subtitle="按受益方生成结算批次：登记发票 → 线下打款登记 / 微信分账放行；周期左闭右开"
          extra={actionButtons}
        />
      )}
      {summaryRow}
      {embedded ? (
        mainContent
      ) : (
        <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
          {mainContent}
        </Card>
      )}

      {/* 新建批次 */}
      <Drawer
        title="新建批次"
        width={880}
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        forceRender
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography.Text type="secondary">
              已选 {selectedCandidates.length} 笔 · 合计 {fmtYuan(selectedAmountFen)}
            </Typography.Text>
            <Space>
              <Button onClick={() => setCreateOpen(false)}>关闭</Button>
              <PermissionGuard permission="settlement:manage">
                <Button
                  type="primary"
                  loading={creating}
                  disabled={!preview || selectedLedgerIds.length === 0}
                  onClick={() => void handleCreate()}
                >
                  创建批次
                </Button>
              </PermissionGuard>
            </Space>
          </div>
        }
      >
        {createError && (
          <Alert
            type="error"
            showIcon
            message="创建批次失败"
            description={createError}
            style={{ marginBottom: 16 }}
          />
        )}
        <Form form={createForm} layout="vertical">
          <Space size={16} style={{ width: '100%' }} wrap>
            <Form.Item
              label="受益方类型"
              name="beneficiaryType"
              style={{ width: 160 }}
              rules={[{ required: true, message: '请选择受益方类型' }]}
            >
              <Select
                options={SETTLEMENT_BATCH_BENEFICIARY_OPTIONS}
                onChange={() => {
                  setPreview(null);
                  setSelectedLedgerIds([]);
                }}
              />
            </Form.Item>
            <Form.Item
              label="受益方 Key"
              name="beneficiaryKey"
              style={{ width: 220 }}
              extra="经销商/美容师填数字外部 ID；门店填 storeId 或数字外部 ID"
              rules={[{ required: true, message: '请输入受益方 Key' }]}
            >
              <Input
                placeholder="例如 88 / store-1"
                onChange={() => {
                  setPreview(null);
                  setSelectedLedgerIds([]);
                }}
              />
            </Form.Item>
            <Form.Item
              label="受益方名称（选填）"
              name="beneficiaryName"
              style={{ width: 200 }}
              extra="留空按 Key 自动解析名称"
            >
              <Input placeholder="例如 华东经销商" />
            </Form.Item>
          </Space>
          <Space size={16} style={{ width: '100%' }} wrap>
            <Form.Item
              label="周期开始（含）"
              name="periodStart"
              rules={[{ required: true, message: '请选择周期开始日期' }]}
              style={{ width: 200 }}
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              label="周期结束（不含）"
              name="periodEnd"
              dependencies={['periodStart']}
              style={{ width: 200 }}
              rules={[
                { required: true, message: '请选择周期结束日期' },
                {
                  validator: async (_, value: Dayjs | null | undefined) => {
                    const start = createForm.getFieldValue('periodStart') as
                      | Dayjs
                      | null
                      | undefined;
                    if (start && value && !value.isAfter(start, 'day')) {
                      throw new Error('周期结束必须晚于开始');
                    }
                  },
                },
              ]}
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="订单号关键词（选填）" name="keyword" style={{ width: 220 }}>
              <Input placeholder="按订单号模糊筛选" allowClear />
            </Form.Item>
            <Form.Item label=" " style={{ marginBottom: 16 }}>
              <Button type="primary" loading={previewLoading} onClick={() => void handlePreview()}>
                查询候选明细
              </Button>
            </Form.Item>
          </Space>
        </Form>

        {previewError && (
          <Alert
            type="error"
            showIcon
            message="查询候选明细失败"
            description={previewError}
            style={{ marginBottom: 16 }}
          />
        )}

        {preview && (
          <>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message={`受益方：${preview.beneficiaryName}（${preview.beneficiaryKey}）；候选 ${
                preview.orderCount
              } 笔，合计 ${fmtYuan(preview.totalAmountFen)}`}
            />
            {candidateItems.length === 0 ? (
              <Alert
                type="warning"
                showIcon
                message="暂无可入批的结算明细"
                description="请检查受益方 Key、周期范围或关键词；已被未取消批次占用的份额不会出现在候选中。"
              />
            ) : (
              <Table<SettlementBatchCandidateItem>
                rowKey="ledgerId"
                size="small"
                dataSource={candidateItems}
                columns={candidateColumns}
                pagination={false}
                scroll={{ y: 320, x: 760 }}
                rowSelection={{
                  selectedRowKeys: selectedLedgerIds,
                  onChange: (keys) => setSelectedLedgerIds(keys.map(String)),
                }}
              />
            )}
          </>
        )}
      </Drawer>

      {/* 批次详情 */}
      <Drawer
        title={detailBatch ? `批次详情 · ${detailBatch.batchNo}` : '批次详情'}
        width={920}
        open={!!detailId}
        onClose={() => {
          setDetailId(null);
          setDetailRow(null);
        }}
        destroyOnClose
      >
        {detailQuery.isLoading && !detailBatch && (
          <Typography.Text type="secondary">加载中…</Typography.Text>
        )}
        {detailBatch && (
          <>
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="批次号">{detailBatch.batchNo}</Descriptions.Item>
              <Descriptions.Item label="状态">
                <BatchStatusTag status={detailBatch.status} />
              </Descriptions.Item>
              <Descriptions.Item label="受益方">
                <BeneficiaryTag type={detailBatch.beneficiaryType} /> {detailBatch.beneficiaryName}
              </Descriptions.Item>
              <Descriptions.Item label="受益方 Key">{detailBatch.beneficiaryKey}</Descriptions.Item>
              <Descriptions.Item label="周期（结束不含）">
                {detailBatch.periodStart && detailBatch.periodEnd
                  ? `${fmtDate(detailBatch.periodStart)} ~ ${fmtDate(detailBatch.periodEnd)}`
                  : '—'}
              </Descriptions.Item>
              <Descriptions.Item label="订单数">{detailBatch.orderCount}</Descriptions.Item>
              <Descriptions.Item label="应结合计">
                <Typography.Text strong>{fmtYuan(detailBatch.totalAmountFen)}</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="创建人 / 时间">
                {detailBatch.createdByName ?? '—'} · {fmtTime(detailBatch.createdAt)}
              </Descriptions.Item>
              <Descriptions.Item label="结算方式">
                {detailBatch.settlementMethod ? (
                  <Tag
                    color={SETTLEMENT_METHOD_META[detailBatch.settlementMethod]?.color ?? 'default'}
                  >
                    {SETTLEMENT_METHOD_META[detailBatch.settlementMethod]?.label ??
                      detailBatch.settlementMethod}
                  </Tag>
                ) : (
                  '—'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="结算人 / 时间">
                {detailBatch.settledAt
                  ? `${detailBatch.settledBy ?? '—'} · ${fmtTime(detailBatch.settledAt)}`
                  : '未结算'}
              </Descriptions.Item>
              <Descriptions.Item label="结算备注" span={2}>
                {detailBatch.settleNote || '—'}
              </Descriptions.Item>
              <Descriptions.Item label="打款凭证" span={2}>
                <ImageThumbnails urls={detailBatch.voucherImageUrls ?? []} />
              </Descriptions.Item>
            </Descriptions>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <Typography.Title level={5} style={{ margin: 0 }}>
                发票信息
              </Typography.Title>
              {(detailBatch.status === 'DRAFT' || detailBatch.status === 'INVOICED') && (
                <PermissionGuard permission="settlement:manage">
                  <Button size="small" onClick={() => openInvoiceModal(detailBatch)}>
                    {detailBatch.invoiceNo ? '修改发票' : '补录发票'}
                  </Button>
                </PermissionGuard>
              )}
            </div>
            {detailBatch.invoiceNo ? (
              <Descriptions size="small" bordered column={2} style={{ marginBottom: 16 }}>
                <Descriptions.Item label="发票号">{detailBatch.invoiceNo}</Descriptions.Item>
                <Descriptions.Item label="开票日期">
                  {fmtDate(detailBatch.invoicedAt)}
                </Descriptions.Item>
                <Descriptions.Item label="价税合计">
                  {fmtYuan(detailBatch.invoiceAmountFen)}
                </Descriptions.Item>
                <Descriptions.Item label="登记人 / 时间">
                  {detailBatch.invoicedByName ?? '—'} · {fmtTime(detailBatch.invoicedAtSubmit)}
                </Descriptions.Item>
                <Descriptions.Item label="发票备注" span={2}>
                  {detailBatch.invoiceRemark || '—'}
                </Descriptions.Item>
                <Descriptions.Item label="发票图片" span={2}>
                  <ImageThumbnails urls={detailBatch.invoiceImageUrls ?? []} size={72} />
                </Descriptions.Item>
              </Descriptions>
            ) : (
              <Alert
                type={detailBatch.beneficiaryType === 'BEAUTICIAN' ? 'info' : 'warning'}
                showIcon
                style={{ marginBottom: 16 }}
                message={
                  detailBatch.beneficiaryType === 'BEAUTICIAN'
                    ? '未登记发票（美容师批次可不强制发票，可直接线下放行）'
                    : '未登记发票，非美容师批次放行前须先补录发票'
                }
              />
            )}

            <Typography.Title level={5}>操作</Typography.Title>
            <Alert
              type={engineReady ? 'success' : 'warning'}
              showIcon
              style={{ marginBottom: 12 }}
              message={
                engine.data
                  ? `微信真实分账引擎：${
                      engineReady ? '已开启' : '未开启'
                    }（WX_PAY_MODE=${engine.data.wxPayMode}，partner 模式：${
                      engine.data.partnerMode ? '是' : '否'
                    }）`
                  : '正在加载微信真实分账引擎状态…'
              }
              description="微信分账放行需同一订单全部应结份额一起放行，含美容师份额的订单不支持微信分账；美容师批次请走线下结算。"
            />
            <Space wrap style={{ marginBottom: 16 }}>
              {canReleaseStatus(detailBatch.status) ? (
                <PermissionGuard permission="settlement:manage">
                  <Button type="primary" onClick={() => openOfflineModal(detailBatch)}>
                    线下结算登记放行
                  </Button>
                  <Button
                    disabled={detailBatch.beneficiaryType === 'BEAUTICIAN'}
                    onClick={() => openWxModal([detailBatch.id])}
                  >
                    微信分账放行
                  </Button>
                  <Button danger onClick={() => openCancelModal(detailBatch)}>
                    取消批次
                  </Button>
                </PermissionGuard>
              ) : (
                <Typography.Text type="secondary">
                  当前状态 {detailBatch.status} 无可执行操作
                </Typography.Text>
              )}
              <Button onClick={() => void handleRowExport(detailBatch)}>导出 CSV</Button>
            </Space>

            <Typography.Title level={5}>批次明细</Typography.Title>
            <Table<ProfitSharingBatchItemView>
              rowKey="id"
              size="small"
              loading={detailQuery.isLoading}
              dataSource={detailItems}
              columns={detailColumns}
              pagination={false}
              scroll={{ x: 700 }}
            />
          </>
        )}
      </Drawer>

      {/* 发票补录 / 修改 */}
      <Modal
        title={
          invoiceTarget?.invoiceNo
            ? `修改发票 · ${invoiceTarget.batchNo}`
            : `补录发票 · ${invoiceTarget?.batchNo ?? ''}`
        }
        open={invoiceOpen}
        onOk={() => void handleSaveInvoice()}
        onCancel={() => setInvoiceOpen(false)}
        confirmLoading={invoiceSaving}
        okText="保存"
        cancelText="取消"
        width={640}
        forceRender
        destroyOnClose={false}
      >
        {invoiceError && (
          <Alert
            type="error"
            showIcon
            message="保存发票失败"
            description={invoiceError}
            style={{ marginBottom: 16 }}
          />
        )}
        <Form form={invoiceForm} layout="vertical">
          <Space size={16} style={{ width: '100%' }}>
            <Form.Item
              label="发票号"
              name="invoiceNo"
              style={{ width: 240 }}
              rules={[{ required: true, message: '请输入发票号' }]}
            >
              <Input placeholder="发票号码" />
            </Form.Item>
            <Form.Item
              label="价税合计（元）"
              name="invoiceAmountYuan"
              style={{ width: 180 }}
              rules={[{ required: true, message: '请输入发票金额' }]}
            >
              <InputNumber min={0.01} precision={2} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              label="开票日期"
              name="invoicedAt"
              style={{ width: 170 }}
              rules={[{ required: true, message: '请选择开票日期' }]}
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item label="备注（选填）" name="invoiceRemark">
            <Input.TextArea rows={2} maxLength={500} showCount placeholder="发票备注" />
          </Form.Item>
          <Form.Item
            label="发票图片（1–5 张）"
            name="invoiceImageUrls"
            rules={[
              {
                validator: async (_, value: string[] | undefined) => {
                  if (!value || value.length === 0) throw new Error('至少上传 1 张发票图片');
                  if (value.length > 5) throw new Error('最多上传 5 张发票图片');
                },
              },
            ]}
          >
            <OSSUploadMultiple
              key={invoiceUploadKey}
              type="merchant_gallery"
              maxCount={5}
              accept="image/jpeg,image/png,image/webp"
            />
          </Form.Item>
        </Form>
      </Modal>

      {/* 放行方式选择 */}
      <Modal
        title={`放行批次 · ${releaseChoice?.batchNo ?? ''}`}
        open={!!releaseChoice}
        onCancel={() => setReleaseChoice(null)}
        footer={null}
        destroyOnClose
      >
        {releaseChoice && (
          <>
            {releaseChoice.beneficiaryType !== 'BEAUTICIAN' && !releaseChoice.invoiceNo && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 16 }}
                message="该批次尚未登记发票，请先到详情补录发票后再放行"
              />
            )}
            {releaseChoice.beneficiaryType === 'BEAUTICIAN' && (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
                message="美容师批次不支持微信分账，请走线下结算登记"
              />
            )}
            <Space direction="vertical" style={{ width: '100%' }}>
              <Button
                type="primary"
                block
                onClick={() => {
                  const target = releaseChoice;
                  setReleaseChoice(null);
                  openOfflineModal(target);
                }}
              >
                线下打款登记放行
              </Button>
              <Button
                block
                disabled={releaseChoice.beneficiaryType === 'BEAUTICIAN'}
                onClick={() => {
                  const target = releaseChoice;
                  setReleaseChoice(null);
                  openWxModal([target.id]);
                }}
              >
                微信分账放行
              </Button>
            </Space>
          </>
        )}
      </Modal>

      {/* 线下结算登记放行 */}
      <Modal
        title={`线下结算登记放行 · ${offlineTarget?.batchNo ?? ''}`}
        open={!!offlineTarget}
        onOk={() => void handleOfflineRelease()}
        onCancel={() => setOfflineTarget(null)}
        confirmLoading={offlineReleasing}
        okText="确认放行"
        cancelText="取消"
        width={560}
        destroyOnClose
      >
        {offlineTarget && (
          <>
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message="确认后批次将置为「已结算」，对应份额标记已结且不可在页面撤销。"
              description={`受益方：${offlineTarget.beneficiaryName}（${offlineTarget.beneficiaryKey}）；订单数：${
                offlineTarget.orderCount
              }；应结合计：${fmtYuan(offlineTarget.totalAmountFen)}`}
            />
            {offlineError && (
              <Alert
                type="error"
                showIcon
                message="线下放行失败"
                description={offlineError}
                style={{ marginBottom: 16 }}
              />
            )}
            <Typography.Paragraph style={{ marginBottom: 8 }}>
              线下结算备注（选填）
            </Typography.Paragraph>
            <Input.TextArea
              rows={3}
              maxLength={500}
              showCount
              placeholder="例如：2026-12-20 银行转账回单 #12345"
              value={offlineNote}
              onChange={(e) => setOfflineNote(e.target.value)}
              style={{ marginBottom: 16 }}
            />
            <Typography.Paragraph style={{ marginBottom: 8 }}>
              打款凭证图片（选填，最多 5 张）
            </Typography.Paragraph>
            <OSSUploadMultiple
              value={offlineVoucherUrls}
              onChange={setOfflineVoucherUrls}
              type="merchant_gallery"
              maxCount={5}
              accept="image/jpeg,image/png,image/webp"
            />
          </>
        )}
      </Modal>

      {/* 微信分账放行（单批/多批） */}
      <Modal
        title={`微信分账放行 · 已选 ${wxIds.length} 个批次`}
        open={wxIds.length > 0}
        onOk={() => void handleWxRelease()}
        onCancel={() => setWxIds([])}
        confirmLoading={wxReleasing}
        okText="确认放行"
        cancelText="取消"
        okButtonProps={{ disabled: !engineReady }}
        width={560}
        destroyOnClose
      >
        <Alert
          type={engineReady ? 'success' : 'error'}
          showIcon
          style={{ marginBottom: 16 }}
          message={
            engine.data
              ? `微信真实分账引擎：${engineReady ? '已开启' : '未开启'}（WX_PAY_MODE=${
                  engine.data.wxPayMode
                }，partner 模式：${engine.data.partnerMode ? '是' : '否'}）`
              : '正在加载引擎状态…'
          }
          description={
            engineReady
              ? undefined
              : '微信真实分账引擎未开启（需开启 PROFIT_SHARING_ENABLED 且 WX_PAY_MODE=partner），请先在平台参数开启后再放行'
          }
        />
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="同一订单全部应结份额需一起放行；含美容师份额的订单不支持微信分账"
          description="请勾选覆盖同一订单全部受益方份额的批次（可多选批次一起放行）；美容师批次请走线下结算。"
        />
        {wxError && (
          <Alert
            type="error"
            showIcon
            message="微信分账放行失败"
            description={wxError}
            style={{ marginBottom: 16 }}
          />
        )}
        <Typography.Paragraph style={{ marginBottom: 8 }}>放行备注（选填）</Typography.Paragraph>
        <Input.TextArea
          rows={2}
          maxLength={500}
          showCount
          placeholder="例如：发票已收到，微信分账放行"
          value={wxNote}
          onChange={(e) => setWxNote(e.target.value)}
        />
      </Modal>

      {/* 取消批次 */}
      <Modal
        title={`取消批次 · ${cancelTarget?.batchNo ?? ''}`}
        open={!!cancelTarget}
        onOk={() => void handleCancel()}
        onCancel={() => setCancelTarget(null)}
        confirmLoading={cancelling}
        okText="确认取消批次"
        okButtonProps={{ danger: true }}
        cancelText="返回"
        width={520}
        destroyOnClose
      >
        {cancelTarget && (
          <>
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message="取消后批次不可恢复，批次内份额明细将被释放并回到待结状态。"
              description={`批次 ${cancelTarget.batchNo} · ${cancelTarget.beneficiaryName} · ${fmtYuan(
                cancelTarget.totalAmountFen,
              )}`}
            />
            {cancelError && (
              <Alert
                type="error"
                showIcon
                message="取消批次失败"
                description={cancelError}
                style={{ marginBottom: 16 }}
              />
            )}
            <Typography.Paragraph style={{ marginBottom: 8 }}>
              取消原因（选填）
            </Typography.Paragraph>
            <Input.TextArea
              rows={3}
              maxLength={500}
              showCount
              placeholder="例如：受益方要求重新合并周期"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </>
        )}
      </Modal>
    </div>
  );
}
