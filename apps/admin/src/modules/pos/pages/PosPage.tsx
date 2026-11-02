import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  Col,
  InputNumber,
  message,
  Popconfirm,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { QrcodeOutlined, ReloadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/**
 * 门店收银台（工具页，非 CRUD，豁免 Standard 三件套；先例 QrMaterialPage）。
 * 流程：选门店+商品开单 → 出小程序码 → 客户扫码领取并 JSAPI 支付 → 店员确认交付。
 * 领取码不落库（即生成即展示，可重复生成）；面板轮询订单状态（3s，PENDING 期间）。
 */

interface ProductOption {
  id: string;
  name: string;
  priceFen: number;
}

interface CartLine {
  productId: string;
  name: string;
  priceFen: number;
  quantity: number;
}

interface ActiveOrder {
  orderId: string;
  orderNo: string;
  totalAmountFen: number;
  expireAt: string | null;
}

interface OrderStatusInfo {
  orderNo: string;
  status: string;
  userId: string | null;
  totalAmountFen: number;
  expireAt: string | null;
  paidAt: string | null;
  wechatShippingError: string | null;
  user?: { nickname?: string | null; username?: string | null } | null;
}

interface TodayOrder {
  id: string;
  orderNo: string;
  status: string;
  userId: string | null;
  totalAmountFen: number;
  createdAt: string;
  store?: { id: string; name: string } | null;
  user?: { nickname?: string | null; username?: string | null } | null;
  items?: { id: string; quantity: number; product?: { id: string; name: string } | null }[];
}

const STATUS_TAG: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待支付', color: 'orange' },
  PAID: { label: '待交付', color: 'blue' },
  COMPLETED: { label: '已完成', color: 'green' },
  CANCELLED: { label: '已失效', color: 'default' },
};

const TAB_ITEMS = [
  { key: 'all', label: '全部' },
  { key: 'unclaimed', label: '待领取' },
  { key: 'awaiting', label: '已扫码待支付' },
  { key: 'toDeliver', label: '待交付' },
  { key: 'done', label: '已完成 / 已失效' },
];

function yuan(fen: number | undefined | null): string {
  return `¥${((fen ?? 0) / 100).toFixed(2)}`;
}

export function PosPage() {
  const trpcClient = useMemo(() => getTrpcClient() as LooseValue, []);

  // —— 门店与商品选择 ——
  const [stores, setStores] = useState<{ id: string; name: string }[]>([]);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [productOptions, setProductOptions] = useState<ProductOption[]>([]);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [creating, setCreating] = useState(false);

  // —— 领取码面板 ——
  const [activeOrder, setActiveOrder] = useState<ActiveOrder | null>(null);
  const [claimQrBase64, setClaimQrBase64] = useState<string | null>(null);
  const [statusInfo, setStatusInfo] = useState<OrderStatusInfo | null>(null);

  // —— 今日单列表 ——
  const [tab, setTab] = useState('all');
  const [todayOrders, setTodayOrders] = useState<TodayOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const loadStores = useCallback(async () => {
    try {
      const res = await trpcClient.store.getMany.query({
        where: { status: 'ACTIVE' },
        page: 1,
        pageSize: 100,
      });
      const items = (res?.items ?? []) as { id: string; name: string }[];
      setStores(items);
      setStoreId((cur) => cur ?? items[0]?.id ?? null);
    } catch {
      message.error('门店列表加载失败');
    }
  }, [trpcClient]);

  const searchProducts = useCallback(
    async (search?: string) => {
      try {
        const res = await trpcClient.product.getMany.query({
          where: { status: 'ACTIVE', deletedAt: null },
          search,
          page: 1,
          pageSize: 20,
        });
        setProductOptions(
          ((res?.items ?? []) as ProductOption[]).map((p) => ({
            id: p.id,
            name: p.name,
            priceFen: p.priceFen,
          })),
        );
      } catch {
        message.error('商品搜索失败');
      }
    },
    [trpcClient],
  );

  const refreshTodayOrders = useCallback(
    async (targetTab = tab, targetPage = page) => {
      try {
        const res = await trpcClient.pos.listTodayOrders.query({
          tab: targetTab,
          page: targetPage,
          pageSize,
        });
        setTodayOrders((res?.items ?? []) as TodayOrder[]);
        setTotal(res?.total ?? 0);
      } catch {
        message.error('今日订单加载失败');
      }
    },
    [trpcClient, tab, page],
  );

  useEffect(() => {
    void loadStores();
    void searchProducts();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅首载执行
  }, []);

  useEffect(() => {
    void refreshTodayOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tab/页码变化时刷新
  }, [tab, page]);

  // —— 开单 ——
  function handleProductsChange(ids: string[]) {
    setSelectedProductIds(ids);
    setCart((prev) => {
      const byId = new Map(prev.map((l) => [l.productId, l]));
      const next = ids.map((id) => {
        const existing = byId.get(id);
        if (existing) return existing;
        const p = productOptions.find((o) => o.id === id);
        return { productId: id, name: p?.name ?? id, priceFen: p?.priceFen ?? 0, quantity: 1 };
      });
      return next;
    });
  }

  async function handleCreateOrder() {
    if (!storeId) {
      message.warning('请选择门店');
      return;
    }
    if (!cart.length) {
      message.warning('请选择商品');
      return;
    }
    setCreating(true);
    try {
      const created = await trpcClient.pos.createOrder.mutate({
        data: {
          storeId,
          items: cart.map((l) => ({ productId: l.productId, quantity: l.quantity })),
        },
      });
      const order = created as {
        id: string;
        orderNo: string;
        totalAmountFen: number;
        expireAt?: string | null;
      };
      setActiveOrder({
        orderId: order.id,
        orderNo: order.orderNo,
        totalAmountFen: order.totalAmountFen,
        expireAt: order.expireAt ?? null,
      });
      setClaimQrBase64(null);
      setStatusInfo(null);
      const qr = await trpcClient.pos.getClaimQr.mutate({ orderNo: order.orderNo });
      setClaimQrBase64((qr as { base64: string }).base64);
      message.success('已开单，请顾客扫码领取');
      void refreshTodayOrders();
    } catch (error) {
      message.error((error as Error)?.message || '开单失败');
    } finally {
      setCreating(false);
    }
  }

  async function regenerateQr(orderNo: string) {
    try {
      const qr = await trpcClient.pos.getClaimQr.mutate({ orderNo });
      setClaimQrBase64((qr as { base64: string }).base64);
    } catch (error) {
      message.error((error as Error)?.message || '领取码生成失败');
    }
  }

  async function confirmDelivery(orderId: string) {
    try {
      await trpcClient.pos.confirmDelivery.mutate({ orderId });
      message.success('已确认交付');
      void refreshTodayOrders();
      if (activeOrder?.orderId === orderId) {
        setStatusInfo((cur) => (cur ? { ...cur, status: 'COMPLETED' } : cur));
      }
    } catch (error) {
      message.error((error as Error)?.message || '确认交付失败');
    }
  }

  /** 同商品重新开单：清旧单面板，按原明细重建 */
  function recreateOrder(order: TodayOrder) {
    const lines = (order.items ?? [])
      .filter((i) => i.product)
      .map((i) => ({
        productId: i.product!.id,
        name: i.product!.name,
        priceFen: 0,
        quantity: i.quantity,
      }));
    if (!lines.length) {
      message.warning('原订单无商品明细，无法重新开单');
      return;
    }
    setActiveOrder(null);
    setClaimQrBase64(null);
    setStatusInfo(null);
    setSelectedProductIds(lines.map((l) => l.productId));
    setCart(lines);
    message.info('已回填商品，请确认数量后重新开单');
  }

  function loadOrderToPanel(order: TodayOrder) {
    setActiveOrder({
      orderId: order.id,
      orderNo: order.orderNo,
      totalAmountFen: order.totalAmountFen,
      expireAt: null,
    });
    setClaimQrBase64(null);
    setStatusInfo(null);
  }

  const cartTotal = cart.reduce((s, l) => s + l.priceFen * l.quantity, 0);

  // —— 列表列定义 ——
  const columns: ColumnsType<TodayOrder> = [
    { title: '订单号', dataIndex: 'orderNo', key: 'orderNo', width: 180 },
    {
      title: '门店',
      key: 'store',
      width: 130,
      render: (_, r) => r.store?.name ?? '-',
    },
    {
      title: '商品',
      key: 'items',
      render: (_, r) =>
        (r.items ?? []).map((i) => `${i.product?.name ?? '商品'}×${i.quantity}`).join('、') || '-',
    },
    { title: '金额', key: 'amount', width: 110, render: (_, r) => yuan(r.totalAmountFen) },
    {
      title: '会员',
      key: 'user',
      width: 120,
      render: (_, r) => r.user?.nickname || r.user?.username || '-',
    },
    {
      title: '状态',
      key: 'status',
      width: 100,
      render: (_, r) => {
        const tag = STATUS_TAG[r.status] ?? { label: r.status, color: 'default' };
        return <Tag color={tag.color}>{tag.label}</Tag>;
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 200,
      render: (_, r) => (
        <Space size="small">
          {r.status === 'PAID' && (
            <Popconfirm title="确认顾客已收到商品？" onConfirm={() => void confirmDelivery(r.id)}>
              <Button size="small" type="primary">
                确认交付
              </Button>
            </Popconfirm>
          )}
          {r.status === 'PENDING' && (
            <Button size="small" type="link" onClick={() => loadOrderToPanel(r)}>
              出码
            </Button>
          )}
          {r.status === 'CANCELLED' && (
            <Button size="small" type="link" onClick={() => recreateOrder(r)}>
              同商品重新开单
            </Button>
          )}
        </Space>
      ),
    },
  ];

  return (
    <div style={{ padding: 24 }}>
      <Row gutter={[16, 16]}>
        {/* —— 左：开单区 —— */}
        <Col xs={24} lg={14}>
          <Card title="开单" style={{ marginBottom: 16 }}>
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              <Select
                placeholder="选择门店"
                style={{ width: 320 }}
                value={storeId ?? undefined}
                onChange={(v) => setStoreId(v)}
                options={stores.map((s) => ({ value: s.id, label: s.name }))}
              />
              <Select
                mode="multiple"
                placeholder="搜索并选择商品（在售商品）"
                style={{ width: '100%' }}
                value={selectedProductIds}
                onChange={handleProductsChange}
                onSearch={(q) => void searchProducts(q)}
                onOpenChange={(open) => open && void searchProducts()}
                filterOption={false}
                options={productOptions.map((p) => ({
                  value: p.id,
                  label: `${p.name} · ${yuan(p.priceFen)}`,
                }))}
              />
              {cart.length > 0 && (
                <Table
                  size="small"
                  rowKey="productId"
                  pagination={false}
                  dataSource={cart}
                  columns={[
                    { title: '商品', dataIndex: 'name', key: 'name' },
                    {
                      title: '单价',
                      key: 'price',
                      width: 110,
                      render: (_, l: CartLine) => yuan(l.priceFen),
                    },
                    {
                      title: '数量',
                      key: 'qty',
                      width: 130,
                      render: (_, l: CartLine) => (
                        <InputNumber
                          min={1}
                          max={99}
                          precision={0}
                          value={l.quantity}
                          onChange={(v) =>
                            setCart((prev) =>
                              prev.map((line) =>
                                line.productId === l.productId
                                  ? { ...line, quantity: v ?? 1 }
                                  : line,
                              ),
                            )
                          }
                        />
                      ),
                    },
                    {
                      title: '小计',
                      key: 'subtotal',
                      width: 110,
                      render: (_, l: CartLine) => yuan(l.priceFen * l.quantity),
                    },
                  ]}
                />
              )}
              <Space>
                <Typography.Text strong style={{ fontSize: 18 }}>
                  合计：{yuan(cartTotal)}
                </Typography.Text>
                <Typography.Text type="secondary">（实收金额以服务端计算为准）</Typography.Text>
              </Space>
              <Button
                type="primary"
                size="large"
                icon={<QrcodeOutlined />}
                loading={creating}
                onClick={() => void handleCreateOrder()}
              >
                创建订单并生成领取码
              </Button>
            </Space>
          </Card>
        </Col>

        {/* —— 右：领取码面板 —— */}
        <Col xs={24} lg={10}>
          <ClaimQrPanel
            trpcClient={trpcClient}
            activeOrder={activeOrder}
            claimQrBase64={claimQrBase64}
            statusInfo={statusInfo}
            onStatusUpdate={setStatusInfo}
            onRegenerate={() => activeOrder && void regenerateQr(activeOrder.orderNo)}
            onConfirm={() => activeOrder && void confirmDelivery(activeOrder.orderId)}
            onRecreate={() => {
              const current = activeOrder;
              if (!current) return;
              const order = todayOrders.find((o) => o.id === current.orderId);
              if (order) recreateOrder(order);
              else {
                setActiveOrder(null);
                setClaimQrBase64(null);
              }
            }}
            onPaid={() => void refreshTodayOrders()}
          />
        </Col>
      </Row>

      {/* —— 下：今日门店单 —— */}
      <Card
        title="今日门店订单"
        extra={
          <Button icon={<ReloadOutlined />} size="small" onClick={() => void refreshTodayOrders()}>
            刷新
          </Button>
        }
      >
        <Tabs
          activeKey={tab}
          onChange={(k) => {
            setTab(k);
            setPage(1);
          }}
          items={TAB_ITEMS}
        />
        <Table
          rowKey="id"
          columns={columns}
          dataSource={todayOrders}
          pagination={{
            current: page,
            pageSize,
            total,
            onChange: (p) => setPage(p),
            showTotal: (t) => `共 ${t} 单`,
          }}
        />
      </Card>
    </div>
  );
}

/** 领取码面板：二维码 + 状态轮询（PENDING 期间每 3s）+ 交付/重建动作 */
function ClaimQrPanel(props: {
  trpcClient: LooseValue;
  activeOrder: ActiveOrder | null;
  claimQrBase64: string | null;
  statusInfo: OrderStatusInfo | null;
  onStatusUpdate: (info: OrderStatusInfo | null) => void;
  onRegenerate: () => void;
  onConfirm: () => void;
  onRecreate: () => void;
  onPaid: () => void;
}) {
  const { activeOrder, claimQrBase64, statusInfo, onStatusUpdate, onPaid } = props;
  const prevStatusRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeOrder) return;
    prevStatusRef.current = null;
    let stopped = false;

    async function poll() {
      if (!activeOrder || stopped) return;
      try {
        const info = (await props.trpcClient.pos.getOrderStatus.query({
          orderNo: activeOrder.orderNo,
        })) as OrderStatusInfo;
        if (stopped) return;
        onStatusUpdate(info);
        if (prevStatusRef.current !== 'PAID' && info.status === 'PAID') {
          onPaid();
        }
        prevStatusRef.current = info.status;
      } catch {
        // 单被并发取消/删除等：忽略本轮，下一轮重试
      }
    }

    void poll();
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- activeOrder 变化时重建轮询
  }, [activeOrder?.orderNo]);

  const status = statusInfo?.status;

  return (
    <Card title="领取码">
      {!activeOrder ? (
        <Typography.Text type="secondary">开单后此处展示顾客扫码领取的小程序码</Typography.Text>
      ) : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <div>
            <Typography.Text strong style={{ fontSize: 16 }}>
              {activeOrder.orderNo}
            </Typography.Text>
            <Typography.Paragraph style={{ margin: 0, fontSize: 20 }}>
              金额：{yuan(statusInfo?.totalAmountFen ?? activeOrder.totalAmountFen)}
            </Typography.Paragraph>
            {statusInfo?.user && (
              <Typography.Text type="secondary">
                已领取：{statusInfo.user.nickname || statusInfo.user.username}
              </Typography.Text>
            )}
          </div>

          {claimQrBase64 && status === 'PENDING' && (
            <img
              src={`data:image/png;base64,${claimQrBase64}`}
              alt="领取码"
              style={{ width: 220, height: 220 }}
            />
          )}

          {status === 'PENDING' && (
            <Space direction="vertical" size="small">
              <Tag color="orange">{statusInfo?.userId ? '已扫码，待支付' : '待顾客扫码领取'}</Tag>
              <Button size="small" onClick={props.onRegenerate}>
                重新生成码
              </Button>
            </Space>
          )}

          {status === 'PAID' && (
            <Space direction="vertical" size="small">
              <Tag color="blue">已支付，待交付</Tag>
              <Popconfirm title="确认顾客已收到商品？" onConfirm={props.onConfirm}>
                <Button type="primary">确认交付</Button>
              </Popconfirm>
              {statusInfo?.wechatShippingError && (
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  微信自提上报失败：{statusInfo.wechatShippingError}
                </Typography.Text>
              )}
            </Space>
          )}

          {status === 'COMPLETED' && <Tag color="green">已完成</Tag>}

          {status === 'CANCELLED' && (
            <Space direction="vertical" size="small">
              <Tag color="default">订单已失效（超时未支付）</Tag>
              <Button onClick={props.onRecreate}>同商品重新开单</Button>
            </Space>
          )}

          {statusInfo?.expireAt && status === 'PENDING' && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              支付截止：{new Date(statusInfo.expireAt).toLocaleString()}
            </Typography.Text>
          )}
        </Space>
      )}
    </Card>
  );
}
