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
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import type { ProfitSharingBillView } from '@meiliclub/shared';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import {
  PROFIT_SHARING_BILL_STATUS_META,
  PROFIT_SHARING_BILL_STATUS_OPTIONS,
  PROFIT_SHARING_BILL_TYPE_META,
  PROFIT_SHARING_BILL_TYPE_OPTIONS,
} from '../constants';
import { extractErrorMessage, fmtTime, fmtYuan, shortSha256 } from '../utils';
import { ProfitSharingEngineStatusCard } from '../components/ProfitSharingEngineStatusCard';
import { useProfitSharingEngineStatus } from '../useProfitSharingEngineStatus';

interface BillFilterState {
  range: [Dayjs, Dayjs] | null;
  status?: string;
  billType?: string;
}

const EMPTY_FILTERS: BillFilterState = { range: null, status: undefined, billType: undefined };

function buildBillParams(filters: BillFilterState) {
  return {
    ...(filters.range
      ? {
          billDateFrom: filters.range[0].format('YYYY-MM-DD'),
          billDateTo: filters.range[1].format('YYYY-MM-DD'),
        }
      : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.billType ? { billType: filters.billType } : {}),
  };
}

function statusTag(status: string) {
  const meta = PROFIT_SHARING_BILL_STATUS_META[status] ?? { label: status, color: 'default' };
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

const DIFF_FIELD_LABELS: Record<string, string> = {
  detailCount: '明细笔数',
  amountFen: '金额',
};

const AMOUNT_DIFF_FIELDS = new Set(['amountFen']);

interface BillDifference {
  field: string;
  local: number | null;
  bill: number | null;
  diff: number | null;
}

interface BillSummary {
  billDate?: string;
  local?: {
    finishedCount?: number;
    receiverAmountFen?: number;
    orderAmountFen?: number;
  };
  bill?: {
    parsed?: boolean;
    detailCount?: number;
    amountFen?: number;
    parseError?: string | null;
  };
  differences?: BillDifference[];
  [key: string]: unknown;
}

/** 对账汇总可读化：本地 vs 账单 + 差异表；未知字段回退 JSON */
function BillSummaryView({ summary }: { summary: unknown }) {
  if (summary == null) return <Typography.Text type="secondary">暂无对账汇总</Typography.Text>;
  if (typeof summary !== 'object' || Array.isArray(summary)) {
    return <RawJson value={summary} />;
  }
  const snap = summary as BillSummary;
  const knownKeys = new Set(['billDate', 'local', 'bill', 'differences']);
  const extra = Object.fromEntries(Object.entries(snap).filter(([k]) => !knownKeys.has(k)));
  const differences = Array.isArray(snap.differences) ? snap.differences : [];
  const local = snap.local ?? {};
  const bill = snap.bill ?? {};

  const renderNumber = (field: string, value: number | null | undefined) => {
    if (value == null) return '—';
    return AMOUNT_DIFF_FIELDS.has(field) ? `${fmtYuan(value)}（${value} 分）` : value;
  };

  return (
    <div style={{ fontSize: 13 }}>
      <Descriptions size="small" bordered column={1} style={{ marginBottom: 12 }}>
        <Descriptions.Item label="账单日期">{snap.billDate ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="本地已完成分账">
          终态 {local.finishedCount ?? 0} 笔 · 接收方分账 {fmtYuan(local.receiverAmountFen ?? 0)} ·
          订单金额 {fmtYuan(local.orderAmountFen ?? 0)}
        </Descriptions.Item>
        <Descriptions.Item label="账单解析">
          {bill.parsed ? (
            <Tag color="green">解析成功</Tag>
          ) : (
            <Tag color="orange">解析失败（已降级）</Tag>
          )}
          {bill.detailCount != null && ` 明细 ${bill.detailCount} 笔`}
          {bill.amountFen != null && ` · 金额 ${fmtYuan(bill.amountFen)}`}
        </Descriptions.Item>
        {bill.parseError && (
          <Descriptions.Item label="解析错误">
            <Typography.Text type="danger">{bill.parseError}</Typography.Text>
          </Descriptions.Item>
        )}
      </Descriptions>

      <Typography.Title level={5} style={{ marginTop: 4 }}>
        对账差异（{differences.length} 项）
      </Typography.Title>
      {differences.length === 0 ? (
        <Typography.Text type="secondary">无差异</Typography.Text>
      ) : (
        <Table<BillDifference>
          size="small"
          rowKey="field"
          pagination={false}
          dataSource={differences}
          columns={[
            {
              title: '字段',
              dataIndex: 'field',
              width: 110,
              render: (v: string) => DIFF_FIELD_LABELS[v] ?? v,
            },
            {
              title: '本地',
              dataIndex: 'local',
              width: 150,
              align: 'right',
              render: (v: number | null, row) => renderNumber(row.field, v),
            },
            {
              title: '账单',
              dataIndex: 'bill',
              width: 150,
              align: 'right',
              render: (v: number | null, row) => renderNumber(row.field, v),
            },
            {
              title: '差异',
              dataIndex: 'diff',
              width: 150,
              align: 'right',
              render: (v: number | null, row) => (
                <Typography.Text type="danger">{renderNumber(row.field, v)}</Typography.Text>
              ),
            },
          ]}
        />
      )}

      {Object.keys(extra).length > 0 && (
        <div style={{ marginTop: 12 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            其他汇总字段
          </Typography.Text>
          <RawJson value={extra} />
        </div>
      )}
    </div>
  );
}

function RawJson({ value }: { value: unknown }) {
  return (
    <pre
      style={{
        background: '#fafafa',
        border: '1px solid #f0f0f0',
        borderRadius: 6,
        padding: 8,
        fontSize: 12,
        maxHeight: 240,
        overflow: 'auto',
      }}
    >
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

/** 分账账单与对账页：筛选列表 + 详情（summary 可读化）+ 手动核对某日账单 */
export function ProfitSharingBillListPage({ embedded: embeddedProp }: { embedded?: boolean } = {}) {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message, modal } = App.useApp();
  const trpc = getTrpcClient() as LooseValue;
  const engine = useProfitSharingEngineStatus();
  const engineReady = engine.data?.effectiveEnabled === true;
  const manageHint = engine.data
    ? engineReady
      ? null
      : '引擎未启用，操作已禁用'
    : '正在加载引擎状态…';

  const [draft, setDraft] = useState<BillFilterState>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<BillFilterState>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [detailRow, setDetailRow] = useState<ProfitSharingBillView | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkDate, setCheckDate] = useState<Dayjs>(() => dayjs().subtract(1, 'day'));
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  const params = useMemo(
    () => ({ page, pageSize, ...buildBillParams(applied) }),
    [page, pageSize, applied],
  );

  const query = useQuery({
    queryKey: ['settlement', 'profit-sharing', 'bills', params],
    queryFn: () => trpc.settlement.listProfitSharingBills.query(params),
  });

  const rows = (query.data?.items ?? []) as ProfitSharingBillView[];
  const total: number = query.data?.total ?? 0;

  const applyFilters = (next: BillFilterState = draft) => {
    setApplied(next);
    setPage(1);
  };

  const resetFilters = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  };

  const openCheck = () => {
    setCheckDate(dayjs().subtract(1, 'day'));
    setCheckError(null);
    setCheckOpen(true);
  };

  const doCheck = async (billDate: string) => {
    setChecking(true);
    setCheckError(null);
    try {
      const res = await trpc.settlement.runProfitSharingBillCheck.mutate({ billDate });
      if (res?.skipped) {
        message.warning(`引擎未启用（${res.reason ?? 'UNKNOWN'}），未申请/核对账单`);
      } else if (res?.status === 'FAILED') {
        message.error(`账单处理失败：${res?.error ?? '未知错误'}`);
        setCheckError(res?.error ?? '账单处理失败');
        return;
      } else {
        const diffs = Array.isArray(res?.summary?.differences) ? res.summary.differences.length : 0;
        message.success(
          res?.status === 'CHECKED'
            ? `账单核对完成${diffs > 0 ? `，发现 ${diffs} 项差异` : '，与本地一致'}`
            : `账单处理完成，当前状态：${
                PROFIT_SHARING_BILL_STATUS_META[res?.status as string]?.label ?? res?.status
              }`,
        );
      }
      setCheckOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['settlement'] });
    } catch (e) {
      setCheckError(extractErrorMessage(e, '申请/核对账单失败'));
    } finally {
      setChecking(false);
    }
  };

  const handleCheck = () => {
    const billDate = checkDate.format('YYYY-MM-DD');
    modal.confirm({
      title: '确认申请并核对分账账单',
      content: `将向微信申请 ${billDate} 的分账账单并下载、解析，与本地当日已完成的分账执行记录比对差异。同日已下载/已核对的记录不会重复申请。是否继续？`,
      okText: '开始核对',
      cancelText: '取消',
      onOk: () => doCheck(billDate),
    });
  };

  const columns: ColumnType<ProfitSharingBillView>[] = [
    {
      title: '账单日期',
      dataIndex: 'billDate',
      key: 'billDate',
      width: 120,
    },
    {
      title: '类型',
      dataIndex: 'billType',
      key: 'billType',
      width: 150,
      render: (v: string) => (
        <div style={{ fontSize: 12 }}>
          <div>{PROFIT_SHARING_BILL_TYPE_META[v] ?? v}</div>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            {v}
          </Typography.Text>
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 95,
      render: (v: string) => statusTag(v),
    },
    {
      title: '下载 URL',
      dataIndex: 'downloadUrl',
      key: 'downloadUrl',
      width: 130,
      render: (v: string | null) =>
        v ? (
          <a href={v} target="_blank" rel="noreferrer">
            下载账单
          </a>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: 'sha256',
      dataIndex: 'sha256',
      key: 'sha256',
      width: 190,
      render: (v: string | null) =>
        v ? (
          <Typography.Text copyable={{ text: v }} style={{ fontSize: 12 }}>
            {shortSha256(v)}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: '申请 / 下载 / 核对时间',
      key: 'times',
      width: 190,
      render: (_: unknown, row) => (
        <div style={{ fontSize: 12 }}>
          <div>申请：{fmtTime(row.appliedAt)}</div>
          <div>下载：{fmtTime(row.downloadedAt)}</div>
          <div>核对：{fmtTime(row.checkedAt)}</div>
        </div>
      ),
    },
    {
      title: '错误',
      dataIndex: 'error',
      key: 'error',
      width: 200,
      render: (v: string | null) =>
        v ? (
          <Tooltip title={v}>
            <Typography.Text type="danger" ellipsis style={{ maxWidth: 180 }}>
              {v}
            </Typography.Text>
          </Tooltip>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: 70,
      render: (_: unknown, row) => (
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
      ),
    },
  ];

  const checkButton = (
    <PermissionGuard permission="settlement:manage">
      <Tooltip title={manageHint}>
        <span>
          <Button type="primary" disabled={!engineReady} onClick={openCheck}>
            手动核对某日账单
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
            微信分账账单下载结果与本地当日已完成分账执行记录的笔数/金额比对
          </Typography.Text>
          {checkButton}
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
          placeholder={['账单开始日期', '账单结束日期']}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 130 }}
          value={draft.status}
          options={PROFIT_SHARING_BILL_STATUS_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, status: v }))}
        />
        <Select
          allowClear
          placeholder="账单类型"
          style={{ width: 150 }}
          value={draft.billType}
          options={PROFIT_SHARING_BILL_TYPE_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, billType: v }))}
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
          message="分账账单加载失败"
          description={extractErrorMessage(query.error, '请稍后重试')}
          style={{ marginBottom: 12 }}
        />
      )}

      <Table<ProfitSharingBillView>
        rowKey="id"
        size="middle"
        loading={query.isLoading}
        dataSource={rows}
        columns={columns}
        scroll={{ x: 1150 }}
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
          title="分账账单与对账"
          subtitle="微信分账账单下载结果与本地当日已完成分账执行记录的笔数/金额比对"
          extra={checkButton}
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
        title={detailRow ? `分账账单详情 · ${detailRow.billDate}` : '分账账单详情'}
        width={780}
        open={!!detailId}
        onClose={() => {
          setDetailId(null);
          setDetailRow(null);
        }}
        destroyOnClose
      >
        {detailRow && (
          <>
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="账单日期">{detailRow.billDate}</Descriptions.Item>
              <Descriptions.Item label="状态">{statusTag(detailRow.status)}</Descriptions.Item>
              <Descriptions.Item label="类型">
                {PROFIT_SHARING_BILL_TYPE_META[detailRow.billType] ?? detailRow.billType}（
                {detailRow.billType}）
              </Descriptions.Item>
              <Descriptions.Item label="下载 URL">
                {detailRow.downloadUrl ? (
                  <a href={detailRow.downloadUrl} target="_blank" rel="noreferrer">
                    下载账单
                  </a>
                ) : (
                  '—'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="sha256" span={2}>
                {detailRow.sha256 ? (
                  <Typography.Text copyable={{ text: detailRow.sha256 }} style={{ fontSize: 12 }}>
                    {detailRow.sha256}
                  </Typography.Text>
                ) : (
                  '—'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="申请时间">{fmtTime(detailRow.appliedAt)}</Descriptions.Item>
              <Descriptions.Item label="下载时间">
                {fmtTime(detailRow.downloadedAt)}
              </Descriptions.Item>
              <Descriptions.Item label="核对时间">{fmtTime(detailRow.checkedAt)}</Descriptions.Item>
              <Descriptions.Item label="错误">
                {detailRow.error ? (
                  <Typography.Text type="danger">{detailRow.error}</Typography.Text>
                ) : (
                  '—'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="创建时间">{fmtTime(detailRow.createdAt)}</Descriptions.Item>
              <Descriptions.Item label="更新时间">{fmtTime(detailRow.updatedAt)}</Descriptions.Item>
            </Descriptions>

            <Typography.Title level={5}>对账汇总</Typography.Title>
            <BillSummaryView summary={detailRow.summary} />

            <Typography.Title level={5} style={{ marginTop: 16 }}>
              技术原始记录
            </Typography.Title>
            <Collapse
              size="small"
              items={[
                {
                  key: 'raw',
                  label: '展开对账汇总原始 JSON',
                  children: <RawJson value={detailRow.summary} />,
                },
              ]}
            />
          </>
        )}
      </Drawer>

      <Modal
        title="手动核对某日账单"
        open={checkOpen}
        onOk={handleCheck}
        onCancel={() => setCheckOpen(false)}
        confirmLoading={checking}
        okText="开始核对"
        cancelText="取消"
        width={520}
        destroyOnClose
      >
        {checkError && (
          <Alert
            type="error"
            showIcon
            message="处理失败"
            description={checkError}
            style={{ marginBottom: 16 }}
          />
        )}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="申请 → 下载 → 解析 → 与本地当日已完成的分账执行记录比对；解析失败会保留下载结果并记录错误，不阻塞主流程。"
        />
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text>账单日期（默认前一日，微信次日上午 10 点后可下载）</Typography.Text>
          <DatePicker
            style={{ width: '100%' }}
            value={checkDate}
            onChange={(v) => v && setCheckDate(v)}
            disabledDate={(d) => d.isAfter(dayjs(), 'day')}
          />
        </Space>
      </Modal>
    </div>
  );
}
