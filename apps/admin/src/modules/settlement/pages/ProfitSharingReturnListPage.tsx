import { useState } from 'react';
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
import type { ProfitSharingReturnView } from '@meiliclub/shared';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import {
  BENEFICIARY_META,
  BENEFICIARY_OPTIONS,
  PROFIT_SHARING_RETURN_STATUS_META,
  PROFIT_SHARING_RETURN_STATUS_OPTIONS,
} from '../constants';
import { extractErrorMessage, fmtTime, fmtYuan } from '../utils';
import { ProfitSharingEngineStatusCard } from '../components/ProfitSharingEngineStatusCard';
import { useProfitSharingEngineStatus } from '../useProfitSharingEngineStatus';
import { CreateProfitSharingReturnModal } from '../components/CreateProfitSharingReturnModal';

interface ReturnFilterState {
  range: [Dayjs, Dayjs] | null;
  status?: string;
  beneficiary?: string;
  orderId?: string;
  outOrderNo?: string;
  outReturnNo?: string;
}

const EMPTY_FILTERS: ReturnFilterState = {
  range: null,
  status: undefined,
  beneficiary: undefined,
  orderId: '',
  outOrderNo: '',
  outReturnNo: '',
};

function buildReturnParams(filters: ReturnFilterState) {
  return {
    ...(filters.range
      ? {
          createdFrom: filters.range[0].startOf('day').toDate().toISOString(),
          createdTo: filters.range[1].endOf('day').toDate().toISOString(),
        }
      : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.beneficiary ? { beneficiary: filters.beneficiary } : {}),
    ...(filters.orderId?.trim() ? { orderId: filters.orderId.trim() } : {}),
    ...(filters.outOrderNo?.trim() ? { outOrderNo: filters.outOrderNo.trim() } : {}),
    ...(filters.outReturnNo?.trim() ? { outReturnNo: filters.outReturnNo.trim() } : {}),
  };
}

function statusTag(status: string) {
  const meta = PROFIT_SHARING_RETURN_STATUS_META[status] ?? {
    label: status,
    color: 'default',
  };
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

/** 分账回退记录页：筛选列表 + 详情/查回退 + 发起回退 */
export function ProfitSharingReturnListPage({
  embedded: embeddedProp,
}: { embedded?: boolean } = {}) {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message } = App.useApp();
  const trpc = getTrpcClient() as LooseValue;
  const engine = useProfitSharingEngineStatus();
  const engineReady = engine.data?.effectiveEnabled === true;
  const manageHint = engine.data
    ? engineReady
      ? null
      : '引擎未启用，操作已禁用'
    : '正在加载引擎状态…';

  const [draft, setDraft] = useState<ReturnFilterState>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<ReturnFilterState>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [actingId, setActingId] = useState<string | null>(null);
  const [detailRow, setDetailRow] = useState<ProfitSharingReturnView | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const params = {
    page,
    pageSize,
    ...buildReturnParams(applied),
  };

  const query = useQuery({
    queryKey: ['settlement', 'profit-sharing', 'returns', params],
    queryFn: () => trpc.settlement.listProfitSharingReturns.query(params),
  });

  const rows = (query.data?.items ?? []) as ProfitSharingReturnView[];
  const total: number = query.data?.total ?? 0;

  const applyFilters = (next: ReturnFilterState = draft) => {
    setApplied(next);
    setPage(1);
  };

  const resetFilters = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  };

  const handleQueryReturn = async (row: ProfitSharingReturnView) => {
    setActingId(row.id);
    try {
      const res = (await trpc.settlement.queryProfitSharingReturn.mutate({
        id: row.id,
      })) as ProfitSharingReturnView;
      const status = res?.status;
      message.success(
        `查回退完成${status ? `：${PROFIT_SHARING_RETURN_STATUS_META[status]?.label ?? status}` : ''}`,
      );
      if (detailId === row.id) setDetailRow(res);
      await queryClient.invalidateQueries({ queryKey: ['settlement'] });
    } catch (e) {
      message.error(extractErrorMessage(e, '查询回退失败'));
    } finally {
      setActingId(null);
    }
  };

  const columns: ColumnType<ProfitSharingReturnView>[] = [
    {
      title: '订单 ID',
      dataIndex: 'orderId',
      key: 'orderId',
      width: 180,
      render: (v: string) => (
        <Typography.Text copyable={{ text: v }} style={{ fontSize: 12 }}>
          {v}
        </Typography.Text>
      ),
    },
    {
      title: '分账单号 / 回退单号',
      key: 'nos',
      width: 230,
      render: (_: unknown, row) => (
        <div style={{ fontSize: 12 }}>
          <div>
            分账：
            <Typography.Text copyable={{ text: row.outOrderNo }} style={{ fontSize: 12 }}>
              {row.outOrderNo}
            </Typography.Text>
          </div>
          <div>
            回退：
            <Typography.Text copyable={{ text: row.outReturnNo }} style={{ fontSize: 12 }}>
              {row.outReturnNo}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '受益方',
      dataIndex: 'beneficiary',
      key: 'beneficiary',
      width: 85,
      render: (v: string | null) => {
        if (!v) return <Typography.Text type="secondary">—</Typography.Text>;
        const meta = BENEFICIARY_META[v] ?? { label: v, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '接收方',
      key: 'receiver',
      width: 180,
      render: (_: unknown, row) => (
        <div style={{ fontSize: 12 }}>
          <div>{row.receiverAccount}</div>
          {row.receiverName && (
            <Typography.Text type="secondary">{row.receiverName}</Typography.Text>
          )}
        </div>
      ),
    },
    {
      title: '回退金额',
      dataIndex: 'amountFen',
      key: 'amountFen',
      width: 110,
      align: 'right',
      render: (v: number) => <Typography.Text strong>{fmtYuan(v)}</Typography.Text>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (v: string) => statusTag(v),
    },
    {
      title: '失败原因',
      dataIndex: 'failReason',
      key: 'failReason',
      width: 190,
      render: (v: string | null) =>
        v ? (
          <Tooltip title={v}>
            <Typography.Text type="danger" ellipsis style={{ maxWidth: 170 }}>
              {v}
            </Typography.Text>
          </Tooltip>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 150,
      render: fmtTime,
    },
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: 140,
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
          <PermissionGuard permission="settlement:manage">
            <Tooltip title={manageHint}>
              <span>
                <Button
                  type="link"
                  size="small"
                  disabled={!engineReady}
                  loading={actingId === row.id}
                  onClick={() => void handleQueryReturn(row)}
                >
                  查回退
                </Button>
              </span>
            </Tooltip>
          </PermissionGuard>
        </Space>
      ),
    },
  ];

  const createButton = (
    <PermissionGuard permission="settlement:manage">
      <Tooltip title={manageHint}>
        <span>
          <Button type="primary" disabled={!engineReady} onClick={() => setCreateOpen(true)}>
            发起回退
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
            退款联动与手动回退共用回退单；被回退方需在商户平台开启「同意分账回退」
          </Typography.Text>
          {createButton}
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
          placeholder={['创建开始日期', '创建结束日期']}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 130 }}
          value={draft.status}
          options={PROFIT_SHARING_RETURN_STATUS_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, status: v }))}
        />
        <Select
          allowClear
          placeholder="受益方"
          style={{ width: 120 }}
          value={draft.beneficiary}
          options={BENEFICIARY_OPTIONS}
          onChange={(v) => setDraft((prev) => ({ ...prev, beneficiary: v }))}
        />
        <Input
          placeholder="订单 ID"
          style={{ width: 190 }}
          value={draft.orderId}
          allowClear
          onChange={(e) => setDraft((prev) => ({ ...prev, orderId: e.target.value }))}
          onPressEnter={() => applyFilters()}
        />
        <Input
          placeholder="分账单号"
          style={{ width: 190 }}
          value={draft.outOrderNo}
          allowClear
          onChange={(e) => setDraft((prev) => ({ ...prev, outOrderNo: e.target.value }))}
          onPressEnter={() => applyFilters()}
        />
        <Input
          placeholder="回退单号"
          style={{ width: 190 }}
          value={draft.outReturnNo}
          allowClear
          onChange={(e) => setDraft((prev) => ({ ...prev, outReturnNo: e.target.value }))}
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
          message="分账回退记录加载失败"
          description={extractErrorMessage(query.error, '请稍后重试')}
          style={{ marginBottom: 12 }}
        />
      )}

      <Table<ProfitSharingReturnView>
        rowKey="id"
        size="middle"
        loading={query.isLoading}
        dataSource={rows}
        columns={columns}
        scroll={{ x: 1560 }}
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
          title="分账回退记录"
          subtitle="退款联动与手动回退共用回退单；被回退方需在商户平台开启「同意分账回退」"
          extra={createButton}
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
        title={detailRow ? `分账回退详情 · ${detailRow.outReturnNo}` : '分账回退详情'}
        width={720}
        open={!!detailId}
        onClose={() => {
          setDetailId(null);
          setDetailRow(null);
        }}
        destroyOnClose
        extra={
          detailRow && (
            <PermissionGuard permission="settlement:manage">
              <Tooltip title={manageHint}>
                <span>
                  <Button
                    size="small"
                    disabled={!engineReady}
                    loading={actingId === detailRow.id}
                    onClick={() => void handleQueryReturn(detailRow)}
                  >
                    手动查回退
                  </Button>
                </span>
              </Tooltip>
            </PermissionGuard>
          )
        }
      >
        {detailRow && (
          <>
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="状态">{statusTag(detailRow.status)}</Descriptions.Item>
              <Descriptions.Item label="回退金额">{fmtYuan(detailRow.amountFen)}</Descriptions.Item>
              <Descriptions.Item label="受益方">
                {detailRow.beneficiary
                  ? (BENEFICIARY_META[detailRow.beneficiary]?.label ?? detailRow.beneficiary)
                  : '—'}
              </Descriptions.Item>
              <Descriptions.Item
                label={
                  <Tooltip title="技术字段：outReturnNo">
                    <span>回退单号</span>
                  </Tooltip>
                }
              >
                <Typography.Text copyable style={{ fontSize: 12 }}>
                  {detailRow.outReturnNo}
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
                  {detailRow.outOrderNo}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="微信回退单号">
                {detailRow.returnOrderNo ? (
                  <Typography.Text copyable style={{ fontSize: 12 }}>
                    {detailRow.returnOrderNo}
                  </Typography.Text>
                ) : (
                  '—'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="订单 ID">
                <Typography.Text copyable style={{ fontSize: 12 }}>
                  {detailRow.orderId}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="分账记录 ID">
                <Typography.Text copyable style={{ fontSize: 12 }}>
                  {detailRow.profitSharingOrderId}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="接收方账号">{detailRow.receiverAccount}</Descriptions.Item>
              <Descriptions.Item label="接收方名称">
                {detailRow.receiverName ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="回退说明" span={2}>
                {detailRow.description || '—'}
              </Descriptions.Item>
              <Descriptions.Item label="失败原因" span={2}>
                {detailRow.failReason ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="创建时间">{fmtTime(detailRow.createdAt)}</Descriptions.Item>
              <Descriptions.Item label="更新时间">{fmtTime(detailRow.updatedAt)}</Descriptions.Item>
            </Descriptions>

            <Typography.Title level={5}>技术原始报文</Typography.Title>
            {detailRow.rawResponse == null ? (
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
                        {JSON.stringify(detailRow.rawResponse, null, 2)}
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
        open={createOpen}
        disabled={!engineReady}
        onClose={() => setCreateOpen(false)}
      />
    </div>
  );
}
