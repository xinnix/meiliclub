// StandardListPage 主组件

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  useTable,
  useCreate,
  useUpdate,
  useDelete,
  useDeleteMany,
  type CrudFilters,
} from '@refinedev/core';
import {
  Table,
  Button,
  Drawer,
  Modal,
  Form,
  Space,
  Popconfirm,
  Card,
  Row,
  Col,
  App,
  Statistic,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { PermissionGuard } from '../PermissionGuard';
import { PageHeader } from '../PageHeader';
import { useIsEmbedded } from '../EmbeddedContext';
import { getTrpcClient } from '../../trpc/trpcClient';
import {
  createMutationCallbacks,
  createBatchMutationCallbacks,
} from '../../utils/mutationCallbacks';
import { SearchBar } from './SearchBar';
import type { StandardListPageProps, StatisticConfig } from './types';
import type { LooseValue } from '../../../types/api';

/** 空数组单例:兜底分支返回稳定引用,避免 data 每次渲染新建 [] 导致依赖它的 effect 反复重跑 */
const EMPTY_LIST: never[] = [];

/**
 * StandardListPage - 标准列表页面组件
 *
 * 提供完整的 CRUD 列表页面框架，包括：
 * - 统一页头（standalone 模式）或紧凑工具栏（embedded 模式）
 * - 搜索/筛选栏
 * - 统计卡片
 * - 按需批量操作（仅显式开启 enableBatchDelete 时渲染行复选框，消除只读列表 checkbox 噪音）
 * - 分页表格
 * - 创建/编辑 Modal
 */
export function StandardListPage<T extends Record<string, unknown> = Record<string, unknown>>(
  props: StandardListPageProps<T>,
) {
  const {
    resource,
    title,
    columns,
    formComponent,
    formLayoutMode = 'modal',
    formWidth,
    headerSubtitle,
    headerBadge,
    searchFields = [],
    filterFields = [],
    defaultFilters,
    statistics = [],
    specialActions,
    hideCreateButton = false,
    permissions,
    meta,
    renderRowActions,
    renderHeader,
    renderModalContent,
    showDefaultRowActions = false,
    hideEditRow,
    hideDeleteRow,
    autoOpenEditParam,
    embedded: embeddedProp,
    enableBatchDelete = false,
    onBeforeSubmit,
  } = props;

  const isEmbeddedContext = useIsEmbedded();
  const embedded = embeddedProp ?? isEmbeddedContext;

  const { message } = App.useApp();

  // 状态管理
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [editingRecord, setEditingRecord] = useState<T | null>(null);
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
  const [searchValues, setSearchValues] = useState<Record<string, string>>({});
  const [filterValues, setFilterValues] = useState<Record<string, unknown>>(defaultFilters || {});
  const [form] = Form.useForm();

  // 延迟搜索
  const [debouncedSearchValues, setDebouncedSearchValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchValues(searchValues);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchValues]);

  // useCallback 依赖的序列化键(每次渲染重算字符串,值稳定 ⇒ 依赖稳定)
  const searchValuesKey = JSON.stringify(debouncedSearchValues);
  const filterValuesKey = JSON.stringify(filterValues);
  const searchFieldsKey = JSON.stringify(searchFields);
  const filterFieldsKey = JSON.stringify(filterFields);

  // 构建 filters
  const buildFilters = useCallback(
    (searchState?: Record<string, string>, filterState?: Record<string, unknown>) => {
      const currentSearchState = searchState || debouncedSearchValues;
      const currentFilterState = filterState || filterValues;
      const filters: CrudFilters = [];

      // 搜索字段
      searchFields.forEach(({ field }) => {
        if (currentSearchState[field]) {
          filters.push({
            field,
            operator: 'contains',
            value: currentSearchState[field],
          });
        }
      });

      // 筛选字段
      filterFields.forEach(({ field, type }) => {
        if (currentFilterState[field]) {
          if (type === 'dateRange' && Array.isArray(currentFilterState[field])) {
            filters.push({
              field,
              operator: 'gte',
              value: (currentFilterState[field] as unknown[])[0],
            });
            filters.push({
              field,
              operator: 'lte',
              value: (currentFilterState[field] as unknown[])[1],
            });
          } else {
            filters.push({
              field,
              operator: 'eq',
              value: currentFilterState[field],
            });
          }
        }
      });

      return filters;
    },
    // Serialize arrays to stable strings to avoid reference instability
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchValuesKey, filterValuesKey, searchFieldsKey, filterFieldsKey],
  );

  // useTable Hook
  const { tableQuery, currentPage, setCurrentPage, pageSize, setPageSize, setFilters } =
    useTable<T>({
      resource,
      pagination: {
        currentPage: 1,
        pageSize: 10,
        mode: 'server',
      },
      filters: {
        initial: buildFilters(),
      },
      meta,
    });

  // 当过滤器变化时自动触发搜索
  useEffect(() => {
    const filters = buildFilters();
    setFilters(filters);
  }, [buildFilters, setFilters]);

  const result = tableQuery.data;
  const query = tableQuery;
  const data = ((result as Record<string, unknown>)?.data as T[]) || EMPTY_LIST;
  const total = ((result as Record<string, unknown>)?.total as number) || 0;

  // 深链直达编辑：?param=value 命中行同名字段 → 自动打开编辑 Modal（看板「去调优」闭环），随后清参数防重开；
  // 当前页未命中（目标行在分页外）时按字段直查一条，不依赖分页位置
  const [searchParams, setSearchParams] = useSearchParams();
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (!autoOpenEditParam || autoOpenedRef.current) return;
    const value = searchParams.get(autoOpenEditParam);
    if (!value) return;
    const openRecord = (record: T) => {
      autoOpenedRef.current = true;
      setEditingRecord(record);
      form.setFieldsValue(record); // 与 handleEdit 同构回填
      setIsModalVisible(true);
      searchParams.delete(autoOpenEditParam);
      setSearchParams(searchParams, { replace: true });
    };
    const hit = data.find((item) => (item as Record<string, unknown>)[autoOpenEditParam] === value);
    if (hit) {
      openRecord(hit);
      return;
    }
    if (data.length === 0) return; // 列表未加载完，等下一轮 effect
    autoOpenedRef.current = true;
    (getTrpcClient() as LooseValue)[resource][
      `${autoOpenEditParam === 'id' ? 'getOne' : 'getMany'}`
    ]
      .query(
        autoOpenEditParam === 'id'
          ? { id: value }
          : { where: { [autoOpenEditParam]: value }, pageSize: 1 },
      )
      .then((res) => {
        const row = autoOpenEditParam === 'id' ? res : (res?.items ?? res?.data)?.[0];
        if (row) {
          openRecord(row);
        } else {
          searchParams.delete(autoOpenEditParam);
          setSearchParams(searchParams, { replace: true });
        }
      })
      .catch(() => {
        searchParams.delete(autoOpenEditParam);
        setSearchParams(searchParams, { replace: true });
      });
  }, [autoOpenEditParam, searchParams, setSearchParams, data, resource, form]);

  // CRUD mutations
  const { mutate: create } = useCreate();
  const { mutate: update } = useUpdate();
  const { mutate: deleteOne } = useDelete();
  const { mutate: deleteMany } = useDeleteMany();

  // Handlers
  const handleCreate = () => {
    setEditingRecord(null);
    form.resetFields();
    setIsModalVisible(true);
  };

  const handleEdit = (record: T) => {
    setEditingRecord(record);
    form.setFieldsValue(record);
    setIsModalVisible(true);
  };

  const handleDelete = (id: string) => {
    deleteOne({ resource, id }, createMutationCallbacks('删除', query, undefined, message));
  };

  const handleSubmit = async () => {
    try {
      const validatedValues = await form.validateFields();
      const values = onBeforeSubmit
        ? onBeforeSubmit(validatedValues, {
            isEdit: !!editingRecord,
            record: editingRecord ?? undefined,
          })
        : validatedValues;
      if (editingRecord) {
        update(
          { resource, id: editingRecord.id as string, values },
          createMutationCallbacks(
            '更新',
            query,
            () => {
              setIsModalVisible(false);
            },
            message,
          ),
        );
      } else {
        create(
          { resource, values },
          createMutationCallbacks(
            '创建',
            query,
            () => {
              setIsModalVisible(false);
            },
            message,
          ),
        );
      }
    } catch (error) {
      console.error('表单验证失败:', error);
    }
  };

  const resolvedFormWidth = formWidth ?? (formLayoutMode === 'drawer' ? 640 : 600);

  const handleSearchChange = (field: string, value: string) => {
    setSearchValues((prev) => ({ ...prev, [field]: value }));
  };

  const handleFilterChange = (field: string, value: unknown) => {
    setFilterValues((prev) => ({ ...prev, [field]: value }));
  };

  const handleResetFilters = () => {
    setSearchValues({});
    setDebouncedSearchValues({});
    setFilterValues(defaultFilters || {});
    setCurrentPage(1);
  };

  const hasActiveFilters =
    Object.values(searchValues).some((v) => Boolean(v?.trim())) ||
    Object.entries(filterValues).some(([k, v]) => {
      if (v === undefined || v === null || v === '') return false;
      if (Array.isArray(v) && v.length === 0) return false;
      if (defaultFilters && defaultFilters[k] === v) return false;
      return true;
    });

  // 统计数据计算
  const getStatisticValue = (config: StatisticConfig) => {
    if (config.value !== undefined) return config.value;
    if (!config.field) return 0;

    if (config.filter) {
      return data.filter((item) => item[config.filter.field] === config.filter.value).length;
    }

    // 计算总和
    return data.reduce((sum: number, item) => sum + ((item[config.field] as number) || 0), 0);
  };

  const actionNodes = (
    <Space>
      {specialActions}
      {!hideCreateButton && (
        <PermissionGuard permission={permissions?.create}>
          <Button type="primary" icon={<PlusOutlined />} onClick={handleCreate}>
            新建
          </Button>
        </PermissionGuard>
      )}
    </Space>
  );

  const hasToolbarActions = Boolean(specialActions) || !hideCreateButton;

  const content = (
    <>
      {/* 嵌入模式：不渲染重复大标题，有来源徽标/操作按钮或自定义 Header 时紧凑展示 */}
      {embedded ? (
        renderHeader ? (
          renderHeader()
        ) : hasToolbarActions || headerBadge ? (
          <div
            style={{
              display: 'flex',
              justifyContent: headerBadge ? 'space-between' : 'flex-end',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              marginBottom: 12,
            }}
          >
            {headerBadge && <div>{headerBadge}</div>}
            {hasToolbarActions && actionNodes}
          </div>
        ) : null
      ) : null}

      {/* 统计卡片 */}
      {statistics.length > 0 && (
        <Row gutter={16} style={{ marginBottom: 16 }}>
          {statistics.map((stat, index) => (
            <Col span={6} key={index}>
              <Card size="small">
                <Statistic
                  title={stat.title}
                  value={getStatisticValue(stat)}
                  prefix={stat.prefix || stat.icon}
                  suffix={stat.suffix}
                  precision={stat.precision || 0}
                  valueStyle={{ color: stat.color }}
                />
              </Card>
            </Col>
          ))}
        </Row>
      )}

      {/* 搜索筛选栏 */}
      {(searchFields.length > 0 || filterFields.length > 0) && (
        <SearchBar
          searchFields={searchFields}
          filterFields={filterFields}
          searchValues={searchValues}
          filterValues={filterValues}
          onSearchChange={handleSearchChange}
          onFilterChange={handleFilterChange}
          onReset={handleResetFilters}
          hasActiveFilters={hasActiveFilters}
        />
      )}

      {/* 批量操作指示器（仅启用批量删除时出现） */}
      {enableBatchDelete && selectedRowKeys.length > 0 && (
        <Space style={{ marginBottom: 12 }}>
          <span>已选择 {selectedRowKeys.length} 项</span>
          <Button size="small" onClick={() => setSelectedRowKeys([])}>
            取消选择
          </Button>
          <PermissionGuard permission={permissions?.delete}>
            <Popconfirm
              title="确认批量删除？"
              description={`将删除 ${selectedRowKeys.length} 个${title}`}
              onConfirm={() => {
                deleteMany(
                  { resource, ids: selectedRowKeys },
                  createBatchMutationCallbacks(
                    '删除',
                    selectedRowKeys.length,
                    query,
                    () => setSelectedRowKeys([]),
                    message,
                  ),
                );
              }}
            >
              <Button size="small" danger>
                批量删除
              </Button>
            </Popconfirm>
          </PermissionGuard>
        </Space>
      )}

      {/* 表格 */}
      <Table
        rowSelection={
          enableBatchDelete
            ? {
                selectedRowKeys,
                onChange: (keys) => setSelectedRowKeys(keys as string[]),
              }
            : undefined
        }
        columns={[
          ...columns,
          ...(renderRowActions || (formComponent && showDefaultRowActions)
            ? [
                {
                  title: '操作',
                  key: 'actions',
                  fixed: 'right' as const,
                  width: renderRowActions && showDefaultRowActions ? 220 : 150,
                  render: (record: T) =>
                    renderRowActions && showDefaultRowActions ? (
                      <Space size={4}>
                        {renderRowActions(record)}
                        {!(hideEditRow?.(record) ?? false) && (
                          <Button type="link" size="small" onClick={() => handleEdit(record)}>
                            编辑
                          </Button>
                        )}
                        {!(hideDeleteRow?.(record) ?? false) && (
                          <Popconfirm
                            title="确认删除？"
                            onConfirm={() => handleDelete(String(record.id))}
                          >
                            <Button type="link" size="small" danger>
                              删除
                            </Button>
                          </Popconfirm>
                        )}
                      </Space>
                    ) : renderRowActions ? (
                      renderRowActions(record)
                    ) : (
                      <Space>
                        {!(hideEditRow?.(record) ?? false) && (
                          <Button type="link" size="small" onClick={() => handleEdit(record)}>
                            编辑
                          </Button>
                        )}
                        {!(hideDeleteRow?.(record) ?? false) && (
                          <Popconfirm
                            title="确认删除？"
                            onConfirm={() => handleDelete(String(record.id))}
                          >
                            <Button type="link" size="small" danger>
                              删除
                            </Button>
                          </Popconfirm>
                        )}
                      </Space>
                    ),
                },
              ]
            : []),
        ]}
        rowKey="id"
        dataSource={data}
        loading={query.isLoading}
        scroll={{ x: 1200 }}
        pagination={{
          current: currentPage,
          pageSize: pageSize,
          total: total,
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 条`,
          onChange: (page, newPageSize) => {
            setCurrentPage(page);
            if (newPageSize !== pageSize) {
              setPageSize(newPageSize);
              setCurrentPage(1);
            }
          },
        }}
      />

      {/* Create/Edit Modal or Right Drawer */}
      {formComponent &&
        (() => {
          const FormComponent = formComponent;
          const formTitle = editingRecord ? `编辑${title}` : `新建${title}`;
          const formBody = renderModalContent ? (
            renderModalContent()
          ) : (
            <FormComponent
              form={form}
              isEdit={!!editingRecord}
              record={(editingRecord ?? undefined) as Record<string, unknown> | undefined}
            />
          );

          if (formLayoutMode === 'drawer') {
            return (
              <Drawer
                title={formTitle}
                placement="right"
                open={isModalVisible}
                onClose={() => setIsModalVisible(false)}
                width={resolvedFormWidth}
                destroyOnClose
                extra={
                  <Space>
                    <Button onClick={() => setIsModalVisible(false)}>取消</Button>
                    <Button type="primary" onClick={handleSubmit}>
                      确定
                    </Button>
                  </Space>
                }
              >
                {formBody}
              </Drawer>
            );
          }

          return (
            <Modal
              title={formTitle}
              open={isModalVisible}
              onOk={handleSubmit}
              onCancel={() => setIsModalVisible(false)}
              okText="确定"
              cancelText="取消"
              width={resolvedFormWidth}
              destroyOnClose
            >
              {formBody}
            </Modal>
          );
        })()}
    </>
  );

  if (embedded) {
    return <div>{content}</div>;
  }

  return (
    <div>
      {renderHeader ? (
        <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
          {renderHeader()}
          {content}
        </Card>
      ) : (
        <>
          <PageHeader
            title={title}
            subtitle={headerSubtitle}
            badge={headerBadge}
            extra={hasToolbarActions ? actionNodes : undefined}
          />
          <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
            {content}
          </Card>
        </>
      )}
    </div>
  );
}
