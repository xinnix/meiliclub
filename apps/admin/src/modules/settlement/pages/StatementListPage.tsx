import { useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  DatePicker,
  Drawer,
  Descriptions,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import type { ProfitSharingLedgerView, SettlementStatementView } from '@meiliclub/shared';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import {
  BENEFICIARY_META,
  BENEFICIARY_OPTIONS,
  LEDGER_STATUS_META,
  ORDER_SOURCE_META,
  STATEMENT_STATUS_META,
  STATEMENT_STATUS_OPTIONS,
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

interface StatementFilterState {
  beneficiaryType?: string;
  status?: string;
  periodStartFrom?: Dayjs | null;
  periodEndTo?: Dayjs | null;
}

const EMPTY_FILTERS: StatementFilterState = {
  beneficiaryType: undefined,
  status: undefined,
  periodStartFrom: null,
  periodEndTo: null,
};

function buildStatementParams(filters: StatementFilterState) {
  return {
    ...(filters.beneficiaryType ? { beneficiaryType: filters.beneficiaryType } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.periodStartFrom
      ? { periodStartFrom: filters.periodStartFrom.startOf('day').toDate().toISOString() }
      : {}),
    ...(filters.periodEndTo
      ? { periodEndTo: filters.periodEndTo.endOf('day').toDate().toISOString() }
      : {}),
  };
}

interface GenerateFormValues {
  periodStart: Dayjs;
  periodEnd: Dayjs;
  beneficiaryType?: string;
}

/** 对账单页：筛选 + 生成/刷新 + 详情（订单级流水）+ 线下结算登记 + CSV 导出 */
export function StatementListPage({ embedded: embeddedProp }: { embedded?: boolean } = {}) {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message } = App.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);

  const monthStart = useMemo(() => dayjs().startOf('month'), []);
  const nextMonthStart = useMemo(() => monthStart.add(1, 'month'), [monthStart]);

  const [draft, setDraft] = useState<StatementFilterState>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<StatementFilterState>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [exporting, setExporting] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailRow, setDetailRow] = useState<SettlementStatementView | null>(null);

  // 生成/刷新弹窗
  const [generateOpen, setGenerateOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [genForm] = Form.useForm<GenerateFormValues>();

  // 线下结算登记弹窗
  const [settleTarget, setSettleTarget] = useState<SettlementStatementView | null>(null);
  const [settleNote, setSettleNote] = useState('');
  const [settling, setSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);

  const params = useMemo(
    () => ({ page, pageSize, ...buildStatementParams(applied) }),
    [page, pageSize, applied],
  );

  const query = useQuery({
    queryKey: ['settlement', 'statements', params],
    queryFn: () => trpc.settlement.listStatements.query(params),
  });

  const detailQuery = useQuery({
    queryKey: ['settlement', 'statement', detailId],
    queryFn: () => trpc.settlement.getStatementDetail.query({ id: detailId }),
    enabled: !!detailId,
  });

  const statements = (query.data?.items ?? []) as SettlementStatementView[];
  const total: number = query.data?.total ?? 0;

  const detailStatement: SettlementStatementView | null =
    (detailQuery.data?.statement as SettlementStatementView | undefined) ?? detailRow;
  const detailItems = (detailQuery.data?.items ?? []) as ProfitSharingLedgerView[];

  const applyFilters = (next: StatementFilterState = draft) => {
    setApplied(next);
    setPage(1);
  };

  const resetFilters = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  };

  const openGenerate = () => {
    setGenerateError(null);
    genForm.resetFields();
    genForm.setFieldsValue({
      periodStart: monthStart,
      periodEnd: nextMonthStart,
      beneficiaryType: undefined,
    });
    setGenerateOpen(true);
  };

  const handleGenerate = async () => {
    let values: GenerateFormValues;
    try {
      values = await genForm.validateFields();
    } catch {
      return;
    }
    setGenerating(true);
    setGenerateError(null);
    try {
      const res = await trpc.settlement.generateStatements.mutate({
        periodStart: values.periodStart.startOf('day').toDate().toISOString(),
        periodEnd: values.periodEnd.startOf('day').toDate().toISOString(),
        ...(values.beneficiaryType ? { beneficiaryType: values.beneficiaryType } : {}),
      });
      const generated = res?.generated ?? 0;
      message.success(
        `已生成/刷新 ${generated} 张对账单（周期 ${values.periodStart.format(
          'YYYY-MM-DD',
        )} ~ ${values.periodEnd.format('YYYY-MM-DD')}，结束不含）`,
      );
      setGenerateOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['settlement'] });
    } catch (e) {
      setGenerateError(extractErrorMessage(e, '生成对账单失败'));
    } finally {
      setGenerating(false);
    }
  };

  const openSettle = (row: SettlementStatementView) => {
    setSettleTarget(row);
    setSettleNote('');
    setSettleError(null);
  };

  const handleSettle = async () => {
    if (!settleTarget) return;
    setSettling(true);
    setSettleError(null);
    try {
      const res = await trpc.settlement.settleStatement.mutate({
        statementId: settleTarget.id,
        settleNote: settleNote.trim() || null,
      });
      const settledCount = res?.settledCount ?? 0;
      message.success(`线下结算已登记，周期内批量置已结算 ${settledCount} 笔流水`);
      setSettleTarget(null);
      await queryClient.invalidateQueries({ queryKey: ['settlement'] });
    } catch (e) {
      setSettleError(extractErrorMessage(e, '登记线下结算失败'));
    } finally {
      setSettling(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await trpc.settlement.exportStatements.query(buildStatementParams(applied));
      const rows = (res?.rows ?? []) as SettlementStatementView[];
      if (rows.length === 0) {
        message.warning('当前筛选条件下没有可导出的对账单');
        return;
      }
      const headers = [
        '受益方类型',
        '受益方名称',
        '受益方Key',
        '周期开始(含)',
        '周期结束(不含)',
        '订单数',
        '汇总基数(元)',
        '应结合计(元)',
        '状态',
        '结算时间',
        '结算人',
        '结算备注',
      ];
      const csvRows = rows.map((r) => [
        BENEFICIARY_META[r.beneficiaryType]?.label ?? r.beneficiaryType,
        r.beneficiaryName,
        r.beneficiaryKey,
        fmtDate(r.periodStart),
        fmtDate(r.periodEnd),
        r.orderCount,
        fmtYuanPlain(r.totalBaseFen),
        fmtYuanPlain(r.totalAmountFen),
        STATEMENT_STATUS_META[r.status]?.label ?? r.status,
        r.settledAt ? fmtTime(r.settledAt) : '',
        r.settledBy ?? '',
        r.settleNote ?? '',
      ]);
      downloadCsv(`settlement-statements-${exportStamp()}.csv`, headers, csvRows);
      message.success(`已导出 ${rows.length} 张对账单`);
    } catch (e) {
      message.error(extractErrorMessage(e, '导出失败'));
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<ColumnType<SettlementStatementView>[]>(
    () => [
      {
        title: '受益方类型',
        dataIndex: 'beneficiaryType',
        key: 'beneficiaryType',
        width: 90,
        render: (v: string) => {
          const meta = BENEFICIARY_META[v] ?? { label: v, color: 'default' };
          return <Tag color={meta.color}>{meta.label}</Tag>;
        },
      },
      {
        title: '受益方名称',
        dataIndex: 'beneficiaryName',
        key: 'beneficiaryName',
        width: 140,
        ellipsis: true,
      },
      {
        title: '受益方 Key',
        dataIndex: 'beneficiaryKey',
        key: 'beneficiaryKey',
        width: 110,
        render: (v: string) => <Typography.Text style={{ fontSize: 12 }}>{v}</Typography.Text>,
      },
      {
        title: '周期（结束不含）',
        key: 'period',
        width: 175,
        render: (_: unknown, row) => `${fmtDate(row.periodStart)} ~ ${fmtDate(row.periodEnd)}`,
      },
      {
        title: '订单数',
        dataIndex: 'orderCount',
        key: 'orderCount',
        width: 66,
        align: 'right',
      },
      {
        title: '汇总基数',
        dataIndex: 'totalBaseFen',
        key: 'totalBaseFen',
        width: 105,
        align: 'right',
        render: (v: number) => fmtYuan(v),
      },
      {
        title: '应结合计',
        dataIndex: 'totalAmountFen',
        key: 'totalAmountFen',
        width: 105,
        align: 'right',
        render: (v: number) => <Typography.Text strong>{fmtYuan(v)}</Typography.Text>,
      },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 95,
        render: (v: string) => {
          const meta = STATEMENT_STATUS_META[v] ?? { label: v, color: 'default' };
          return <Tag color={meta.color}>{meta.label}</Tag>;
        },
      },
      {
        title: '结算信息',
        key: 'settled',
        width: 190,
        render: (_: unknown, row) => {
          if (!row.settledAt) return <Typography.Text type="secondary">—</Typography.Text>;
          return (
            <div style={{ fontSize: 12 }}>
              <div>{fmtTime(row.settledAt)}</div>
              <div>
                <Typography.Text type="secondary">结算人：</Typography.Text>
                {row.settledBy ?? '—'}
              </div>
              {row.settleNote && (
                <div>
                  <Typography.Text type="secondary">备注：</Typography.Text>
                  {row.settleNote}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: '操作',
        key: 'actions',
        fixed: 'right',
        width: 160,
        render: (_: unknown, row) => (
          <Space size={0}>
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
            {row.status === 'PENDING' && (
              <PermissionGuard permission="settlement:manage">
                <Button type="link" size="small" onClick={() => openSettle(row)}>
                  线下结算登记
                </Button>
              </PermissionGuard>
            )}
          </Space>
        ),
      },
    ],
    [],
  );

  const detailColumns = useMemo<ColumnType<ProfitSharingLedgerView>[]>(() => {
    const isDealer = detailStatement?.beneficiaryType === 'DEALER';
    const isBeautician = detailStatement?.beneficiaryType === 'BEAUTICIAN';
    const roleLabel = isDealer ? '经销商' : isBeautician ? '美容师' : '门店';
    const rateOf = (row: ProfitSharingLedgerView) =>
      isDealer ? row.dealerRateBps : isBeautician ? (row.beauticianRateBps ?? 0) : row.storeRateBps;
    const amountOf = (row: ProfitSharingLedgerView) =>
      isDealer
        ? row.dealerAmountFen
        : isBeautician
          ? (row.beauticianAmountFen ?? 0)
          : row.storeAmountFen;
    return [
      { title: '订单号', dataIndex: 'orderNo', key: 'orderNo', width: 160 },
      {
        title: '记账时间',
        dataIndex: 'recordedAt',
        key: 'recordedAt',
        width: 160,
        render: fmtTime,
      },
      {
        title: '订单来源',
        dataIndex: 'source',
        key: 'source',
        width: 100,
        render: (v: string) => ORDER_SOURCE_META[v]?.label ?? v,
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
        title: `${roleLabel}比例`,
        key: 'rate',
        width: 100,
        align: 'right',
        render: (_: unknown, row) => bpsToPercent(rateOf(row)),
      },
      {
        title: `${roleLabel}应结`,
        key: 'amount',
        width: 120,
        align: 'right',
        render: (_: unknown, row) => (
          <Typography.Text strong>{fmtYuan(amountOf(row))}</Typography.Text>
        ),
      },
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 110,
        render: (v: string) => (
          <Tag color={LEDGER_STATUS_META[v]?.color ?? 'default'}>
            {LEDGER_STATUS_META[v]?.label ?? v}
          </Tag>
        ),
      },
      {
        title: '结算信息',
        key: 'settled',
        width: 180,
        render: (_: unknown, row) =>
          row.settledAt ? (
            <div style={{ fontSize: 12 }}>
              <div>{fmtTime(row.settledAt)}</div>
              <div>{row.settledBy ?? '—'}</div>
              {row.settleNote && <div>备注：{row.settleNote}</div>}
            </div>
          ) : (
            '—'
          ),
      },
    ];
  }, [detailStatement?.beneficiaryType]);

  const actionButtons = (
    <Space wrap>
      <Button onClick={() => void handleExport()} loading={exporting}>
        导出 CSV
      </Button>
      <PermissionGuard permission="settlement:manage">
        <Button type="primary" onClick={openGenerate}>
          生成 / 刷新对账单
        </Button>
      </PermissionGuard>
    </Space>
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
            周期左闭右开；明细按有效流水实时聚合，线下结算会批量置流水已结算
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
          options={BENEFICIARY_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, beneficiaryType: v }))}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 130 }}
          value={draft.status}
          options={STATEMENT_STATUS_OPTIONS}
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
        <Button type="primary" onClick={() => applyFilters()}>
          查询
        </Button>
        <Button onClick={resetFilters}>重置</Button>
      </Space>

      <Table<SettlementStatementView>
        rowKey="id"
        size="middle"
        loading={query.isLoading}
        dataSource={statements}
        columns={columns}
        scroll={{ x: 1240 }}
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
      {embedded ? (
        mainContent
      ) : (
        <>
          <PageHeader
            title="对账单"
            subtitle="周期左闭右开；明细按有效流水实时聚合，线下结算会批量置流水已结算"
            extra={actionButtons}
          />
          <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
            {mainContent}
          </Card>
        </>
      )}

      {/* 生成 / 刷新对账单 */}
      <Modal
        title="生成 / 刷新对账单"
        open={generateOpen}
        onOk={() => void handleGenerate()}
        onCancel={() => setGenerateOpen(false)}
        confirmLoading={generating}
        okText="生成 / 刷新"
        cancelText="取消"
        width={520}
        forceRender
      >
        {generateError && (
          <Alert
            type="error"
            showIcon
            message="生成失败"
            description={generateError}
            style={{ marginBottom: 16 }}
          />
        )}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="按受益方 + 周期幂等 upsert：同一周期重复生成会刷新订单数/汇总金额，不重置已登记状态；已作废流水不计入。"
        />
        <Form form={genForm} layout="vertical">
          <Form.Item
            label="受益方类型"
            name="beneficiaryType"
            extra="留空 = 同时生成经销商、门店与美容师对账单"
          >
            <Select allowClear placeholder="全部" options={BENEFICIARY_OPTIONS} />
          </Form.Item>
          <Space size={16} style={{ width: '100%' }}>
            <Form.Item
              label="周期开始（含）"
              name="periodStart"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请选择周期开始日期' }]}
            >
              <DatePicker
                style={{ width: '100%' }}
                onChange={() => genForm.validateFields(['periodEnd']).catch(() => undefined)}
              />
            </Form.Item>
            <Form.Item
              label="周期结束（不含）"
              name="periodEnd"
              style={{ flex: 1 }}
              dependencies={['periodStart']}
              rules={[
                { required: true, message: '请选择周期结束日期' },
                {
                  validator: async (_, value: Dayjs | null | undefined) => {
                    const start = genForm.getFieldValue('periodStart') as Dayjs | null | undefined;
                    if (start && value && !value.isAfter(start, 'day')) {
                      throw new Error('周期结束必须晚于开始');
                    }
                  },
                },
              ]}
            >
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            默认当月自然月：{monthStart.format('YYYY-MM-DD')} 至{' '}
            {nextMonthStart.format('YYYY-MM-DD')}（左闭右开，即归集 {monthStart.format('YYYY-MM')}{' '}
            月）。
          </Typography.Text>
        </Form>
      </Modal>

      {/* 对账单详情 */}
      <Drawer
        title={
          detailStatement
            ? `对账单详情 · ${detailStatement.beneficiaryName} · ${fmtDate(
                detailStatement.periodStart,
              )} ~ ${fmtDate(detailStatement.periodEnd)}`
            : '对账单详情'
        }
        width={860}
        open={!!detailId}
        onClose={() => {
          setDetailId(null);
          setDetailRow(null);
        }}
        destroyOnClose
      >
        {detailStatement && (
          <>
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="受益方类型">
                <Tag color={BENEFICIARY_META[detailStatement.beneficiaryType]?.color ?? 'default'}>
                  {BENEFICIARY_META[detailStatement.beneficiaryType]?.label ??
                    detailStatement.beneficiaryType}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={STATEMENT_STATUS_META[detailStatement.status]?.color ?? 'default'}>
                  {STATEMENT_STATUS_META[detailStatement.status]?.label ?? detailStatement.status}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="受益方名称">
                {detailStatement.beneficiaryName}
              </Descriptions.Item>
              <Descriptions.Item label="受益方 Key">
                {detailStatement.beneficiaryKey}
              </Descriptions.Item>
              <Descriptions.Item label="周期（结束不含）">
                {fmtDate(detailStatement.periodStart)} ~ {fmtDate(detailStatement.periodEnd)}
              </Descriptions.Item>
              <Descriptions.Item label="订单数">{detailStatement.orderCount}</Descriptions.Item>
              <Descriptions.Item label="汇总基数">
                {fmtYuan(detailStatement.totalBaseFen)}
              </Descriptions.Item>
              <Descriptions.Item label="应结合计">
                <Typography.Text strong>{fmtYuan(detailStatement.totalAmountFen)}</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="结算时间">
                {detailStatement.settledAt ? fmtTime(detailStatement.settledAt) : '未结算'}
              </Descriptions.Item>
              <Descriptions.Item label="结算人">
                {detailStatement.settledBy ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="结算备注" span={2}>
                {detailStatement.settleNote || '—'}
              </Descriptions.Item>
            </Descriptions>

            <Typography.Title level={5}>周期内订单级流水明细</Typography.Title>
            <Table<ProfitSharingLedgerView>
              rowKey="id"
              size="small"
              loading={detailQuery.isLoading}
              dataSource={detailItems}
              columns={detailColumns}
              pagination={false}
              scroll={{ x: 950 }}
            />
          </>
        )}
      </Drawer>

      {/* 线下结算登记 */}
      <Modal
        title={`线下结算登记 · ${settleTarget?.beneficiaryName ?? ''}`}
        open={!!settleTarget}
        onOk={() => void handleSettle()}
        onCancel={() => setSettleTarget(null)}
        confirmLoading={settling}
        okText="确认登记"
        cancelText="取消"
        destroyOnClose
      >
        {settleTarget && (
          <>
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message="确认后会将本对账单周期内该受益方的待结算流水批量置为「线下已结算」，并把对账单标记为已线下结算，不可在页面撤销。"
              description={`受益方：${settleTarget.beneficiaryName}（${settleTarget.beneficiaryKey}）；周期：${fmtDate(
                settleTarget.periodStart,
              )} ~ ${fmtDate(settleTarget.periodEnd)}（结束不含）；应结合计：${fmtYuan(
                settleTarget.totalAmountFen,
              )}`}
            />
            {settleError && (
              <Alert
                type="error"
                showIcon
                message="登记失败"
                description={settleError}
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
              placeholder="例如：2026-12-20 银行转账回单 #12345，线下已与经销商核对"
              value={settleNote}
              onChange={(e) => setSettleNote(e.target.value)}
            />
          </>
        )}
      </Modal>
    </div>
  );
}
