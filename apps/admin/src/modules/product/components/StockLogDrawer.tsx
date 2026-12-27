import { useMemo, useState } from 'react';
import { Alert, Button, DatePicker, Drawer, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import {
  type InventoryLogItem,
  type ProductStockLogType,
  type InventoryLogsResponse,
} from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import { inventoryApi } from './inventoryClient';
import { INVENTORY_LOG_TYPES, INVENTORY_LOG_TYPE_LABELS, formatLogDelta } from './stockLogLogic';

export interface StockLogDrawerProps {
  open: boolean;
  /** 从商品行带入时预填；不传表示查看全部流水 */
  productId?: string;
  productName?: string;
  onClose: () => void;
}

const LOG_TYPE_COLOR: Record<ProductStockLogType, string> = {
  INIT: 'blue',
  RESERVE: 'orange',
  RESTORE: 'green',
  ADJUST_SET: 'purple',
  ADJUST_DELTA: 'cyan',
};

function fmtTime(v?: string | Date | null): string {
  return v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '—';
}

function fmtStock(v: number | null | undefined): string {
  return v == null ? '不限' : String(v);
}

export function StockLogDrawer({
  open,
  productId: initialProductId,
  productName: initialProductName,
  onClose,
}: StockLogDrawerProps) {
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const [productId, setProductId] = useState<string | undefined>(initialProductId);
  const [productLabel, setProductLabel] = useState<string | undefined>(initialProductName);
  const [productSearch, setProductSearch] = useState('');
  const [type, setType] = useState<ProductStockLogType | undefined>(undefined);
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const from = dateRange?.[0] ? dateRange[0].startOf('day').toISOString() : undefined;
  const to = dateRange?.[1] ? dateRange[1].endOf('day').toISOString() : undefined;

  const params = useMemo(
    () => ({
      ...(productId ? { productId } : {}),
      ...(type ? { type } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      page,
      pageSize,
    }),
    [productId, type, from, to, page, pageSize],
  );

  const logsQuery = useQuery<InventoryLogsResponse>({
    queryKey: ['inventory', 'logs', params],
    queryFn: () => inventoryApi.logs(trpc, params),
    enabled: open,
  });

  const productOptionsQuery = useQuery<{ id: string; name: string }[]>({
    queryKey: ['inventory', 'log-product-options', productSearch],
    queryFn: async () => {
      try {
        const res = await trpc.product?.getMany?.query({
          search: productSearch || undefined,
          limit: 20,
        });
        return (res?.items ?? []) as { id: string; name: string }[];
      } catch {
        return [];
      }
    },
    enabled: open,
  });

  const productOptions = useMemo(() => {
    const base = productOptionsQuery.data ?? [];
    const options = base.map((p) => ({ value: p.id, label: p.name }));
    if (productId && productLabel && !options.some((o) => o.value === productId)) {
      options.unshift({ value: productId, label: productLabel });
    }
    return options;
  }, [productOptionsQuery.data, productId, productLabel]);

  const rows = logsQuery.data?.list ?? [];
  const total = logsQuery.data?.total ?? 0;

  const columns: ColumnType<InventoryLogItem>[] = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 150,
      render: (v: string | Date) => fmtTime(v),
    },
    {
      title: '商品',
      dataIndex: 'productName',
      key: 'productName',
      width: 150,
      ellipsis: true,
      render: (v: string | null) => v || '—',
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 110,
      render: (v: ProductStockLogType) => (
        <Tag color={LOG_TYPE_COLOR[v] ?? 'default'}>{INVENTORY_LOG_TYPE_LABELS[v] ?? v}</Tag>
      ),
    },
    {
      title: '变动',
      dataIndex: 'delta',
      key: 'delta',
      width: 80,
      render: (v: number) => (
        <span style={{ color: v > 0 ? '#52c41a' : v < 0 ? '#ff4d4f' : undefined, fontWeight: 500 }}>
          {formatLogDelta(v)}
        </span>
      ),
    },
    {
      title: '变动前 → 后',
      key: 'range',
      width: 110,
      render: (_, record) => `${fmtStock(record.beforeStock)} → ${fmtStock(record.afterStock)}`,
    },
    {
      title: '关联订单号',
      dataIndex: 'orderNo',
      key: 'orderNo',
      width: 160,
      render: (v: string | null) => v || '—',
    },
    {
      title: '原因 / 备注',
      key: 'reason',
      width: 180,
      render: (_, record) => {
        const text = [record.reason, record.note].filter(Boolean).join(' / ');
        return text || '—';
      },
    },
    {
      title: '操作人',
      dataIndex: 'operatorName',
      key: 'operatorName',
      width: 100,
      render: (v: string | null) => v || '系统',
    },
  ];

  const title = initialProductName ? `库存流水 · ${initialProductName}` : '全部库存流水';

  return (
    <Drawer title={title} width={960} open={open} onClose={onClose} destroyOnHidden>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Space wrap>
          <Select
            allowClear
            showSearch
            style={{ width: 220 }}
            placeholder="选择商品（不选=全部商品）"
            value={productId}
            filterOption={false}
            loading={productOptionsQuery.isLoading}
            options={productOptions}
            onSearch={(v) => setProductSearch(v)}
            onChange={(v) => {
              setProductId(v);
              const opt = productOptions.find((o) => o.value === v);
              setProductLabel(opt?.label);
              setPage(1);
            }}
          />
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="全部类型"
            value={type}
            options={INVENTORY_LOG_TYPES.map((t) => ({
              value: t,
              label: INVENTORY_LOG_TYPE_LABELS[t],
            }))}
            onChange={(v) => {
              setType(v);
              setPage(1);
            }}
          />
          <DatePicker.RangePicker
            value={dateRange as [Dayjs, Dayjs] | null}
            onChange={(v) => {
              setDateRange(v as [Dayjs | null, Dayjs | null] | null);
              setPage(1);
            }}
            allowClear
          />
          <Button onClick={() => logsQuery.refetch()}>刷新</Button>
        </Space>

        {logsQuery.isError && (
          <Alert
            type="error"
            showIcon
            message={
              logsQuery.error instanceof Error ? logsQuery.error.message : '加载库存流水失败'
            }
            action={
              <Button size="small" onClick={() => logsQuery.refetch()}>
                重试
              </Button>
            }
          />
        )}

        <Table<InventoryLogItem>
          rowKey="id"
          size="small"
          columns={columns}
          dataSource={rows}
          loading={logsQuery.isLoading}
          scroll={{ x: 960 }}
          locale={{
            emptyText: logsQuery.isLoading ? (
              <Typography.Text type="secondary">加载中...</Typography.Text>
            ) : (
              <Typography.Text type="secondary">暂无库存流水</Typography.Text>
            ),
          }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 条`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              if (nextSize !== pageSize) {
                setPageSize(nextSize);
                setPage(1);
              }
            },
          }}
        />
      </Space>
    </Drawer>
  );
}
