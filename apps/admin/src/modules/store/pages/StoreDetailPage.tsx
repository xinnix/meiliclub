import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntApp,
  Avatar,
  Button,
  Card,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Image,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import {
  DownloadOutlined,
  EditOutlined,
  FundOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  ShopOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  STORE_HEALTH_DEFAULTS,
  STORE_HEALTH_DIMENSIONS,
  type GuideStoresResponse,
  type StoreHealthDimension,
  type StoreHealthSnapshot,
} from '@meiliclub/shared';
import {
  SourceOriginBadge,
  StandardDetailPage,
  type StandardDetailMetric,
} from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ADMIN_BRAND_COLORS } from '../../../shared/theme/adminTheme';
import { StoreForm } from '../components/StoreForm';
import { HEALTH_SCOPE_NOTE } from '../../insight/components/StoreHealthPanel';
import { useProfitSharingEngineStatus } from '../../settlement/useProfitSharingEngineStatus';
import { useMasterDataModes } from '../../../shared/hooks/useMasterDataModes';
import { MerchantBindDrawer } from '../../merchant';
import type { LooseValue } from '../../../types/api';

// ─── 类型定义 ────────────────────────────────────────────────────

interface StoreStaffRow {
  id: string;
  externalId: number;
  salerCode: string | null;
  name: string;
  phone: string | null;
  status: string | null;
  isActive: boolean;
  employeeId: string | null;
  sourceUpdatedAt: string | null;
  employee?: {
    id: string;
    name: string;
    wecomUserid: string | null;
    phone: string | null;
    isActive: boolean;
  } | null;
}

interface WecomDeptRow {
  deptId: number;
  name: string;
  parentId: number | null;
  employeeCount: number;
  syncedAt: string;
}

interface StoreDetail {
  id: string;
  name: string;
  code: string | null;
  address: string | null;
  phone: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  latitude: number | null;
  longitude: number | null;
  status: string;
  sort: number;
  remark: string | null;
  liveCodeId: string | null;
  externalId: number | null;
  sourceUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  dealer?: {
    id: string;
    externalId: number;
    dealerCode: string | null;
    name: string;
    level: string;
    phone: string | null;
    contact: string | null;
    province: string | null;
    city: string | null;
    district: string | null;
    isActive: boolean;
  } | null;
  liveCode?: {
    id: string;
    name: string;
    state: string;
    status: string;
    qrUrl: string | null;
    scene: number;
    memberUserids: unknown;
  } | null;
  storeGroupCode?: {
    id: string;
    name: string;
    state: string;
    status: string;
    qrUrl: string | null;
    autoCreateRoom: boolean;
    roomBaseName: string | null;
    roomBaseId: number;
    seedChatIds: unknown;
    updatedAt: string;
    chats?: Array<{
      id: string;
      chatId: string;
      name: string | null;
      ownerUserid: string | null;
      memberCount: number;
      customerCount: number;
      isSeed: boolean;
      status: string;
      syncedAt: string | null;
    }>;
  } | null;
  staff: StoreStaffRow[];
  merchant?: {
    id: string;
    ownerType: string;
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
    updatedAt: string;
    applyments?: Array<{
      id: string;
      businessCode: string;
      applymentId: number | null;
      state: string;
      stateDesc: string | null;
      submittedAt: string | null;
      finishedAt: string | null;
    }>;
  } | null;
  wecomDepartments: WecomDeptRow[];
  counts: {
    staffTotal: number;
    staffActive: number;
    staffPaired: number;
    activeBindings: number;
    orders: number;
    wecomDepts: number;
  };
}

// ─── 常量映射 ────────────────────────────────────────────────────

const DIM_LABELS: Record<StoreHealthDimension, string> = {
  acquisition: '引流',
  visit: '到店',
  performance: '业绩',
  team: '团队',
  customer: '顾客',
};

const GRADE_META: Record<string, { label: string; color: string }> = {
  GREEN: { label: '绿档健康', color: 'success' },
  YELLOW: { label: '黄档关注', color: 'warning' },
  RED: { label: '红档预警', color: 'error' },
  UNKNOWN: { label: '暂无评分', color: 'default' },
};

const MERCHANT_STATE_META: Record<string, { label: string; color: string }> = {
  DRAFT: { label: '草稿', color: 'default' },
  CHECKING: { label: '资料校验中', color: 'processing' },
  ACCOUNT_NEED_VERIFY: { label: '待账户验证', color: 'warning' },
  AUDITING: { label: '审核中', color: 'processing' },
  REJECTED: { label: '已驳回', color: 'error' },
  NEED_SIGN: { label: '待签约', color: 'warning' },
  FINISH: { label: '进件完成', color: 'success' },
  FROZEN: { label: '已冻结', color: 'error' },
  CANCELED: { label: '已作废', color: 'default' },
};

function fmtTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false });
}

function dimColor(score: number | null | undefined): string {
  if (score == null) return '#8C8A9A';
  if (score >= STORE_HEALTH_DEFAULTS.gradeGreen) return '#52c41a';
  if (score >= STORE_HEALTH_DEFAULTS.gradeYellow) return '#faad14';
  return '#ff4d4f';
}

// ─── 主组件 ──────────────────────────────────────────────────────

export function StoreDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { message } = AntApp.useApp();
  const qc = useQueryClient();
  // 普通服务商分账模式隐藏连锁品牌工具箱（入品牌免加接收方）相关展示
  const brandSharingEnabled = useProfitSharingEngineStatus().data?.brandSharingEnabled !== false;
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);

  // 主详情查询
  const detailQuery = useQuery<StoreDetail>({
    queryKey: ['store', 'detail', id],
    queryFn: () => trpc.store.getDetail.query({ id }),
    enabled: Boolean(id),
  });
  const store = detailQuery.data;
  const isItemcodeSynced = store?.externalId != null;
  const { modes } = useMasterDataModes();
  // 主数据托管（item 234）：MONO 下同步门店只读，本地手工门店可编辑
  const isMonoLocked = modes.domains.STORE_DEALER === 'MONO' && isItemcodeSynced;

  // 美导查询（按门店所属经销商或全量过滤出负责本门店的美导）
  const guideStoresQuery = useQuery<GuideStoresResponse>({
    queryKey: ['store-360', store?.id, 'guides', store?.dealer?.externalId],
    queryFn: () =>
      trpc.channel.guide.stores.query(
        store?.dealer?.externalId ? { dealerId: store.dealer.externalId } : {},
      ),
    enabled: Boolean(store?.externalId),
  });

  const storeGuides = useMemo(() => {
    if (!store?.externalId || !guideStoresQuery.data?.guides) return [];
    const extId = store.externalId;
    return guideStoresQuery.data.guides.filter((g) => g.stores.some((s) => s.storeExtId === extId));
  }, [store?.externalId, guideStoresQuery.data]);

  // 近 30 日健康趋势查询
  const healthTrendQuery = useQuery<StoreHealthSnapshot[]>({
    queryKey: ['store-360', store?.id, 'healthTrend', store?.externalId],
    queryFn: () =>
      trpc.dashboard.getStoreHealthTrend.query({
        storeExternalId: String(store!.externalId),
        days: 30,
      }),
    enabled: Boolean(store?.externalId),
  });

  const trendSnapshots = useMemo(
    () => (healthTrendQuery.data ?? []) as StoreHealthSnapshot[],
    [healthTrendQuery.data],
  );
  const latestHealth = trendSnapshots.length > 0 ? trendSnapshots[trendSnapshots.length - 1] : null;
  const trendChartData = useMemo(
    () =>
      trendSnapshots.map((r) => ({
        date: r.date.slice(5),
        totalScore: r.totalScore,
      })),
    [trendSnapshots],
  );

  // 编辑商城扩展配置 Drawer
  const [editDrawerOpen, setEditDrawerOpen] = useState(false);
  const [bindDrawerOpen, setBindDrawerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const openEditDrawer = () => {
    if (!store) return;
    form.resetFields();
    form.setFieldsValue({
      name: store.name,
      code: store.code,
      address: store.address,
      phone: store.phone,
      province: store.province,
      city: store.city,
      district: store.district,
      latitude: store.latitude,
      longitude: store.longitude,
      liveCodeId: store.liveCodeId,
      status: store.status,
      sort: store.sort,
      remark: store.remark,
    });
    setEditDrawerOpen(true);
  };

  const handleSaveEdit = async () => {
    if (!store) return;
    try {
      const values = await form.validateFields();
      setSaving(true);
      await trpc.store.update.mutate({ id: store.id, data: values });
      message.success('门店配置已更新');
      setEditDrawerOpen(false);
      void qc.invalidateQueries({ queryKey: ['store', 'detail', id] });
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return;
      message.error((e as Error)?.message || '保存门店配置失败');
    } finally {
      setSaving(false);
    }
  };

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: ['store', 'detail', id] });
    void qc.invalidateQueries({ queryKey: ['store-360', store?.id] });
  };

  const regionText = store
    ? [store.province, store.city, store.district].filter(Boolean).join(' / ')
    : '';

  const metrics: StandardDetailMetric[] = store
    ? [
        {
          key: 'staff',
          label: '在职美容师（企微已配对）',
          value: `${store.counts.staffPaired} / ${store.counts.staffActive}`,
          suffix: '人',
          hint: `在册总计 ${store.counts.staffTotal} 人`,
        },
        {
          key: 'bindings',
          label: '绑定活跃顾客',
          value: store.counts.activeBindings,
          suffix: '人',
        },
        {
          key: 'orders',
          label: '关联订单',
          value: store.counts.orders,
          suffix: '单',
        },
        {
          key: 'liveCode',
          label: '门店活码',
          value: store.liveCode ? store.liveCode.name : '未绑定',
          valueColor: store.liveCode ? ADMIN_BRAND_COLORS.primary : '#8C8A9A',
        },
        {
          key: 'health',
          label: '最新健康分',
          value: latestHealth?.totalScore != null ? latestHealth.totalScore.toFixed(1) : '—',
          valueColor: dimColor(latestHealth?.totalScore),
          hint: latestHealth
            ? `${GRADE_META[latestHealth.grade]?.label ?? latestHealth.grade}（${latestHealth.date}）`
            : undefined,
        },
      ]
    : [];

  // ─── 表格列 ──────────────────────────────────────────────────

  const staffColumns: ColumnType<StoreStaffRow>[] = [
    { title: '美容师姓名', dataIndex: 'name', width: 130 },
    {
      title: '编号',
      dataIndex: 'salerCode',
      width: 120,
      render: (v: string | null) => v || '—',
    },
    {
      title: '手机号',
      dataIndex: 'phone',
      width: 130,
      render: (v: string | null) => v || '—',
    },
    {
      title: '中台在职状态',
      dataIndex: 'isActive',
      width: 110,
      render: (v: boolean) => (v ? <Tag color="success">在职</Tag> : <Tag>停用</Tag>),
    },
    {
      title: '企微配对状态',
      key: 'pairing',
      width: 220,
      render: (_, row) =>
        row.employee ? (
          <Space size={6}>
            <Tag color="success">已配对</Tag>
            <span>{row.employee.name}</span>
            {row.employee.wecomUserid && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                ({row.employee.wecomUserid})
              </Typography.Text>
            )}
          </Space>
        ) : (
          <Tag color="warning">未配对企微成员</Tag>
        ),
    },
  ];

  const deptColumns: ColumnType<WecomDeptRow>[] = [
    { title: '企微部门名称', dataIndex: 'name' },
    { title: '部门 ID', dataIndex: 'deptId', width: 110 },
    {
      title: '在职成员数',
      dataIndex: 'employeeCount',
      width: 110,
      align: 'right',
      render: (v: number) => `${v} 人`,
    },
    {
      title: '同步时间',
      dataIndex: 'syncedAt',
      width: 170,
      render: (v: string) => fmtTime(v),
    },
  ];

  const merchant = store?.merchant;
  const merchantStateMeta = merchant?.applyState
    ? (MERCHANT_STATE_META[merchant.applyState] ?? { label: merchant.applyState, color: 'default' })
    : null;

  return (
    <>
      <StandardDetailPage
        loading={detailQuery.isLoading}
        notFound={!detailQuery.isLoading && (!store || detailQuery.isError)}
        notFoundDescription="门店档案不存在或已停用删除"
        backPath="/stores"
        backLabel="返回门店列表"
        avatar={
          <Avatar
            size={48}
            icon={<ShopOutlined />}
            style={{ backgroundColor: ADMIN_BRAND_COLORS.primary }}
          />
        }
        title={store?.name ?? '门店详情'}
        subtitle={
          store && (
            <Space size={12} wrap>
              {store.code && <span>编码：{store.code}</span>}
              {regionText && <span>地区：{regionText}</span>}
              {store.address && <span>地址：{store.address}</span>}
            </Space>
          )
        }
        status={
          store &&
          (store.status === 'ACTIVE' ? (
            <Tag color="green">营业中</Tag>
          ) : (
            <Tag color="default">已停业</Tag>
          ))
        }
        originBadge={
          isItemcodeSynced ? (
            <SourceOriginBadge source="itemcode" syncedAt={store?.sourceUpdatedAt} />
          ) : (
            <Tag>本地自建门店</Tag>
          )
        }
        banner={
          isMonoLocked ? (
            <Alert
              type="warning"
              showIcon
              message="主数据托管模式：由 Mono 同步，本页只读"
              description="该门店由上游 Mono 主数据同步维护，MONO 模式下整行只读；请到 Mono 修改，或将主数据托管模式切回 LOCAL。"
            />
          ) : isItemcodeSynced ? (
            <Alert
              type="info"
              showIcon
              message="基础档案同步自一物一码中台，新增、迁属、停用请在一物一码后台操作；此处仅维护美丽俱乐部商城侧扩展配置"
            />
          ) : undefined
        }
        extra={
          store && (
            <Space wrap>
              <Button icon={<ReloadOutlined />} onClick={refreshAll}>
                刷新
              </Button>
              <PermissionGuard permission="store:update">
                <Tooltip title={isMonoLocked ? '由 Mono 同步维护，只读' : undefined}>
                  <Button
                    type="primary"
                    icon={<EditOutlined />}
                    disabled={isMonoLocked}
                    onClick={openEditDrawer}
                  >
                    编辑商城扩展配置
                  </Button>
                </Tooltip>
              </PermissionGuard>
            </Space>
          )
        }
        metrics={metrics}
        tabs={
          store
            ? [
                {
                  key: 'overview',
                  label: '基础与中台档案',
                  icon: <ShopOutlined />,
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <Card size="small" title="门店主档与位置信息">
                        <Descriptions bordered size="small" column={{ xs: 1, md: 2, lg: 3 }}>
                          <Descriptions.Item label="门店名称">{store.name}</Descriptions.Item>
                          <Descriptions.Item label="门店编码">
                            {store.code || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="营业状态">
                            {store.status === 'ACTIVE' ? (
                              <Tag color="green">营业中</Tag>
                            ) : (
                              <Tag>已停业</Tag>
                            )}
                          </Descriptions.Item>
                          <Descriptions.Item label="所属经销商">
                            {store.dealer ? (
                              <Space size={6}>
                                <span>{store.dealer.name}</span>
                                <Tag>{store.dealer.level}</Tag>
                                {store.dealer.dealerCode && (
                                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                    #{store.dealer.dealerCode}
                                  </Typography.Text>
                                )}
                              </Space>
                            ) : (
                              '—'
                            )}
                          </Descriptions.Item>
                          <Descriptions.Item label="联系电话">
                            {store.phone || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="一物一码外部 ID">
                            {store.externalId != null ? `#${store.externalId}` : '本地门店'}
                          </Descriptions.Item>
                          <Descriptions.Item label="所在省市区">
                            {regionText || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="经纬度坐标">
                            {store.latitude != null && store.longitude != null
                              ? `${store.latitude.toFixed(6)}, ${store.longitude.toFixed(6)}`
                              : '缺坐标（区域码无法就近匹配）'}
                          </Descriptions.Item>
                          <Descriptions.Item label="源端同步时间">
                            {fmtTime(store.sourceUpdatedAt)}
                          </Descriptions.Item>
                          <Descriptions.Item label="详细地址" span={3}>
                            {store.address || '—'}
                          </Descriptions.Item>
                        </Descriptions>
                      </Card>

                      <Card
                        size="small"
                        title="美丽俱乐部商城侧扩展配置"
                        extra={
                          <PermissionGuard permission="store:update">
                            <Tooltip title={isMonoLocked ? '由 Mono 同步维护，只读' : undefined}>
                              <Button
                                type="link"
                                size="small"
                                disabled={isMonoLocked}
                                onClick={openEditDrawer}
                              >
                                编辑扩展配置
                              </Button>
                            </Tooltip>
                          </PermissionGuard>
                        }
                      >
                        <Descriptions bordered size="small" column={{ xs: 1, md: 2 }}>
                          <Descriptions.Item label="绑定门店活码">
                            {store.liveCode ? (
                              <Tag color="purple">{store.liveCode.name}</Tag>
                            ) : (
                              <Tag>未绑定</Tag>
                            )}
                          </Descriptions.Item>
                          <Descriptions.Item label="展示排序">{store.sort}</Descriptions.Item>
                          <Descriptions.Item label="运营备注" span={2}>
                            {store.remark || '—'}
                          </Descriptions.Item>
                        </Descriptions>
                      </Card>
                    </Space>
                  ),
                },
                {
                  key: 'staff',
                  label: '人员、美导与企微部门',
                  icon: <TeamOutlined />,
                  count: store.counts.staffActive,
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <Card
                        size="small"
                        title={`店内美容师及企微配对（${store.counts.staffPaired}/${store.counts.staffActive} 已配对）`}
                        extra={<Link to="/channel-org?tab=beauticians">前往美容师配对管理</Link>}
                      >
                        <Table<StoreStaffRow>
                          size="small"
                          rowKey="id"
                          dataSource={store.staff}
                          columns={staffColumns}
                          pagination={{ pageSize: 20, hideOnSinglePage: true }}
                          locale={{ emptyText: <Empty description="暂无店内美容师档案" /> }}
                        />
                      </Card>

                      <Card
                        size="small"
                        title="负责该门店的美导"
                        extra={<Link to="/channel-org?tab=dealers-guides">查看全部美导与门店</Link>}
                      >
                        {!isItemcodeSynced ? (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="本地自建门店无一物一码美导归属关系"
                          />
                        ) : guideStoresQuery.isLoading ? (
                          <Spin size="small" />
                        ) : guideStoresQuery.isError ? (
                          <Alert
                            type="warning"
                            showIcon
                            message="美导关系暂不可用（一物一码开放通道查询失败）"
                          />
                        ) : storeGuides.length === 0 ? (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="暂未配置负责该门店的美导"
                          />
                        ) : (
                          <Space wrap size={8}>
                            {storeGuides.map((g) => (
                              <Tag key={g.guideExtId} color="purple">
                                {g.name}
                                {g.guideCode ? `（${g.guideCode}）` : ''}
                                {g.ownerType === 'HQ'
                                  ? ' · 总部'
                                  : g.dealerName
                                    ? ` · ${g.dealerName}`
                                    : ''}
                              </Tag>
                            ))}
                          </Space>
                        )}
                      </Card>

                      <Card
                        size="small"
                        title={`关联企微部门映射（${store.wecomDepartments.length} 个部门）`}
                        extra={<Link to="/channel-org?tab=dept-mapping">管理企微部门映射</Link>}
                      >
                        <Table<WecomDeptRow>
                          size="small"
                          rowKey="deptId"
                          dataSource={store.wecomDepartments}
                          columns={deptColumns}
                          pagination={false}
                          locale={{
                            emptyText: (
                              <Empty description="尚未映射企微部门，可前往「企微部门映射」完成绑定" />
                            ),
                          }}
                        />
                      </Card>
                    </Space>
                  ),
                },
                {
                  key: 'channel',
                  label: '获客码与商户进件',
                  icon: <QrcodeOutlined />,
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <Card
                        size="small"
                        title="门店活码状态"
                        extra={<Link to="/live-codes?tab=store">前往门店活码管理</Link>}
                      >
                        {store.liveCode ? (
                          <div
                            style={{
                              display: 'flex',
                              gap: 24,
                              flexWrap: 'wrap',
                              alignItems: 'flex-start',
                            }}
                          >
                            <div style={{ flex: 1, minWidth: 260 }}>
                              <Descriptions bordered size="small" column={1}>
                                <Descriptions.Item label="活码名称">
                                  {store.liveCode.name}
                                </Descriptions.Item>
                                <Descriptions.Item label="运行状态">
                                  {store.liveCode.status === 'ACTIVE' ? (
                                    <Tag color="success">启用中</Tag>
                                  ) : (
                                    <Tag>已停用</Tag>
                                  )}
                                </Descriptions.Item>
                                <Descriptions.Item label="渠道归因标识">
                                  <Typography.Text code>{store.liveCode.state}</Typography.Text>
                                </Descriptions.Item>
                                <Descriptions.Item label="接待成员数">
                                  {Array.isArray(store.liveCode.memberUserids)
                                    ? `${store.liveCode.memberUserids.length} 人`
                                    : '—'}
                                </Descriptions.Item>
                              </Descriptions>
                            </div>
                            {store.liveCode.qrUrl && (
                              <div style={{ textAlign: 'center' }}>
                                <Image
                                  width={156}
                                  src={store.liveCode.qrUrl}
                                  alt={`${store.name} 活码二维码`}
                                  style={{ borderRadius: 8, border: '1px solid #ECECF2' }}
                                />
                                <div style={{ marginTop: 8 }}>
                                  <Button
                                    size="small"
                                    icon={<DownloadOutlined />}
                                    href={store.liveCode.qrUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    下载活码二维码
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="该门店尚未绑定门店活码（未绑定时无法参与区域码就近分流）"
                          >
                            <Link to="/live-codes?tab=store">
                              <Button type="primary" size="small">
                                前往生成或绑定门店活码
                              </Button>
                            </Link>
                          </Empty>
                        )}
                      </Card>

                      <Card
                        size="small"
                        title="门店客户群"
                        extra={<Link to="/live-codes?tab=group">门店群管理</Link>}
                      >
                        {store.storeGroupCode ? (
                          (() => {
                            const gc = store.storeGroupCode;
                            const activeChats = (gc.chats ?? []).filter(
                              (c) => c.status === 'NORMAL',
                            );
                            const totalMembers = activeChats.reduce(
                              (sum, c) => sum + (c.memberCount ?? 0),
                              0,
                            );
                            const totalCustomers = activeChats.reduce(
                              (sum, c) => sum + (c.customerCount ?? 0),
                              0,
                            );
                            const seedCount = Array.isArray(gc.seedChatIds)
                              ? gc.seedChatIds.length
                              : 0;
                            return (
                              <div
                                style={{
                                  display: 'flex',
                                  gap: 24,
                                  flexWrap: 'wrap',
                                  alignItems: 'flex-start',
                                }}
                              >
                                <div style={{ flex: 1, minWidth: 260 }}>
                                  <Descriptions bordered size="small" column={1}>
                                    <Descriptions.Item label="配置名">{gc.name}</Descriptions.Item>
                                    <Descriptions.Item label="运行状态">
                                      {gc.status === 'ACTIVE' ? (
                                        <Tag color="success">启用中</Tag>
                                      ) : (
                                        <Tag>已停用</Tag>
                                      )}
                                    </Descriptions.Item>
                                    <Descriptions.Item label="当前群数 / 总人数">
                                      {`${activeChats.length} 群 / ${totalMembers} 人（外部客户 ${totalCustomers} 人）`}
                                    </Descriptions.Item>
                                    <Descriptions.Item label="种子群数">
                                      {seedCount} 个
                                    </Descriptions.Item>
                                    <Descriptions.Item label="满员自动扩群">
                                      {gc.autoCreateRoom
                                        ? `${gc.roomBaseName ?? '-'} + 序号（起始 ${gc.roomBaseId ?? 1}）`
                                        : '未开启'}
                                    </Descriptions.Item>
                                    <Descriptions.Item label="回传 state">
                                      <Typography.Text code>{gc.state}</Typography.Text>
                                    </Descriptions.Item>
                                  </Descriptions>
                                </div>
                                {gc.qrUrl && gc.status === 'ACTIVE' && (
                                  <div style={{ textAlign: 'center' }}>
                                    <Image
                                      width={156}
                                      src={gc.qrUrl}
                                      alt={`${store.name} 门店客户群二维码`}
                                      style={{ borderRadius: 8, border: '1px solid #ECECF2' }}
                                    />
                                    <div style={{ marginTop: 8 }}>
                                      <Button
                                        size="small"
                                        icon={<DownloadOutlined />}
                                        href={gc.qrUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                      >
                                        下载群二维码
                                      </Button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()
                        ) : (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="该门店尚未配置客户群码（客户扫码进门店客户群，满员由企微自动扩群）"
                          >
                            <Link to="/live-codes?tab=group">
                              <Button type="primary" size="small">
                                前往获客码中心-门店群
                              </Button>
                            </Link>
                          </Empty>
                        )}
                      </Card>

                      <Card
                        size="small"
                        title="微信支付商户进件状态"
                        extra={
                          <Space size={12}>
                            <PermissionGuard permission="merchant:manage">
                              <Button
                                type="link"
                                size="small"
                                style={{ padding: 0, height: 'auto' }}
                                onClick={() => setBindDrawerOpen(true)}
                              >
                                {merchant ? '修改商户绑定' : '绑定已有特约商户 / 标记直营'}
                              </Button>
                            </PermissionGuard>
                            <Link to="/merchants">前往商户进件台账</Link>
                          </Space>
                        }
                      >
                        {merchant ? (
                          <Descriptions bordered size="small" column={{ xs: 1, md: 2 }}>
                            <Descriptions.Item label="经营与收款模式">
                              {merchant.isDirectOperated ? (
                                <Tag color="cyan">品牌直营店（共用品牌主商户号）</Tag>
                              ) : merchant.bindSource === 'MANUAL_BIND' ? (
                                <Tag color="gold">手工绑定已有特约商户</Tag>
                              ) : (
                                <Tag color="blue">特约商户在线进件</Tag>
                              )}
                            </Descriptions.Item>
                            <Descriptions.Item label="进件状态">
                              {merchant.isDirectOperated ? (
                                <Tag color="cyan">直营免进件</Tag>
                              ) : merchantStateMeta ? (
                                <Tag color={merchantStateMeta.color}>{merchantStateMeta.label}</Tag>
                              ) : (
                                <Tag>未提交进件</Tag>
                              )}
                            </Descriptions.Item>
                            <Descriptions.Item label="商户简称">
                              {merchant.merchantShortname || '—'}
                            </Descriptions.Item>
                            <Descriptions.Item label="特约商户号">
                              {merchant.isDirectOperated
                                ? '共用品牌主商户号'
                                : merchant.subMchid || '—'}
                            </Descriptions.Item>
                            {brandSharingEnabled && (
                              <Descriptions.Item label="品牌工具箱入品牌">
                                {merchant.isDirectOperated ? (
                                  <Tag color="cyan">直营免配置</Tag>
                                ) : merchant.brandStoreJoined ? (
                                  <Tag color="success">已加入本品牌（免加分账接收方）</Tag>
                                ) : (
                                  <Tag>未加入</Tag>
                                )}
                              </Descriptions.Item>
                            )}
                            <Descriptions.Item label="分账接收方状态">
                              {merchant.isDirectOperated ? (
                                <Tag color="cyan">直营免分账</Tag>
                              ) : brandSharingEnabled && merchant.brandStoreJoined ? (
                                <Tag color="success">已入品牌免加</Tag>
                              ) : merchant.profitSharingStatus === 'RECEIVER_ADDED' ? (
                                <Tag color="success">已配置接收方</Tag>
                              ) : (
                                <Tag color="default">未配置</Tag>
                              )}
                            </Descriptions.Item>
                            <Descriptions.Item label="商户全称" span={2}>
                              {merchant.merchantFullName || '—'}
                            </Descriptions.Item>
                          </Descriptions>
                        ) : (
                          <Empty
                            image={Empty.PRESENTED_IMAGE_SIMPLE}
                            description="该门店尚未提交特约商户进件，也未标记为品牌直营店"
                          >
                            <Link to="/merchants">
                              <Button type="primary" size="small">
                                前往商户进件管理
                              </Button>
                            </Link>
                          </Empty>
                        )}
                      </Card>
                    </Space>
                  ),
                },
                {
                  key: 'health',
                  label: '门店健康趋势',
                  icon: <FundOutlined />,
                  permission: 'dashboard:read',
                  children: !isItemcodeSynced ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="仅同步自一物一码中台的门店参与每日五维健康度评分"
                    />
                  ) : healthTrendQuery.isLoading ? (
                    <Spin style={{ display: 'block', margin: '48px auto' }} />
                  ) : !latestHealth ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="近 30 日暂无该门店健康快照"
                    >
                      <Link to="/store-health">
                        <Button size="small">前往门店健康度看板</Button>
                      </Link>
                    </Empty>
                  ) : (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <Card
                        size="small"
                        title={
                          <Space>
                            <span>最新健康评分（{latestHealth.date}）</span>
                            <Tag color={GRADE_META[latestHealth.grade]?.color ?? 'default'}>
                              {GRADE_META[latestHealth.grade]?.label ?? latestHealth.grade}
                            </Tag>
                            {latestHealth.totalScore != null && (
                              <Typography.Text
                                strong
                                style={{ color: dimColor(latestHealth.totalScore) }}
                              >
                                综合分 {latestHealth.totalScore.toFixed(1)}
                              </Typography.Text>
                            )}
                          </Space>
                        }
                        extra={<Link to="/store-health">查看全量门店健康榜</Link>}
                      >
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
                            gap: 12,
                          }}
                        >
                          {STORE_HEALTH_DIMENSIONS.map((dim) => {
                            const score = latestHealth.fiveScores?.[dim] ?? null;
                            return (
                              <Card
                                key={dim}
                                size="small"
                                style={{ textAlign: 'center', background: '#FAF9FD' }}
                              >
                                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                  {DIM_LABELS[dim]}
                                </Typography.Text>
                                <div
                                  style={{
                                    marginTop: 4,
                                    fontSize: 22,
                                    fontWeight: 600,
                                    color: dimColor(score),
                                  }}
                                >
                                  {score != null ? score : '缺'}
                                </div>
                              </Card>
                            );
                          })}
                        </div>
                      </Card>

                      <Card size="small" title="近 30 日综合健康分趋势">
                        <ResponsiveContainer width="100%" height={240}>
                          <LineChart data={trendChartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                            <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                            <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                            <ChartTooltip />
                            <Line
                              type="monotone"
                              dataKey="totalScore"
                              name="综合分"
                              stroke={ADMIN_BRAND_COLORS.primary}
                              strokeWidth={2}
                              dot={{ r: 2 }}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          口径：{HEALTH_SCOPE_NOTE}
                        </Typography.Text>
                      </Card>
                    </Space>
                  ),
                },
              ]
            : undefined
        }
      />

      {/* 编辑门店扩展配置：右侧宽 Drawer（640px） */}
      <Drawer
        title={`编辑门店配置 · ${store?.name ?? ''}`}
        placement="right"
        width={640}
        open={editDrawerOpen}
        onClose={() => setEditDrawerOpen(false)}
        destroyOnClose
        extra={
          <Space>
            <Button onClick={() => setEditDrawerOpen(false)}>取消</Button>
            <Button type="primary" loading={saving} onClick={() => void handleSaveEdit()}>
              保存
            </Button>
          </Space>
        }
      >
        {isItemcodeSynced && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message="基础档案以一物一码中台为准；建议此处重点维护活码绑定、坐标、排序与运营备注。"
          />
        )}
        <StoreForm
          form={form}
          isEdit
          record={store as unknown as Record<string, unknown> | undefined}
        />
      </Drawer>

      {store && (
        <MerchantBindDrawer
          open={bindDrawerOpen}
          onClose={() => setBindDrawerOpen(false)}
          onSuccess={() => void qc.invalidateQueries({ queryKey: ['store', 'detail', id] })}
          lockTarget={{ ownerType: 'STORE', targetId: store.id, targetLabel: store.name }}
        />
      )}
    </>
  );
}
