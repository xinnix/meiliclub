import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  Empty,
  Input,
  InputNumber,
  Modal,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useSearchParams } from 'react-router-dom';
import {
  isSuperAdminUser,
  type InventoryListItem,
  type InventoryListResponse,
  type InventorySettings,
  type InventoryStockState,
  type InventorySummary,
} from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import { ProductStatusTag } from '../components/ProductStatusTag';
import { inventoryApi } from '../components/inventoryClient';
import { StockAdjustDrawer, type StockAdjustProduct } from '../components/StockAdjustDrawer';
import { StockLogDrawer } from '../components/StockLogDrawer';
import { StockStateTag, StockValue } from '../components/StockStateTag';
import { resolveStockState } from '../components/stockStateLogic';

const BRAND_PRIMARY = '#6E4BC4';
const BRAND_BG = '#F4F0FC';
/** 全局低库存阈值兜底（与 W1 INVENTORY_LOW_STOCK_THRESHOLD_DEFAULT 同口径） */
const DEFAULT_LOW_STOCK_THRESHOLD = 5;

const STOCK_STATE_OPTIONS: { label: string; value: InventoryStockState }[] = [
  { label: '全部', value: 'ALL' },
  { label: '正常', value: 'NORMAL' },
  { label: '低库存', value: 'LOW' },
  { label: '已售罄', value: 'OUT' },
  { label: '不限库存', value: 'UNLIMITED' },
];

const STATUS_OPTIONS = [
  { label: '全部状态', value: '' },
  { label: '上架', value: 'ACTIVE' },
  { label: '草稿', value: 'DRAFT' },
  { label: '已下架', value: 'ARCHIVED' },
];

interface CategoryOptionRow {
  id: string;
  name: string;
}

const SUMMARY_CARDS: {
  key: string;
  label: string;
  state: InventoryStockState;
  field: keyof InventorySummary;
  color: string;
}[] = [
  { key: 'total', label: '在售商品数', state: 'ALL', field: 'totalProducts', color: BRAND_PRIMARY },
  { key: 'low', label: '低库存', state: 'LOW', field: 'lowCount', color: '#fa8c16' },
  { key: 'out', label: '已售罄', state: 'OUT', field: 'outCount', color: '#ff4d4f' },
  {
    key: 'unlimited',
    label: '不限库存',
    state: 'UNLIMITED',
    field: 'unlimitedCount',
    color: '#8c8c8c',
  },
];

function fmtDateTime(v?: string | Date | null): string {
  return v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '—';
}

export function InventoryListPage() {
  const { user } = useAuth();
  const { message } = AntApp.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const urlKeyword = searchParams.get('keyword') ?? '';

  const canAdjust =
    isSuperAdminUser(user) || (user?.permissions ?? []).includes('inventory:adjust');

  const [keyword, setKeyword] = useState(urlKeyword);
  const [debouncedKeyword, setDebouncedKeyword] = useState(urlKeyword);
  const [categoryId, setCategoryId] = useState<string | undefined>(undefined);
  const [stockState, setStockState] = useState<InventoryStockState>('ALL');
  const [status, setStatus] = useState<string>('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [adjustTarget, setAdjustTarget] = useState<StockAdjustProduct | null>(null);
  const [logTarget, setLogTarget] = useState<{
    productId?: string;
    productName?: string;
  } | null>(null);
  const [logOpenSeq, setLogOpenSeq] = useState(0);
  const openLogs = (target: { productId?: string; productName?: string }) => {
    setLogTarget(target);
    setLogOpenSeq((n) => n + 1);
  };

  const [thresholdModalOpen, setThresholdModalOpen] = useState(false);
  const [thresholdInput, setThresholdInput] = useState<number | null>(null);
  const [thresholdSaving, setThresholdSaving] = useState(false);

  // 商品列表点击跳转带入 ?keyword=xxx：同步到搜索框
  useEffect(() => {
    setKeyword(urlKeyword);
    setDebouncedKeyword(urlKeyword);
    setPage(1);
  }, [urlKeyword]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  useEffect(() => {
    setPage(1);
  }, [debouncedKeyword, categoryId, stockState, status]);

  const listParams = useMemo(
    () => ({
      ...(debouncedKeyword ? { keyword: debouncedKeyword } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(stockState !== 'ALL' ? { stockState } : {}),
      ...(status ? { status: status as InventoryListItem['status'] } : {}),
      page,
      pageSize,
    }),
    [debouncedKeyword, categoryId, stockState, status, page, pageSize],
  );

  const listQuery = useQuery<InventoryListResponse>({
    queryKey: ['inventory', 'list', listParams],
    queryFn: () => inventoryApi.list(trpc, listParams),
  });

  const settingsQuery = useQuery<InventorySettings>({
    queryKey: ['inventory', 'settings'],
    queryFn: () => inventoryApi.getSettings(trpc),
  });

  const categoriesQuery = useQuery<CategoryOptionRow[]>({
    queryKey: ['productCategory', 'options'],
    queryFn: async () => {
      try {
        const res = await trpc.productCategory?.list?.query({ includeArchived: false });
        return Array.isArray(res) ? (res as CategoryOptionRow[]) : [];
      } catch {
        return [];
      }
    },
  });

  const defaultThreshold = settingsQuery.data?.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
  const summary = listQuery.data?.summary;
  const rows = listQuery.data?.list ?? [];
  const total = listQuery.data?.total ?? 0;

  const handleCardClick = (state: InventoryStockState) => {
    setStockState((prev) => (state === 'ALL' ? 'ALL' : prev === state ? 'ALL' : state));
  };

  const openThresholdModal = () => {
    setThresholdInput(settingsQuery.data?.lowStockThreshold ?? defaultThreshold);
    setThresholdModalOpen(true);
  };

  const saveThreshold = async () => {
    if (thresholdInput == null || thresholdInput <= 0 || !Number.isInteger(thresholdInput)) {
      message.error('低库存预警阈值必须为正整数');
      return;
    }
    setThresholdSaving(true);
    try {
      await inventoryApi.updateSettings(trpc, { lowStockThreshold: thresholdInput });
      message.success('低库存阈值已更新');
      setThresholdModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['inventory'] });
    } catch (e) {
      message.error(e instanceof Error ? e.message : '保存阈值失败');
    } finally {
      setThresholdSaving(false);
    }
  };

  const columns: ColumnType<InventoryListItem>[] = [
    {
      title: '商品',
      key: 'product',
      width: 240,
      fixed: 'left',
      render: (_, record) => (
        <Space size={10}>
          {record.coverImage ? (
            <img
              src={record.coverImage}
              alt={record.name}
              style={{
                width: 40,
                height: 40,
                borderRadius: 6,
                objectFit: 'cover',
                border: '1px solid #ECECF2',
              }}
            />
          ) : (
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 6,
                background: BRAND_BG,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: BRAND_PRIMARY,
                fontSize: 12,
              }}
            >
              无图
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 500 }}>{record.name}</div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {record.slug}
            </Typography.Text>
          </div>
        </Space>
      ),
    },
    {
      title: '分类',
      dataIndex: 'categoryName',
      key: 'categoryName',
      width: 110,
      render: (v: string | null) => v || '—',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (v: string) => <ProductStatusTag status={v} />,
    },
    {
      title: '当前库存',
      dataIndex: 'stock',
      key: 'stock',
      width: 110,
      render: (v: number | null) => <StockValue stock={v} />,
    },
    {
      title: '预警阈值',
      dataIndex: 'lowStockThreshold',
      key: 'lowStockThreshold',
      width: 100,
      render: (v: number | null, record: InventoryListItem) =>
        v != null ? (
          <span>{v}</span>
        ) : (
          <Typography.Text type="secondary">
            默认 {record.effectiveThreshold ?? defaultThreshold}
          </Typography.Text>
        ),
    },
    {
      title: '库存状态',
      key: 'stockState',
      width: 100,
      render: (_, record) => (
        <StockStateTag
          state={
            record.stockState ??
            resolveStockState(record.stock, record.effectiveThreshold ?? defaultThreshold)
          }
        />
      ),
    },
    {
      title: '最近调整',
      key: 'lastAdjustment',
      width: 170,
      render: (_, record) =>
        record.lastAdjustment ? (
          <span>
            {fmtDateTime(record.lastAdjustment.createdAt)}
            <Typography.Text type="secondary" style={{ marginLeft: 6, fontSize: 12 }}>
              {record.lastAdjustment.operatorName || '系统'}
            </Typography.Text>
          </span>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 140,
      fixed: 'right',
      render: (_, record) => (
        <Space size={4}>
          {canAdjust && (
            <Button
              type="link"
              size="small"
              onClick={() =>
                setAdjustTarget({ id: record.id, name: record.name, stock: record.stock })
              }
            >
              调整库存
            </Button>
          )}
          <Button
            type="link"
            size="small"
            onClick={() => openLogs({ productId: record.id, productName: record.name })}
          >
            流水
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* 顶部汇总卡 + 全局阈值 */}
      <Row gutter={12} align="stretch" style={{ marginBottom: 14 }}>
        {SUMMARY_CARDS.map((card) => {
          const active = stockState === card.state;
          return (
            <Col span={5} key={card.key}>
              <Card
                size="small"
                hoverable
                data-testid={`stock-summary-card-${card.state}`}
                onClick={() => handleCardClick(card.state)}
                style={{
                  cursor: 'pointer',
                  borderColor: active ? BRAND_PRIMARY : undefined,
                  background: active ? BRAND_BG : undefined,
                  height: '100%',
                }}
                styles={{ body: { padding: '12px 16px' } }}
              >
                <div style={{ color: '#6b6880', fontSize: 13 }}>{card.label}</div>
                <div style={{ color: card.color, fontSize: 24, fontWeight: 600, lineHeight: 1.4 }}>
                  {summary ? summary[card.field] : '—'}
                </div>
              </Card>
            </Col>
          );
        })}
        <Col span={4}>
          <Card size="small" style={{ height: '100%' }} styles={{ body: { padding: '12px 16px' } }}>
            <div style={{ color: '#6b6880', fontSize: 13 }}>全局低库存阈值</div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginTop: 4,
              }}
            >
              <span style={{ fontSize: 20, fontWeight: 600 }}>{defaultThreshold}</span>
              {canAdjust && (
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0 }}
                  onClick={openThresholdModal}
                >
                  设置阈值
                </Button>
              )}
            </div>
          </Card>
        </Col>
      </Row>

      {/* 工具栏 */}
      <Space wrap style={{ marginBottom: 12, width: '100%', justifyContent: 'space-between' }}>
        <Space wrap>
          <Input
            allowClear
            placeholder="搜索商品名称"
            style={{ width: 220 }}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="全部分类"
            style={{ width: 150 }}
            value={categoryId}
            loading={categoriesQuery.isLoading}
            options={(categoriesQuery.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
            onChange={(v) => setCategoryId(v)}
          />
          <Select
            style={{ width: 120 }}
            value={status}
            options={STATUS_OPTIONS}
            onChange={(v) => setStatus(v)}
          />
          <Segmented
            value={stockState}
            onChange={(v) => setStockState(v as InventoryStockState)}
            options={STOCK_STATE_OPTIONS.map((o) => ({ label: o.label, value: o.value }))}
          />
        </Space>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()}>
            刷新
          </Button>
          <Button onClick={() => openLogs({})}>查看全部流水</Button>
        </Space>
      </Space>

      {listQuery.isError && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message={listQuery.error instanceof Error ? listQuery.error.message : '加载库存列表失败'}
          action={
            <Button size="small" onClick={() => listQuery.refetch()}>
              重试
            </Button>
          }
        />
      )}

      <Table<InventoryListItem>
        rowKey="id"
        columns={columns}
        dataSource={rows}
        loading={listQuery.isLoading}
        scroll={{ x: 1180 }}
        locale={{
          emptyText: listQuery.isLoading ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="加载中..." />
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无库存数据" />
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

      <StockAdjustDrawer
        open={adjustTarget !== null}
        product={adjustTarget}
        onClose={() => setAdjustTarget(null)}
        onSuccess={() => {
          void queryClient.invalidateQueries({ queryKey: ['inventory'] });
        }}
      />

      <StockLogDrawer
        key={logOpenSeq}
        open={logTarget !== null}
        productId={logTarget?.productId}
        productName={logTarget?.productName}
        onClose={() => setLogTarget(null)}
      />

      <Modal
        title="设置全局低库存阈值"
        open={thresholdModalOpen}
        onOk={saveThreshold}
        onCancel={() => setThresholdModalOpen(false)}
        confirmLoading={thresholdSaving}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          商品未单独设置阈值时，库存大于 0 且小于等于该值将标记为「低库存」。
        </Typography.Paragraph>
        <InputNumber
          style={{ width: '100%' }}
          min={1}
          precision={0}
          value={thresholdInput}
          onChange={(v) => setThresholdInput(typeof v === 'number' ? v : null)}
          addonAfter="件"
        />
      </Modal>
    </div>
  );
}
