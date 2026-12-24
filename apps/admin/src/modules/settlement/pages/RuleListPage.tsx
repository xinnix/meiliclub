import { useCallback, useMemo, useRef, useState } from 'react';
import {
  App,
  AutoComplete,
  Button,
  Card,
  DatePicker,
  Drawer,
  Form,
  InputNumber,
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
  type ProfitSharingRuleView,
  type ProfitSharingBeneficiary,
  type ProfitSharingRuleScope,
} from '@meiliclub/shared';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { queryClient } from '../../../shared/dataProvider/dataProvider';
import type { LooseValue } from '../../../types/api';
import { BENEFICIARY_META, BENEFICIARY_OPTIONS, SCOPE_META, SCOPE_OPTIONS } from '../constants';
import {
  bpsToPercent,
  bpsToPercentNumber,
  extractErrorMessage,
  fmtTime,
  percentToBps,
  validateRuleRatePercent,
} from '../utils';

interface RuleFormValues {
  beneficiary: ProfitSharingBeneficiary;
  scope: ProfitSharingRuleScope;
  category?: string;
  productId?: string;
  ratePercent: number;
  enabled: boolean;
  effectiveFrom?: Dayjs | null;
  effectiveTo?: Dayjs | null;
}

const DEFAULT_FORM_VALUES: RuleFormValues = {
  beneficiary: 'DEALER',
  scope: 'DEFAULT',
  category: undefined,
  productId: undefined,
  ratePercent: 10,
  enabled: true,
  effectiveFrom: null,
  effectiveTo: null,
};

/** 分账规则页：列表 + 新增/编辑/启停 + 顶栏展示当前分账上限 */
export function RuleListPage({ embedded: embeddedProp }: { embedded?: boolean } = {}) {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const { message } = App.useApp();
  const trpc = useMemo(() => getTrpcClient() as LooseValue, []);
  const [filters, setFilters] = useState<{
    beneficiary?: string;
    scope?: string;
    enabled?: boolean;
  }>({});

  const query = useQuery({
    queryKey: ['settlement', 'rules', filters],
    queryFn: () =>
      trpc.settlement.listRules.query({
        ...(filters.beneficiary ? { beneficiary: filters.beneficiary } : {}),
        ...(filters.scope ? { scope: filters.scope } : {}),
        ...(filters.enabled !== undefined ? { enabled: filters.enabled } : {}),
      }),
  });
  const capQuery = useQuery({
    queryKey: ['settlement', 'cap'],
    queryFn: () => trpc.settlement.getCap.query(),
  });

  const rules = (query.data?.items ?? []) as ProfitSharingRuleView[];
  const capBps: number =
    capQuery.data?.capBps ?? query.data?.capBps ?? PROFIT_SHARING_CAP_BPS_DEFAULT;

  // —— 表单弹窗 ——
  const [form] = Form.useForm<RuleFormValues>();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<ProfitSharingRuleView | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<{ value: string }[]>([]);
  const [productOptions, setProductOptions] = useState<{ value: string; label: string }[]>([]);
  const [productNames, setProductNames] = useState<Record<string, string>>({});
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const watchBeneficiary = Form.useWatch('beneficiary', form);
  const watchScope = Form.useWatch('scope', form);
  const watchRate = Form.useWatch('ratePercent', form);
  const watchCategory = Form.useWatch('category', form);
  const watchProductId = Form.useWatch('productId', form);

  const allRulesQuery = useQuery({
    queryKey: ['settlement', 'rules', 'all'],
    queryFn: () => trpc.settlement.listRules.query({}),
    enabled: modalOpen,
  });
  const allRules = useMemo(
    () => (allRulesQuery.data?.items ?? []) as ProfitSharingRuleView[],
    [allRulesQuery.data],
  );

  const loadCategories = useCallback(async () => {
    try {
      const res = await trpc.product.getMany.query({ pageSize: 200 });
      const set = new Set<string>();
      for (const p of (res?.items ?? []) as { category?: string | null }[]) {
        if (p.category?.trim()) set.add(p.category.trim());
      }
      for (const r of allRules) {
        if (r.scope === 'CATEGORY' && r.category?.trim()) set.add(r.category.trim());
      }
      setCategoryOptions([...set].sort().map((value) => ({ value })));
    } catch {
      // 无 product:read 权限时仍可自由输入类目
      setCategoryOptions(
        [...new Set(allRules.map((r) => r.category).filter((v): v is string => !!v))].map(
          (value) => ({ value }),
        ),
      );
    }
  }, [trpc, allRules]);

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
      beneficiary: row.beneficiary,
      scope: row.scope,
      category: row.category ?? undefined,
      productId: row.productId ?? undefined,
      ratePercent: bpsToPercentNumber(row.rateBps),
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
    const rateError = validateRuleRatePercent(Number(values.ratePercent), capBps);
    if (rateError) {
      setSubmitError(rateError);
      return;
    }
    const rateBps = percentToBps(Number(values.ratePercent));
    const payload = {
      beneficiary: values.beneficiary,
      scope: values.scope,
      category: values.scope === 'CATEGORY' ? String(values.category ?? '').trim() : null,
      productId: values.scope === 'PRODUCT' ? String(values.productId ?? '').trim() : null,
      rateBps,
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

  // 同维度另一受益方启用规则合计（实时提示是否超上限）
  const currentRateBps = typeof watchRate === 'number' ? percentToBps(watchRate) : 0;
  const otherDimensionSumBps = useMemo(() => {
    if (!watchBeneficiary || !watchScope) return 0;
    return allRules
      .filter((r) => {
        if (!r.enabled || r.beneficiary === watchBeneficiary) return false;
        if (r.scope !== watchScope) return false;
        if (r.id === editingRule?.id) return false;
        if (watchScope === 'DEFAULT') return true;
        if (watchScope === 'CATEGORY') {
          return (r.category ?? '').trim() === String(watchCategory ?? '').trim();
        }
        return r.productId === watchProductId;
      })
      .reduce((sum, r) => sum + (r.rateBps ?? 0), 0);
  }, [allRules, watchBeneficiary, watchScope, watchCategory, watchProductId, editingRule?.id]);
  const combinedBps = otherDimensionSumBps + currentRateBps;

  const columns = useMemo<ColumnType<ProfitSharingRuleView>[]>(
    () => [
      {
        title: '受益方',
        dataIndex: 'beneficiary',
        key: 'beneficiary',
        width: 90,
        render: (v: string) => {
          const meta = BENEFICIARY_META[v] ?? { label: v, color: 'default' };
          return <Tag color={meta.color}>{meta.label}</Tag>;
        },
      },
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
              {row.scope === 'CATEGORY' && <span>{row.category || '—'}</span>}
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
        title: '分账比例',
        dataIndex: 'rateBps',
        key: 'rateBps',
        width: 140,
        render: (v: number) => (
          <Space size={4}>
            <Typography.Text strong>{bpsToPercent(v)}</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {v} bps
            </Typography.Text>
          </Space>
        ),
      },
      {
        title: '生效期',
        key: 'effective',
        width: 260,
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
    // openEdit 为渲染期重新创建的轻量回调，依赖 togglingId/productNames 即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [togglingId, productNames],
  );

  const hasActiveFilters = Boolean(
    filters.beneficiary || filters.scope || filters.enabled !== undefined,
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
              优先级 按商品 &gt; 按类目 &gt; 默认；同维度各方（品牌+经销商+门店）比例合计不能超过
              100%；实际分账上限按收款方组合校验（默认 50%）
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
          placeholder="受益方"
          style={{ width: 130 }}
          value={filters.beneficiary}
          options={BENEFICIARY_OPTIONS}
          onChange={(v) => setFilters((prev) => ({ ...prev, beneficiary: v }))}
        />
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
        scroll={{ x: 1080 }}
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
            subtitle="优先级 按商品 > 按类目 > 默认；同维度各方（品牌+经销商+门店）比例合计不能超过 100%；实际分账上限按收款方组合校验（默认 50%）"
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
            label="受益方"
            name="beneficiary"
            rules={[{ required: true, message: '请选择受益方' }]}
          >
            <Select options={BENEFICIARY_OPTIONS} />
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
                <Tooltip title="匹配商品主档的分类字段（Product.category）">
                  <span>商品类目</span>
                </Tooltip>
              }
              name="category"
              rules={[{ required: true, whitespace: true, message: '请填写类目' }]}
            >
              <AutoComplete
                options={categoryOptions}
                placeholder="输入或选择现有类目"
                filterOption={(input, option) =>
                  String(option?.value ?? '')
                    .toLowerCase()
                    .includes(input.toLowerCase())
                }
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
          <Form.Item
            label={`分账比例（%，0–${bpsToPercent(Math.min(capBps, 5000))}）`}
            name="ratePercent"
            rules={[
              { required: true, message: '请输入分账比例' },
              {
                type: 'number',
                min: 0,
                max: Math.min(capBps, 5000) / 100,
                message: `比例范围 0–${bpsToPercent(Math.min(capBps, 5000))}`,
              },
            ]}
            extra={
              <div>
                <div>
                  换算：{bpsToPercent(currentRateBps)} = {currentRateBps} bps；上限{' '}
                  {bpsToPercent(capBps)}（{capBps} bps）
                </div>
                <div style={{ color: combinedBps > 10000 ? '#cf1322' : undefined }}>
                  同维度其他受益方启用合计 {otherDimensionSumBps} bps + 本条 {currentRateBps} bps ={' '}
                  {combinedBps} bps（{bpsToPercent(combinedBps)}）
                  {combinedBps > 10000 ? '，超过 100%' : '，未超过 100%'}
                </div>
                <div>
                  同维度各方（品牌+经销商+门店）比例合计不能超过
                  100%；实际分账上限按收款方组合校验（默认 50%）
                </div>
              </div>
            }
          >
            <InputNumber
              min={0}
              max={Math.min(capBps, 5000) / 100}
              step={0.01}
              precision={2}
              addonAfter="%"
              style={{ width: '100%' }}
            />
          </Form.Item>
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
