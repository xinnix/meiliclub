import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  AutoComplete,
  Button,
  Card,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  Alert,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import {
  PROFIT_SHARING_CAP_BPS_DEFAULT,
  getReceiverRateSum,
  validateRuleRates,
  type ProfitSharingPayeeType,
  type ProfitSharingRuleRates,
  type ProfitSharingRuleView,
  type ProfitSharingRuleScope,
} from '@meiliclub/shared';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import { useProfitSharingEngineStatus } from '../useProfitSharingEngineStatus';
import { PAYEE_TYPE_META, RULE_RATE_TOTAL_HINT, SCOPE_META, SCOPE_OPTIONS } from '../constants';
import {
  bpsToPercent,
  bpsToPercentNumber,
  extractErrorMessage,
  fmtTime,
  percentToBps,
  validateRuleRatesPercent,
} from '../utils';

interface RuleFormValues {
  scope: ProfitSharingRuleScope;
  categoryId?: string;
  productId?: string;
  payeeType: ProfitSharingPayeeType;
  dealerRatePercent?: number | null;
  storeRatePercent?: number | null;
  beauticianRatePercent?: number | null;
  brandRatePercent?: number | null;
  enabled: boolean;
  effectiveFrom?: Dayjs | null;
  effectiveTo?: Dayjs | null;
}

const DEFAULT_FORM_VALUES: RuleFormValues = {
  scope: 'DEFAULT',
  categoryId: undefined,
  productId: undefined,
  payeeType: 'BRAND',
  dealerRatePercent: 0,
  storeRatePercent: 0,
  beauticianRatePercent: 0,
  brandRatePercent: 0,
  enabled: true,
  effectiveFrom: null,
  effectiveTo: null,
};

/** 分账规则页：列表 + 新增/编辑/启停（一条规则覆盖各级比例） + 顶栏展示当前分账上限 */
export function RuleListPage({ embedded: embeddedProp }: { embedded?: boolean } = {}) {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message } = App.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const [filters, setFilters] = useState<{
    scope?: string;
    enabled?: boolean;
  }>({});

  const query = useQuery({
    queryKey: ['settlement', 'rules', filters],
    queryFn: () =>
      trpc.settlement.listRules.query({
        ...(filters.scope ? { scope: filters.scope } : {}),
        ...(filters.enabled !== undefined ? { enabled: filters.enabled } : {}),
      }),
  });
  const capQuery = useQuery({
    queryKey: ['settlement', 'cap'],
    queryFn: () => trpc.settlement.getCap.query(),
  });
  // 普通服务商分账模式（brandSharingEnabled=false）不允许保存 STORE 规则；加载中按允许处理，避免闪现
  const engineStatusQuery = useProfitSharingEngineStatus();
  const brandSharingEnabled = engineStatusQuery.data?.brandSharingEnabled !== false;

  const rules = (query.data?.items ?? []) as ProfitSharingRuleView[];
  const capBps: number =
    capQuery.data?.capBps ?? query.data?.capBps ?? PROFIT_SHARING_CAP_BPS_DEFAULT;
  const columnLimitBps = Math.min(capBps, 5000);
  const columnLimitPercent = columnLimitBps / 100;

  // —— 表单弹窗 ——
  const [form] = Form.useForm<RuleFormValues>();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<ProfitSharingRuleView | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [categoryRows, setCategoryRows] = useState<{ id: string; name: string; status: string }[]>(
    [],
  );
  const [productOptions, setProductOptions] = useState<{ value: string; label: string }[]>([]);
  const [productNames, setProductNames] = useState<Record<string, string>>({});
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const watchScope = Form.useWatch('scope', form);
  const rawWatchPayeeType = Form.useWatch('payeeType', form);
  const watchPayeeType: ProfitSharingPayeeType = rawWatchPayeeType === 'STORE' ? 'STORE' : 'BRAND';
  const watchDealer = Form.useWatch('dealerRatePercent', form);
  const watchStore = Form.useWatch('storeRatePercent', form);
  const watchBeautician = Form.useWatch('beauticianRatePercent', form);
  const watchBrand = Form.useWatch('brandRatePercent', form);
  const watchProductId = Form.useWatch('productId', form);

  /** 分账类目绑定商品分类（ProductCategory）；拉全量（含停用用于回显，停用项不可选） */
  const loadCategories = useCallback(async () => {
    try {
      const res = await trpc.productCategory?.list?.query({ includeArchived: true });
      setCategoryRows(Array.isArray(res) ? res : []);
    } catch {
      setCategoryRows([]);
    }
  }, [trpc]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  const categoryNameById = useMemo(
    () => new Map(categoryRows.map((row) => [row.id, row.name])),
    [categoryRows],
  );
  const LEGACY_CATEGORY_PREFIX = '__legacy_category__:';
  const legacyRuleCategoryName =
    editingRule?.scope === 'CATEGORY' && !editingRule.categoryId && editingRule.category
      ? editingRule.category.trim()
      : '';
  const categorySelectOptions = [
    ...(legacyRuleCategoryName
      ? [
          {
            value: `${LEGACY_CATEGORY_PREFIX}${legacyRuleCategoryName}`,
            label: `${legacyRuleCategoryName}（历史文本类目）`,
          },
        ]
      : []),
    ...categoryRows.map((row) => ({
      value: row.id,
      label: row.status === 'ACTIVE' ? row.name : `${row.name}（已停用）`,
      disabled: row.status !== 'ACTIVE',
    })),
  ];

  const loadProducts = useCallback(
    async (search?: string) => {
      try {
        const res = await trpc.product.getMany.query({
          pageSize: 50,
          ...(search?.trim() ? { search: search.trim() } : {}),
        });
        const items = (res?.items ?? []) as {
          id: string;
          name: string;
          category?: string | null;
        }[];
        setProductOptions(
          items.map((p) => ({
            value: p.id,
            label: `${p.name}${p.category ? ` · ${p.category}` : ''}`,
          })),
        );
        setProductNames((prev) => {
          const next = { ...prev };
          for (const p of items) next[p.id] = p.name;
          return next;
        });
      } catch {
        setProductOptions([]);
      }
    },
    [trpc],
  );

  const handleProductSearch = (value: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void loadProducts(value);
    }, 300);
  };

  const openCreate = () => {
    setEditingRule(null);
    setSubmitError(null);
    form.resetFields();
    form.setFieldsValue(DEFAULT_FORM_VALUES);
    setModalOpen(true);
    void loadCategories();
    void loadProducts('');
  };

  const openEdit = (row: ProfitSharingRuleView) => {
    setEditingRule(row);
    setSubmitError(null);
    form.resetFields();
    form.setFieldsValue({
      scope: row.scope,
      categoryId: row.categoryId
        ? row.categoryId
        : row.category
          ? `${LEGACY_CATEGORY_PREFIX}${row.category.trim()}`
          : undefined,
      productId: row.productId ?? undefined,
      payeeType: row.payeeType === 'STORE' ? 'STORE' : 'BRAND',
      dealerRatePercent: bpsToPercentNumber(row.dealerRateBps),
      storeRatePercent: bpsToPercentNumber(row.storeRateBps),
      beauticianRatePercent: bpsToPercentNumber(row.beauticianRateBps),
      brandRatePercent: bpsToPercentNumber(row.brandRateBps),
      enabled: row.enabled,
      effectiveFrom: row.effectiveFrom ? dayjs(row.effectiveFrom) : null,
      effectiveTo: row.effectiveTo ? dayjs(row.effectiveTo) : null,
    });
    setModalOpen(true);
    void loadCategories();
    void loadProducts('');
    if (row.productId) {
      trpc.product.getOne
        ?.query({ id: row.productId })
        .then((p: { name?: string } | null) => {
          if (p?.name) setProductNames((prev) => ({ ...prev, [row.productId!]: p.name! }));
        })
        .catch(() => {
          /* 商品已删除或无权限，保留原 productId 展示 */
        });
    }
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingRule(null);
    setSubmitError(null);
  };

  const handleSubmit = async () => {
    let values: RuleFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const payeeType: ProfitSharingPayeeType = values.payeeType === 'STORE' ? 'STORE' : 'BRAND';
    if (payeeType === 'STORE' && !brandSharingEnabled) {
      setSubmitError(
        '门店收款（payeeType=STORE）仅支持连锁品牌分账：当前为普通服务商分账模式，需开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）后才能保存 STORE 规则，请改用品牌收款',
      );
      return;
    }
    const rateError = validateRuleRatesPercent(
      payeeType,
      {
        dealer: values.dealerRatePercent,
        store: payeeType === 'STORE' ? 0 : values.storeRatePercent,
        beautician: values.beauticianRatePercent,
        brand: payeeType === 'BRAND' ? 0 : values.brandRatePercent,
      },
      capBps,
    );
    if (rateError) {
      setSubmitError(rateError);
      return;
    }
    const selectedCategory = String(values.categoryId ?? '').trim();
    const isLegacyCategory = selectedCategory.startsWith(LEGACY_CATEGORY_PREFIX);
    const payload = {
      scope: values.scope,
      categoryId:
        values.scope === 'CATEGORY' && selectedCategory && !isLegacyCategory
          ? selectedCategory
          : null,
      category:
        values.scope === 'CATEGORY' && isLegacyCategory
          ? selectedCategory.slice(LEGACY_CATEGORY_PREFIX.length)
          : null,
      productId: values.scope === 'PRODUCT' ? String(values.productId ?? '').trim() : null,
      payeeType,
      dealerRateBps: percentToBps(Number(values.dealerRatePercent ?? 0)),
      // 收款方那一列恒为 0（得余款），保存时强制归零
      storeRateBps: payeeType === 'STORE' ? 0 : percentToBps(Number(values.storeRatePercent ?? 0)),
      beauticianRateBps: percentToBps(Number(values.beauticianRatePercent ?? 0)),
      brandRateBps: payeeType === 'BRAND' ? 0 : percentToBps(Number(values.brandRatePercent ?? 0)),
      enabled: values.enabled,
      effectiveFrom: values.effectiveFrom ? values.effectiveFrom.toDate().toISOString() : null,
      effectiveTo: values.effectiveTo ? values.effectiveTo.toDate().toISOString() : null,
    };
    setSubmitting(true);
    setSubmitError(null);
    try {
      if (editingRule) {
        await trpc.settlement.updateRule.mutate({ id: editingRule.id, ...payload });
        message.success('分账规则已更新');
      } else {
        await trpc.settlement.createRule.mutate(payload);
        message.success('分账规则已创建');
      }
      closeModal();
      await queryClient.invalidateQueries({ queryKey: ['settlement'] });
    } catch (e) {
      // 后端校验错误（超上限 / 维度重复 / 字段校验）原样展示
      setSubmitError(extractErrorMessage(e, '保存失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const [togglingId, setTogglingId] = useState<string | null>(null);
  const handleToggle = async (row: ProfitSharingRuleView, checked: boolean) => {
    setTogglingId(row.id);
    try {
      await trpc.settlement.toggleRule.mutate({ id: row.id, enabled: checked });
      message.success(checked ? '规则已启用' : '规则已停用');
      await queryClient.invalidateQueries({ queryKey: ['settlement'] });
    } catch (e) {
      message.error(extractErrorMessage(e, '启停失败'));
    } finally {
      setTogglingId(null);
    }
  };

  // 非余款方三列合计（实时提示 ≤ capBps）；收款方列不参与
  const toBpsSafe = (v: number | null | undefined): number =>
    v == null || Number.isNaN(Number(v)) ? 0 : percentToBps(Number(v));
  const currentRates: ProfitSharingRuleRates = {
    dealerRateBps: toBpsSafe(watchDealer),
    storeRateBps: watchPayeeType === 'STORE' ? 0 : toBpsSafe(watchStore),
    beauticianRateBps: toBpsSafe(watchBeautician),
    brandRateBps: watchPayeeType === 'BRAND' ? 0 : toBpsSafe(watchBrand),
  };
  const combinedBps = getReceiverRateSum(watchPayeeType, currentRates);
  const liveRateError = validateRuleRates(watchPayeeType, currentRates, capBps)?.message ?? null;

  const renderRate = (bps: number) => (
    <Space size={4}>
      <Typography.Text strong>{bpsToPercent(bps)}</Typography.Text>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {bps} bps
      </Typography.Text>
    </Space>
  );

  const columns = useMemo<ColumnType<ProfitSharingRuleView>[]>(
    () => [
      {
        title: '范围',
        dataIndex: 'scope',
        key: 'scope',
        width: 220,
        render: (v: string, row) => {
          const meta = SCOPE_META[v] ?? { label: v, color: 'default' };
          return (
            <Space size={6} wrap>
              <Tag color={meta.color}>{meta.label}</Tag>
              {row.scope === 'CATEGORY' && (
                <span>{categoryNameById.get(row.categoryId ?? '') || row.category || '—'}</span>
              )}
              {row.scope === 'PRODUCT' && (
                <span>
                  {productNames[row.productId ?? ''] || '商品'}
                  {row.productId && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {' '}
                      ({row.productId})
                    </Typography.Text>
                  )}
                </span>
              )}
            </Space>
          );
        },
      },
      {
        title: '收款主体',
        dataIndex: 'payeeType',
        key: 'payeeType',
        width: 190,
        render: (v: string | undefined) => {
          const t: ProfitSharingPayeeType = v === 'STORE' ? 'STORE' : 'BRAND';
          const meta = PAYEE_TYPE_META[t] ?? { label: t, color: 'default' };
          return (
            <Space size={4} wrap>
              <Tag color={meta.color}>{meta.label}</Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t === 'BRAND' ? '品牌得余款' : '门店得余款'}
              </Typography.Text>
            </Space>
          );
        },
      },
      {
        title: '经销商比例',
        dataIndex: 'dealerRateBps',
        key: 'dealerRateBps',
        width: 130,
        render: (v: number) => renderRate(v ?? 0),
      },
      {
        title: (
          <Tooltip title="品牌收款（payeeType=BRAND）时生效；门店收款时门店得余款、该列恒为 0">
            <span>门店比例</span>
          </Tooltip>
        ),
        dataIndex: 'storeRateBps',
        key: 'storeRateBps',
        width: 130,
        render: (v: number, row) =>
          (row.payeeType ?? 'BRAND') === 'STORE' ? (
            <Tag color="cyan">得余款</Tag>
          ) : (
            renderRate(v ?? 0)
          ),
      },
      {
        title: '美容师比例',
        dataIndex: 'beauticianRateBps',
        key: 'beauticianRateBps',
        width: 130,
        render: (v: number) => renderRate(v ?? 0),
      },
      {
        title: (
          <Tooltip title="门店收款（payeeType=STORE）时生效；品牌收款时品牌得余款、该列恒为 0">
            <span>品牌比例</span>
          </Tooltip>
        ),
        dataIndex: 'brandRateBps',
        key: 'brandRateBps',
        width: 130,
        render: (v: number, row) =>
          (row.payeeType ?? 'BRAND') === 'BRAND' ? (
            <Tag color="gold">得余款</Tag>
          ) : (
            renderRate(v ?? 0)
          ),
      },
      {
        title: '生效期',
        key: 'effective',
        width: 240,
        render: (_: unknown, row) => {
          if (!row.effectiveFrom && !row.effectiveTo) {
            return <Tag color="default">长期有效</Tag>;
          }
          return (
            <span>
              {row.effectiveFrom ? fmtTime(row.effectiveFrom) : '不限'} ~{' '}
              {row.effectiveTo ? fmtTime(row.effectiveTo) : '不限'}
            </span>
          );
        },
      },
      {
        title: '状态',
        dataIndex: 'enabled',
        key: 'enabled',
        width: 90,
        render: (v: boolean, row) => (
          <PermissionGuard
            permission="settlement:manage"
            fallback={<Tag color={v ? 'success' : 'default'}>{v ? '启用' : '停用'}</Tag>}
          >
            <Switch
              size="small"
              checked={v}
              loading={togglingId === row.id}
              onChange={(checked) => void handleToggle(row, checked)}
            />
          </PermissionGuard>
        ),
      },
      {
        title: '更新信息',
        key: 'updated',
        width: 190,
        render: (_: unknown, row) => (
          <div style={{ fontSize: 12 }}>
            <div>{fmtTime(row.updatedAt)}</div>
            <Typography.Text type="secondary">创建 {fmtTime(row.createdAt)}</Typography.Text>
          </div>
        ),
      },
      {
        title: '操作',
        key: 'actions',
        fixed: 'right',
        width: 90,
        render: (_: unknown, row) => (
          <PermissionGuard permission="settlement:manage">
            <Button type="link" size="small" onClick={() => openEdit(row)}>
              编辑
            </Button>
          </PermissionGuard>
        ),
      },
    ],
    // openEdit 为渲染期重新创建的轻量回调，依赖 togglingId/productNames/categoryNameById 即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [togglingId, productNames, categoryNameById],
  );

  const hasActiveFilters = Boolean(filters.scope || filters.enabled !== undefined);

  const rateFormItem = (
    label: string,
    name: keyof RuleFormValues,
    extra?: string,
    tooltip?: string,
  ) => (
    <Form.Item
      label={
        tooltip ? (
          <Tooltip title={tooltip}>
            <span>{label}</span>
          </Tooltip>
        ) : (
          label
        )
      }
      name={name}
      rules={[
        {
          type: 'number',
          min: 0,
          max: columnLimitPercent,
          message: `比例范围 0–${bpsToPercent(columnLimitBps)}`,
        },
      ]}
      extra={extra}
    >
      <InputNumber
        min={0}
        max={columnLimitPercent}
        step={0.01}
        precision={2}
        addonAfter="%"
        style={{ width: '100%' }}
      />
    </Form.Item>
  );

  const filterAndTable = (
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
          <Space align="center" wrap>
            <Tag color="blue" style={{ fontSize: 13 }}>
              当前分账上限：{bpsToPercent(capBps)}（{capBps} bps）
            </Tag>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              优先级 按商品 &gt; 按类目 &gt; 默认；{RULE_RATE_TOTAL_HINT}
            </Typography.Text>
          </Space>
          <PermissionGuard permission="settlement:manage">
            <Button type="primary" onClick={openCreate}>
              新增规则
            </Button>
          </PermissionGuard>
        </div>
      )}

      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          allowClear
          placeholder="作用范围"
          style={{ width: 140 }}
          value={filters.scope}
          options={SCOPE_OPTIONS}
          onChange={(v) => setFilters((prev) => ({ ...prev, scope: v }))}
        />
        <Select
          allowClear
          placeholder="启停状态"
          style={{ width: 130 }}
          value={filters.enabled}
          options={[
            { value: true, label: '启用' },
            { value: false, label: '停用' },
          ]}
          onChange={(v) => setFilters((prev) => ({ ...prev, enabled: v }))}
        />
        {hasActiveFilters && (
          <Button icon={<ReloadOutlined />} onClick={() => setFilters({})}>
            重置
          </Button>
        )}
      </Space>

      <Table<ProfitSharingRuleView>
        rowKey="id"
        size="middle"
        loading={query.isLoading}
        dataSource={rules}
        columns={columns}
        scroll={{ x: 1480 }}
        pagination={{ pageSize: 20, showSizeChanger: true, showTotal: (t) => `共 ${t} 条` }}
      />
    </>
  );

  return (
    <div>
      {embedded ? (
        filterAndTable
      ) : (
        <>
          <PageHeader
            title="分账规则"
            badge={
              <Tag color="blue" style={{ fontSize: 13 }}>
                当前分账上限：{bpsToPercent(capBps)}（{capBps} bps）
              </Tag>
            }
            subtitle={`优先级 按商品 > 按类目 > 默认；${RULE_RATE_TOTAL_HINT}`}
            extra={
              <PermissionGuard permission="settlement:manage">
                <Button type="primary" onClick={openCreate}>
                  新增规则
                </Button>
              </PermissionGuard>
            }
          />
          <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
            {filterAndTable}
          </Card>
        </>
      )}

      <Drawer
        title={editingRule ? '编辑分账规则' : '新增分账规则'}
        placement="right"
        open={modalOpen}
        onClose={closeModal}
        width={640}
        destroyOnClose={false}
        forceRender
        extra={
          <Space>
            <Button onClick={closeModal}>取消</Button>
            <Button type="primary" loading={submitting} onClick={() => void handleSubmit()}>
              保存
            </Button>
          </Space>
        }
      >
        {submitError && (
          <Alert
            type="error"
            showIcon
            message="保存失败"
            description={submitError}
            style={{ marginBottom: 16 }}
          />
        )}
        <Form form={form} layout="vertical" initialValues={DEFAULT_FORM_VALUES}>
          <Form.Item
            label="资金进入主体（收款主体）"
            name="payeeType"
            rules={[{ required: true, message: '请选择资金进入主体' }]}
            extra={
              brandSharingEnabled
                ? '决定支付时由哪个主体收款并得余款；收款方那一列比例恒为 0，只需填写其余三方比例'
                : '当前为普通服务商分账模式（单一收款子商户）：仅支持品牌收款；门店收款（STORE）需开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）'
            }
          >
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              onChange={(e) => {
                const next: ProfitSharingPayeeType = e.target.value === 'STORE' ? 'STORE' : 'BRAND';
                form.setFieldValue(next === 'BRAND' ? 'brandRatePercent' : 'storeRatePercent', 0);
              }}
            >
              <Radio.Button value="BRAND">品牌收款（品牌得余款）</Radio.Button>
              <Radio.Button value="STORE" disabled={!brandSharingEnabled}>
                <Tooltip
                  title={
                    brandSharingEnabled
                      ? undefined
                      : '需开启连锁品牌分账（WX_PAY_BRAND_SHARING_ENABLED=true）'
                  }
                >
                  门店收款（门店得余款）
                </Tooltip>
              </Radio.Button>
            </Radio.Group>
          </Form.Item>
          <Form.Item
            label="作用范围"
            name="scope"
            rules={[{ required: true, message: '请选择作用范围' }]}
          >
            <Select options={SCOPE_OPTIONS} />
          </Form.Item>
          {watchScope === 'CATEGORY' && (
            <Form.Item
              label={
                <Tooltip title="绑定商城商品分类（ProductCategory）；历史未迁移规则按类目文本兜底匹配">
                  <span>商品类目</span>
                </Tooltip>
              }
              name="categoryId"
              rules={[{ required: true, message: '请选择商品类目' }]}
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                options={categorySelectOptions}
                placeholder="选择商品分类"
              />
            </Form.Item>
          )}
          {watchScope === 'PRODUCT' && (
            <Form.Item
              label="商品"
              name="productId"
              rules={[{ required: true, whitespace: true, message: '请选择或填写商品' }]}
              extra={
                watchProductId ? (
                  <span>
                    已选商品 ID：{watchProductId}
                    {productNames[watchProductId] ? `（${productNames[watchProductId]}）` : ''}
                  </span>
                ) : (
                  '输入商品名称或 ID 搜索；无商品权限时可直接粘贴商品 ID'
                )
              }
            >
              <AutoComplete
                options={productOptions}
                onSearch={handleProductSearch}
                onChange={() => {
                  if (searchTimer.current) clearTimeout(searchTimer.current);
                  searchTimer.current = setTimeout(() => void loadProducts(''), 300);
                }}
                placeholder="输入商品名称或 ID 搜索"
                allowClear
              />
            </Form.Item>
          )}
          <Alert
            type={liveRateError ? 'error' : 'info'}
            showIcon
            style={{ marginBottom: 16 }}
            message={`其余三方比例（%），单列上限 ${bpsToPercent(columnLimitBps)}（${columnLimitBps} bps）；不分的一级填 0`}
            description={
              <div style={{ fontSize: 12 }}>
                <div>
                  非余款方合计 {combinedBps} bps（{bpsToPercent(combinedBps)}）/ 上限 {capBps} bps（
                  {bpsToPercent(capBps)}）{combinedBps > capBps ? '，超过上限，无法保存' : ''}
                </div>
                {liveRateError && <div style={{ color: '#cf1322' }}>{liveRateError}</div>}
                <div>
                  {watchPayeeType === 'BRAND'
                    ? '品牌收款：品牌得余款（品牌列不填），校验 经销商+门店+美容师 ≤ 上限'
                    : '门店收款：门店得余款（门店列不填），校验 品牌+经销商+美容师 ≤ 上限'}
                  ；美容师列允许 0，无归属时该级按 0；收款方列保存时自动归零
                </div>
              </div>
            }
          />
          {rateFormItem(
            '经销商比例（%）',
            'dealerRatePercent',
            '经销商归属订单按此比例 floor 计算',
          )}
          {watchPayeeType === 'STORE' ? (
            <Form.Item label="门店比例（%）" extra="门店为收款方，得余款，比例恒为 0">
              <Input value="得余款（不填比例）" disabled />
            </Form.Item>
          ) : (
            rateFormItem(
              '门店比例（%）',
              'storeRatePercent',
              '直营同主体店份额归品牌；到店券单不套规则',
            )
          )}
          {rateFormItem(
            '美容师比例（%）',
            'beauticianRatePercent',
            '按 Order.beauticianExternalId 归属；允许 0；美容师份额走线下结算，不自动发起微信分账',
          )}
          {watchPayeeType === 'BRAND' ? (
            <Form.Item label="品牌比例（%）" extra="品牌为收款方，得余款，比例恒为 0">
              <Input value="得余款（不填比例）" disabled />
            </Form.Item>
          ) : (
            rateFormItem(
              '品牌比例（%）',
              'brandRatePercent',
              '门店收款时品牌按此比例抽成 floor 计算',
            )
          )}
          <Form.Item label="启用" name="enabled" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Space size={16} style={{ width: '100%' }}>
            <Form.Item label="生效开始（可空）" name="effectiveFrom" style={{ flex: 1 }}>
              <DatePicker
                showTime
                style={{ width: '100%' }}
                placeholder="不限"
                onChange={() => form.validateFields(['effectiveTo']).catch(() => undefined)}
              />
            </Form.Item>
            <Form.Item
              label="生效截止（可空）"
              name="effectiveTo"
              style={{ flex: 1 }}
              dependencies={['effectiveFrom']}
              rules={[
                {
                  validator: async (_, value: Dayjs | null | undefined) => {
                    const from = form.getFieldValue('effectiveFrom') as Dayjs | null | undefined;
                    if (from && value && value.isBefore(from)) {
                      throw new Error('生效截止时间不能早于起始时间');
                    }
                  },
                },
              ]}
            >
              <DatePicker showTime style={{ width: '100%' }} placeholder="不限" />
            </Form.Item>
          </Space>
        </Form>
      </Drawer>
    </div>
  );
}
