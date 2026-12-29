import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  GiftOutlined,
  PlusOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import {
  WELCOME_GIFT_ELIGIBILITY_META,
  type WelcomeGiftEligibilityMode,
  type WelcomeGiftPackStatus,
  type WelcomeGiftSkippedItem,
} from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { OSSUpload } from '../../../shared/components/OSSUpload';

interface PackItemTemplate {
  id: string;
  name: string;
  kind: 'REDEEM' | 'STORE_VISIT' | 'MALL_DISCOUNT';
  status: string;
  discountFen: number;
  minOrderFen: number;
  displayPriceFen: number;
  applyScopeType: string;
  totalCount: number | null;
  issuedCount: number;
  remaining: number | null;
  validDays: number;
  validityType: string;
  productName: string | null;
}

interface WelcomeGiftPackRecord {
  id: string;
  name: string;
  title: string;
  subtitle: string | null;
  coverImage: string | null;
  status: WelcomeGiftPackStatus;
  eligibilityMode: WelcomeGiftEligibilityMode;
  eligibilityDays: number | null;
  requirePhone: boolean;
  showHomePopup: boolean;
  showHomeEntry: boolean;
  startAt: string | null;
  endAt: string | null;
  claimsCount: number;
  updatedAt: string;
  items: Array<{
    id: string;
    couponTemplateId: string;
    quantity: number;
    sort: number;
    template: PackItemTemplate;
  }>;
}

interface ClaimRecord {
  id: string;
  packId: string;
  packName: string;
  userId: string;
  userNickname: string;
  userPhone: string | null;
  source: string;
  couponCount: number;
  skippedItems: WelcomeGiftSkippedItem[];
  claimedAt: string;
}

interface TemplateOption {
  id: string;
  name: string;
  kind: 'REDEEM' | 'STORE_VISIT' | 'MALL_DISCOUNT';
  status: string;
  discountFen: number;
  minOrderFen: number;
  displayPriceFen: number;
  totalCount: number | null;
  _count?: { coupons: number };
}

interface DraftItem {
  couponTemplateId: string;
  quantity: number;
}

const STATUS_META: Record<WelcomeGiftPackStatus, { label: string; color: string }> = {
  DRAFT: { label: '草稿', color: 'default' },
  ACTIVE: { label: '启用中', color: 'success' },
  ARCHIVED: { label: '已归档', color: 'warning' },
};

const KIND_META: Record<string, { label: string; color: string }> = {
  MALL_DISCOUNT: { label: '商城抵扣券', color: 'magenta' },
  STORE_VISIT: { label: '到店体验券', color: 'purple' },
  REDEEM: { label: '0元兑换卡', color: 'blue' },
};

const SOURCE_LABELS: Record<string, string> = {
  WELCOME_CARD: '企微欢迎语卡片',
  HOME_POPUP: '首页弹窗',
  HOME_ENTRY: '首页入口',
  DIRECT: '活动页直达',
  welcome: '企微欢迎语卡片',
};

function fmtFen(fen?: number | null): string {
  const n = fen ?? 0;
  return n % 100 === 0 ? `¥${n / 100}` : `¥${(n / 100).toFixed(2)}`;
}

function describeTemplateBrief(
  t: Pick<PackItemTemplate, 'kind' | 'discountFen' | 'minOrderFen' | 'displayPriceFen'>,
): string {
  if (t.kind === 'MALL_DISCOUNT') {
    return t.minOrderFen > 0
      ? `满${fmtFen(t.minOrderFen)}减${fmtFen(t.discountFen)}`
      : `立减${fmtFen(t.discountFen)}`;
  }
  if (t.kind === 'STORE_VISIT') {
    return t.displayPriceFen > 0 ? `价值${fmtFen(t.displayPriceFen)}` : '到店体验';
  }
  return '0元兑换';
}

export function WelcomeGiftListPage() {
  const { message } = AntApp.useApp();
  const [packs, setPacks] = useState<WelcomeGiftPackRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<WelcomeGiftPackStatus | undefined>();
  const [search, setSearch] = useState('');

  // 模板候选池
  const [templates, setTemplates] = useState<TemplateOption[]>([]);

  // 编辑/新建抽屉
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<WelcomeGiftPackRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [addingTemplateId, setAddingTemplateId] = useState<string | undefined>();

  // 领取记录抽屉
  const [claimsPack, setClaimsPack] = useState<WelcomeGiftPackRecord | null>(null);
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [claimsTotal, setClaimsTotal] = useState(0);
  const [claimsPage, setClaimsPage] = useState(1);
  const [claimsLoading, setClaimsLoading] = useState(false);

  const templateMap = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);

  const loadPacks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getTrpcClient().welcomeGift.list.query({
        page: 1,
        pageSize: 50,
        status: statusFilter,
        search: search.trim() || undefined,
      });
      setPacks((res.items ?? []) as unknown as WelcomeGiftPackRecord[]);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载新人礼列表失败');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, message]);

  const loadTemplates = useCallback(async () => {
    try {
      const res = await getTrpcClient().coupon.template.getMany.query({ page: 1, limit: 200 });
      setTemplates((res.items ?? []) as unknown as TemplateOption[]);
    } catch {
      // 静默
    }
  }, []);

  useEffect(() => {
    void loadPacks();
  }, [loadPacks]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const loadClaims = useCallback(
    async (packId: string, page = 1) => {
      setClaimsLoading(true);
      try {
        const res = await getTrpcClient().welcomeGift.claims.query({
          packId,
          page,
          pageSize: 20,
        });
        setClaims((res.items ?? []) as unknown as ClaimRecord[]);
        setClaimsTotal(res.total ?? 0);
        setClaimsPage(page);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '加载领取记录失败');
      } finally {
        setClaimsLoading(false);
      }
    },
    [message],
  );

  function openCreate() {
    setEditing(null);
    setDraftItems([]);
    setAddingTemplateId(undefined);
    form.resetFields();
    form.setFieldsValue({
      status: 'DRAFT',
      eligibilityMode: 'ONCE_EVER',
      requirePhone: false,
      showHomePopup: true,
      showHomeEntry: true,
    });
    setDrawerOpen(true);
  }

  function openEdit(record: WelcomeGiftPackRecord) {
    setEditing(record);
    setDraftItems(
      record.items.map((item) => ({
        couponTemplateId: item.couponTemplateId,
        quantity: item.quantity,
      })),
    );
    setAddingTemplateId(undefined);
    form.setFieldsValue({
      name: record.name,
      title: record.title,
      subtitle: record.subtitle ?? '',
      coverImage: record.coverImage ?? '',
      status: record.status,
      eligibilityMode: record.eligibilityMode,
      eligibilityDays: record.eligibilityDays ?? 7,
      requirePhone: record.requirePhone,
      showHomePopup: record.showHomePopup,
      showHomeEntry: record.showHomeEntry,
      timeRange:
        record.startAt && record.endAt ? [dayjs(record.startAt), dayjs(record.endAt)] : undefined,
    });
    setDrawerOpen(true);
  }

  function addDraftItem() {
    if (!addingTemplateId) return;
    if (draftItems.some((i) => i.couponTemplateId === addingTemplateId)) {
      message.warning('该券模板已在组合中，请直接调整数量');
      return;
    }
    setDraftItems((prev) => [...prev, { couponTemplateId: addingTemplateId, quantity: 1 }]);
    setAddingTemplateId(undefined);
  }

  function moveDraftItem(idx: number, delta: -1 | 1) {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= draftItems.length) return;
    const copy = [...draftItems];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    setDraftItems(copy);
  }

  async function handleSave() {
    const values = await form.validateFields();
    if (values.status === 'ACTIVE' && draftItems.length === 0) {
      message.error('启用新人礼前请至少添加 1 张券模板');
      return;
    }
    const range = values.timeRange as [Dayjs, Dayjs] | undefined;
    const payload = {
      name: values.name.trim(),
      title: values.title.trim(),
      subtitle: values.subtitle?.trim() || null,
      coverImage: values.coverImage?.trim() || null,
      status: values.status as WelcomeGiftPackStatus,
      eligibilityMode: values.eligibilityMode as WelcomeGiftEligibilityMode,
      eligibilityDays:
        values.eligibilityMode === 'REGISTERED_WITHIN_DAYS'
          ? Number(values.eligibilityDays || 7)
          : null,
      requirePhone: Boolean(values.requirePhone),
      showHomePopup: Boolean(values.showHomePopup),
      showHomeEntry: Boolean(values.showHomeEntry),
      startAt: range?.[0] ? range[0].toISOString() : null,
      endAt: range?.[1] ? range[1].toISOString() : null,
      items: draftItems.map((item, idx) => ({
        couponTemplateId: item.couponTemplateId,
        quantity: item.quantity,
        sort: idx,
      })),
    };

    setSaving(true);
    try {
      if (editing) {
        await getTrpcClient().welcomeGift.update.mutate({ id: editing.id, data: payload });
        message.success('新人礼活动已更新');
      } else {
        await getTrpcClient().welcomeGift.create.mutate({ data: payload });
        message.success('新人礼活动已创建');
      }
      setDrawerOpen(false);
      await loadPacks();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleSetStatus(record: WelcomeGiftPackRecord, status: WelcomeGiftPackStatus) {
    try {
      await getTrpcClient().welcomeGift.setStatus.mutate({ id: record.id, status });
      message.success(status === 'ACTIVE' ? '已启用' : '已归档停用');
      await loadPacks();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '状态切换失败');
    }
  }

  async function handleDelete(record: WelcomeGiftPackRecord) {
    try {
      await getTrpcClient().welcomeGift.delete.mutate({ id: record.id });
      message.success('已删除');
      await loadPacks();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  }

  const eligibilityModeWatch = Form.useWatch('eligibilityMode', form);

  const columns: ColumnType<WelcomeGiftPackRecord>[] = [
    {
      title: '活动名称 / 展示标题',
      key: 'name',
      width: 220,
      render: (_, r) => (
        <div>
          <Typography.Text strong>{r.name}</Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {r.title}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '多券组合',
      key: 'items',
      width: 320,
      render: (_, r) =>
        r.items.length === 0 ? (
          <Typography.Text type="secondary">暂未配置券模板</Typography.Text>
        ) : (
          <Space size={[4, 4]} wrap>
            {r.items.map((item) => {
              const kind = KIND_META[item.template.kind];
              const remText =
                item.template.remaining == null ? '不限' : `余${item.template.remaining}`;
              return (
                <Tooltip
                  key={item.id}
                  title={`${item.template.name}（${describeTemplateBrief(item.template)}，${remText}，状态：${item.template.status}）`}
                >
                  <Tag color={item.template.status === 'ACTIVE' ? kind?.color : 'default'}>
                    {item.template.name} ×{item.quantity}
                  </Tag>
                </Tooltip>
              );
            })}
          </Space>
        ),
    },
    {
      title: '领取资格与防刷',
      key: 'eligibility',
      width: 210,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Typography.Text style={{ fontSize: 12 }}>
            {WELCOME_GIFT_ELIGIBILITY_META[r.eligibilityMode]?.label ?? r.eligibilityMode}
            {r.eligibilityMode === 'REGISTERED_WITHIN_DAYS' && r.eligibilityDays
              ? `（${r.eligibilityDays}天）`
              : ''}
          </Typography.Text>
          <Space size={4}>
            {r.requirePhone ? <Tag color="orange">需绑手机防刷</Tag> : <Tag>免绑手机</Tag>}
            {r.showHomePopup && <Tag color="purple">首页弹窗</Tag>}
            {r.showHomeEntry && <Tag color="geekblue">首页入口</Tag>}
          </Space>
        </Space>
      ),
    },
    {
      title: '已领人次',
      dataIndex: 'claimsCount',
      key: 'claimsCount',
      width: 90,
      render: (v: number, r) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0 }}
          onClick={() => {
            setClaimsPack(r);
            void loadClaims(r.id, 1);
          }}
        >
          {v} 人
        </Button>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (s: WelcomeGiftPackStatus) => (
        <Tag color={STATUS_META[s]?.color}>{STATUS_META[s]?.label ?? s}</Tag>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 220,
      render: (_, r) => (
        <Space size="small">
          <Button type="link" size="small" onClick={() => openEdit(r)}>
            编辑
          </Button>
          {r.status !== 'ACTIVE' ? (
            <Button type="link" size="small" onClick={() => handleSetStatus(r, 'ACTIVE')}>
              启用
            </Button>
          ) : (
            <Button type="link" size="small" onClick={() => handleSetStatus(r, 'ARCHIVED')}>
              归档
            </Button>
          )}
          <Button
            type="link"
            size="small"
            icon={<UnorderedListOutlined />}
            onClick={() => {
              setClaimsPack(r);
              void loadClaims(r.id, 1);
            }}
          >
            记录
          </Button>
          {r.claimsCount === 0 && (
            <Popconfirm title="确定删除该新人礼活动？" onConfirm={() => handleDelete(r)}>
              <Button type="link" size="small" danger>
                删除
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const claimColumns: ColumnType<ClaimRecord>[] = [
    {
      title: '顾客',
      key: 'user',
      render: (_, r) => (
        <div>
          <div>{r.userNickname}</div>
          {r.userPhone && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {r.userPhone}
            </Typography.Text>
          )}
        </div>
      ),
    },
    {
      title: '触达入口',
      dataIndex: 'source',
      key: 'source',
      render: (s: string) => <Tag>{SOURCE_LABELS[s] ?? s}</Tag>,
    },
    {
      title: '到账券数',
      dataIndex: 'couponCount',
      key: 'couponCount',
      render: (n: number) => `${n} 张`,
    },
    {
      title: '跳过提示',
      key: 'skipped',
      render: (_, r) =>
        r.skippedItems.length === 0 ? (
          <Typography.Text type="secondary">全部发齐</Typography.Text>
        ) : (
          <Space direction="vertical" size={2}>
            {r.skippedItems.map((s, idx) => (
              <Tag key={idx} color="warning">
                {s.templateName}：{s.reason}
              </Tag>
            ))}
          </Space>
        ),
    },
    {
      title: '领取时间',
      dataIndex: 'claimedAt',
      key: 'claimedAt',
      render: (v: string) => dayjs(v).format('YYYY-MM-DD HH:mm:ss'),
    },
  ];

  const availableTemplateOptions = templates.map((t) => {
    const issued = t._count?.coupons ?? 0;
    const rem = t.totalCount == null ? '不限量' : `余 ${Math.max(0, t.totalCount - issued)}`;
    const kindLabel = KIND_META[t.kind]?.label ?? t.kind;
    return {
      value: t.id,
      label: `[${kindLabel}] ${t.name} · ${describeTemplateBrief(t)}（${rem}${t.status !== 'ACTIVE' ? ` / ${t.status}` : ''}）`,
      disabled: draftItems.some((i) => i.couponTemplateId === t.id),
    };
  });

  return (
    <div style={{ padding: 24 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <Typography.Title level={4} style={{ margin: 0 }}>
            <GiftOutlined style={{ marginRight: 8 }} />
            新人礼活动
          </Typography.Title>
          <Typography.Text type="secondary">
            独立配置多券组合包（如：商城实物抵扣/免兑券 +
            到店护肤体验券），支持一键领取，并可被加好友欢迎语与小程序首页弹窗复用
          </Typography.Text>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          新建新人礼
        </Button>
      </div>

      <Space style={{ marginBottom: 16 }} wrap>
        <Input.Search
          placeholder="搜索活动名称或标题"
          allowClear
          style={{ width: 240 }}
          onSearch={(val) => setSearch(val)}
          onChange={(e) => {
            if (!e.target.value) setSearch('');
          }}
        />
        <Select
          placeholder="状态筛选"
          allowClear
          style={{ width: 140 }}
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'DRAFT', label: '草稿' },
            { value: 'ACTIVE', label: '启用中' },
            { value: 'ARCHIVED', label: '已归档' },
          ]}
        />
      </Space>

      <Table<WelcomeGiftPackRecord>
        rowKey="id"
        loading={loading}
        dataSource={packs}
        columns={columns}
        pagination={false}
      />

      {/* 新建 / 编辑 Drawer */}
      <Drawer
        title={editing ? `编辑新人礼 - ${editing.name}` : '新建新人礼'}
        width={680}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        destroyOnClose
        extra={
          <Space>
            <Button onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button type="primary" loading={saving} onClick={handleSave}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="活动名称（后台识别）"
            rules={[{ required: true, message: '请输入活动名称' }]}
          >
            <Input placeholder="如：2026 春季新人礼双券包" maxLength={60} />
          </Form.Item>
          <Form.Item
            name="title"
            label="展示主标题（顾客卡片/落地页可见）"
            rules={[{ required: true, message: '请输入展示主标题' }]}
          >
            <Input placeholder="如：新人专属双重大礼 · 一键领取" maxLength={64} />
          </Form.Item>
          <Form.Item name="subtitle" label="副标题（可选）">
            <Input placeholder="如：含精选实物抵扣券 + 到店护肤体验券" maxLength={120} />
          </Form.Item>
          <Form.Item
            name="coverImage"
            label="封面图（欢迎语小程序卡片 & 落地页主视觉，留空用默认封面）"
          >
            <OSSUpload type="news_banner" />
          </Form.Item>

          {/* 多券组合编辑器 */}
          <Form.Item
            label="多券组合配置"
            required
            tooltip="可自由混配商城抵扣券、到店体验券与 0 元兑换卡；子券若缺货或停用，领取时自动跳过并发放其余可用券"
          >
            <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="选择要加入礼包的券模板"
                value={addingTemplateId}
                onChange={setAddingTemplateId}
                options={availableTemplateOptions}
                style={{ width: '100%' }}
              />
              <Button type="primary" onClick={addDraftItem} disabled={!addingTemplateId}>
                添加
              </Button>
            </Space.Compact>

            {draftItems.length === 0 ? (
              <div
                style={{
                  border: '1px dashed #d9d9d9',
                  borderRadius: 8,
                  padding: 16,
                  textAlign: 'center',
                  color: '#999',
                }}
              >
                暂未添加券模板，请从上方下拉选择添加
              </div>
            ) : (
              <Space direction="vertical" style={{ width: '100%' }} size={8}>
                {draftItems.map((item, idx) => {
                  const tpl = templateMap.get(item.couponTemplateId);
                  const kind = tpl ? KIND_META[tpl.kind] : undefined;
                  return (
                    <div
                      key={item.couponTemplateId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 12px',
                        border: '1px solid #f0f0f0',
                        borderRadius: 8,
                        background: '#fafafa',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <Space size={6}>
                          {kind && <Tag color={kind.color}>{kind.label}</Tag>}
                          <Typography.Text strong>
                            {tpl?.name ?? item.couponTemplateId}
                          </Typography.Text>
                        </Space>
                        {tpl && (
                          <div style={{ fontSize: 12, color: '#666', marginTop: 2 }}>
                            {describeTemplateBrief(tpl)} ·{' '}
                            {tpl.totalCount == null
                              ? '不限量'
                              : `剩余 ${Math.max(0, tpl.totalCount - (tpl._count?.coupons ?? 0))} 张`}
                          </div>
                        )}
                      </div>
                      <Space size={4}>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          数量
                        </Typography.Text>
                        <InputNumber
                          min={1}
                          max={20}
                          size="small"
                          style={{ width: 64 }}
                          value={item.quantity}
                          onChange={(val) => {
                            const qty = Math.max(1, Number(val || 1));
                            setDraftItems((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, quantity: qty } : it)),
                            );
                          }}
                        />
                        <Button
                          size="small"
                          icon={<ArrowUpOutlined />}
                          disabled={idx === 0}
                          onClick={() => moveDraftItem(idx, -1)}
                        />
                        <Button
                          size="small"
                          icon={<ArrowDownOutlined />}
                          disabled={idx === draftItems.length - 1}
                          onClick={() => moveDraftItem(idx, 1)}
                        />
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() => setDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                        />
                      </Space>
                    </div>
                  );
                })}
              </Space>
            )}
          </Form.Item>

          <Form.Item name="eligibilityMode" label="领取资格口径">
            <Select
              options={Object.entries(WELCOME_GIFT_ELIGIBILITY_META).map(([value, meta]) => ({
                value,
                label: meta.label,
              }))}
            />
          </Form.Item>
          {eligibilityModeWatch === 'REGISTERED_WITHIN_DAYS' && (
            <Form.Item
              name="eligibilityDays"
              label="新注册天数上限（天）"
              rules={[{ required: true, message: '请输入天数' }]}
            >
              <InputNumber min={1} max={3650} style={{ width: 200 }} addonAfter="天" />
            </Form.Item>
          )}

          <Space size={24} wrap style={{ marginBottom: 16 }}>
            <Form.Item
              name="requirePhone"
              label="手机号防刷"
              valuePropName="checked"
              tooltip="开启后领取需已绑微信手机号，且同一手机号不可重复领取本新人礼（默认关闭以保转化）"
            >
              <Switch checkedChildren="开启" unCheckedChildren="关闭" />
            </Form.Item>
            <Form.Item name="showHomePopup" label="小程序首页弹窗" valuePropName="checked">
              <Switch checkedChildren="弹出" unCheckedChildren="关闭" />
            </Form.Item>
            <Form.Item name="showHomeEntry" label="小程序首页入口卡" valuePropName="checked">
              <Switch checkedChildren="展示" unCheckedChildren="隐藏" />
            </Form.Item>
          </Space>

          <Form.Item name="timeRange" label="活动起止时间（留空表示长期有效）">
            <DatePicker.RangePicker showTime style={{ width: '100%' }} />
          </Form.Item>

          <Form.Item name="status" label="活动状态">
            <Select
              options={[
                { value: 'DRAFT', label: '草稿' },
                { value: 'ACTIVE', label: '启用中' },
                { value: 'ARCHIVED', label: '已归档' },
              ]}
            />
          </Form.Item>
        </Form>
      </Drawer>

      {/* 领取记录 Drawer */}
      <Drawer
        title={claimsPack ? `领取记录 - ${claimsPack.name}（共 ${claimsTotal} 人）` : '领取记录'}
        width={760}
        open={Boolean(claimsPack)}
        onClose={() => setClaimsPack(null)}
      >
        <Table<ClaimRecord>
          rowKey="id"
          size="small"
          loading={claimsLoading}
          dataSource={claims}
          columns={claimColumns}
          pagination={{
            current: claimsPage,
            pageSize: 20,
            total: claimsTotal,
            onChange: (p) => claimsPack && void loadClaims(claimsPack.id, p),
          }}
        />
      </Drawer>
    </div>
  );
}
