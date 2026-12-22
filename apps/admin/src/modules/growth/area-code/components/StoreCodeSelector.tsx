import { useEffect, useMemo, useState, type Key } from 'react';
import { Alert, Button, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';

export interface StoreCodeSelectionMeta {
  id: string;
  code?: string | null;
  name?: string | null;
  storeId?: string | null;
  storeName?: string | null;
  province?: string | null;
  city?: string | null;
  district?: string | null;
}

interface CandidateRow {
  id: string;
  code: string;
  name: string;
  storeId: string | null;
  storeName: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  address: string | null;
  liveCodeActive: boolean;
}

interface RegionOption {
  province: string | null;
  city: string | null;
  district: string | null;
}

interface CandidateListResponse {
  items?: CandidateRow[];
  total?: number;
  regionOptions?: RegionOption[];
}

interface StoreCodeSelectorProps {
  value?: string[];
  onChange?: (ids: string[]) => void;
  selectedMeta?: StoreCodeSelectionMeta[];
  onMetaChange?: (meta: StoreCodeSelectionMeta[]) => void;
  disabled?: boolean;
}

function toMeta(row: CandidateRow): StoreCodeSelectionMeta {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    storeId: row.storeId,
    storeName: row.storeName,
    province: row.province,
    city: row.city,
    district: row.district,
  };
}

/**
 * 区域码所含门店码选择器：
 * - 只列已生成且启用的门店码（未生成的不可选）
 * - 省/市/区为可选多级筛选条件（任意一级可停），支持关键字搜索与服务端分页
 */
export function StoreCodeSelector({
  value,
  onChange,
  selectedMeta,
  onMetaChange,
  disabled,
}: StoreCodeSelectorProps) {
  const valueIds = useMemo(() => value ?? [], [value]);
  const [open, setOpen] = useState(false);
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [draftMeta, setDraftMeta] = useState<Map<string, StoreCodeSelectionMeta>>(new Map());
  const [filters, setFilters] = useState({
    province: undefined as string | undefined,
    city: undefined as string | undefined,
    district: undefined as string | undefined,
    search: '',
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [requestSeq, setRequestSeq] = useState(0);
  const [settledSeq, setSettledSeq] = useState(0);
  const [rows, setRows] = useState<CandidateRow[]>([]);
  const [total, setTotal] = useState(0);
  const [regionOptions, setRegionOptions] = useState<RegionOption[]>([]);
  const loading = open && settledSeq !== requestSeq;

  const metaById = useMemo(() => {
    const map = new Map<string, StoreCodeSelectionMeta>();
    (selectedMeta ?? []).forEach((m) => map.set(m.id, m));
    return map;
  }, [selectedMeta]);

  const provinces = useMemo(
    () =>
      [...new Set(regionOptions.map((o) => o.province).filter(Boolean) as string[])].sort((a, b) =>
        a.localeCompare(b, 'zh-CN'),
      ),
    [regionOptions],
  );
  const cities = useMemo(
    () =>
      [
        ...new Set(
          regionOptions
            .filter((o) => !filters.province || o.province === filters.province)
            .map((o) => o.city)
            .filter(Boolean) as string[],
        ),
      ].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [regionOptions, filters.province],
  );
  const districts = useMemo(
    () =>
      [
        ...new Set(
          regionOptions
            .filter(
              (o) =>
                (!filters.province || o.province === filters.province) &&
                (!filters.city || o.city === filters.city),
            )
            .map((o) => o.district)
            .filter(Boolean) as string[],
        ),
      ].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [regionOptions, filters.province, filters.city],
  );

  // 打开弹窗时同步表单已选值并触发候选列表加载
  function handleOpen() {
    setDraftIds(valueIds);
    const next = new Map<string, StoreCodeSelectionMeta>();
    valueIds.forEach((id) => {
      const m = metaById.get(id);
      if (m) next.set(id, m);
    });
    setDraftMeta(next);
    setRequestSeq((s) => s + 1);
    setOpen(true);
  }

  // 拉取候选门店码
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getTrpcClient()
      .areaCode.listStoreCodeCandidates.query({
        page,
        pageSize,
        search: filters.search || undefined,
        province: filters.province || undefined,
        city: filters.city || undefined,
        district: filters.district || undefined,
      })
      .then((res: CandidateListResponse) => {
        if (cancelled) return;
        setRows(res?.items ?? []);
        setTotal(res?.total ?? 0);
        setRegionOptions(res?.regionOptions ?? []);
      })
      .catch(() => {
        if (cancelled) return;
        setRows([]);
        setTotal(0);
      })
      .finally(() => {
        if (!cancelled) setSettledSeq(requestSeq);
      });
    return () => {
      cancelled = true;
    };
  }, [open, requestSeq, page, pageSize, filters]);

  function updateFilters(patch: Partial<typeof filters>) {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
    setRequestSeq((s) => s + 1);
  }

  const columns: ColumnType<CandidateRow>[] = [
    { title: '门店名称', dataIndex: 'storeName', key: 'storeName', width: 200, ellipsis: true },
    {
      title: '门店码',
      key: 'storeCode',
      width: 200,
      ellipsis: true,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <span>{r.name}</span>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {r.code}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '省 / 市 / 区',
      key: 'region',
      width: 190,
      ellipsis: true,
      render: (_, r) => [r.province, r.city, r.district].filter(Boolean).join(' / ') || '-',
    },
    {
      title: '地址',
      dataIndex: 'address',
      key: 'address',
      ellipsis: true,
      render: (v: string | null) => v || '-',
    },
    {
      title: '门店活码',
      key: 'liveCode',
      width: 110,
      render: (_, r) =>
        r.liveCodeActive ? <Tag color="purple">已绑定</Tag> : <Tag color="orange">未绑定</Tag>,
    },
  ];

  function handleSelectChange(keys: Key[], selectedRows: CandidateRow[]) {
    const ids = keys.map(String);
    setDraftIds(ids);
    setDraftMeta((prev) => {
      const next = new Map<string, StoreCodeSelectionMeta>();
      ids.forEach((id) => {
        const row = selectedRows.find((r) => r.id === id) ?? rows.find((r) => r.id === id);
        if (row) next.set(id, toMeta(row));
        else {
          const old = prev.get(id) ?? metaById.get(id);
          if (old) next.set(id, old);
        }
      });
      return next;
    });
  }

  function handleConfirm() {
    onChange?.(draftIds);
    const metas: StoreCodeSelectionMeta[] = draftIds.map(
      (id) => draftMeta.get(id) ?? metaById.get(id) ?? { id, name: id },
    );
    onMetaChange?.(metas);
    setOpen(false);
  }

  const selectedCount = valueIds.length;

  return (
    <>
      <Space wrap>
        <Button type="default" onClick={handleOpen} disabled={disabled}>
          {selectedCount > 0 ? `已选 ${selectedCount} 个门店码，点击调整` : '选择所含门店码'}
        </Button>
        {selectedCount > 0 && !disabled && (
          <Button
            type="link"
            danger
            onClick={() => {
              onChange?.([]);
              onMetaChange?.([]);
            }}
          >
            清空
          </Button>
        )}
      </Space>
      {selectedCount > 0 && (
        <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {valueIds.slice(0, 30).map((id) => {
            const meta = metaById.get(id);
            return (
              <Tag
                key={id}
                closable={!disabled}
                onClose={() => {
                  const nextIds = valueIds.filter((x) => x !== id);
                  onChange?.(nextIds);
                  onMetaChange?.((selectedMeta ?? []).filter((m) => m.id !== id));
                }}
              >
                {meta?.storeName ?? meta?.name ?? id}
                {meta?.city ? ` · ${meta.city}` : ''}
              </Tag>
            );
          })}
          {valueIds.length > 30 && <Tag>等共 {valueIds.length} 个</Tag>}
        </div>
      )}

      <Modal
        title="选择门店码（仅列出已生成且启用的门店码）"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={handleConfirm}
        okText={`确定（已选 ${draftIds.length} 个）`}
        width={1040}
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="未生成门店码的门店不在列表中；请先在本页点击「批量生成门店码」生成后再来勾选。"
        />
        <Space wrap style={{ marginBottom: 12 }}>
          <Select
            allowClear
            placeholder="省（可不选）"
            style={{ width: 140 }}
            value={filters.province}
            options={provinces.map((p) => ({ label: p, value: p }))}
            onChange={(v) =>
              updateFilters({ province: v || undefined, city: undefined, district: undefined })
            }
            showSearch
          />
          <Select
            allowClear
            placeholder="市（可不选）"
            style={{ width: 140 }}
            value={filters.city}
            options={cities.map((c) => ({ label: c, value: c }))}
            onChange={(v) => updateFilters({ city: v || undefined, district: undefined })}
            showSearch
          />
          <Select
            allowClear
            placeholder="区/县（可不选）"
            style={{ width: 140 }}
            value={filters.district}
            options={districts.map((d) => ({ label: d, value: d }))}
            onChange={(v) => updateFilters({ district: v || undefined })}
            showSearch
          />
          <Input.Search
            allowClear
            placeholder="搜索门店名 / 门店码 / 码名"
            style={{ width: 240 }}
            onSearch={(v) => updateFilters({ search: v })}
          />
        </Space>
        <Table<CandidateRow>
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          scroll={{ y: 360 }}
          rowSelection={{
            selectedRowKeys: draftIds,
            preserveSelectedRowKeys: true,
            onChange: handleSelectChange,
          }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 个可选门店码`,
            onChange: (p, ps) => {
              setPage(p);
              setPageSize(ps);
              setRequestSeq((s) => s + 1);
            },
          }}
        />
      </Modal>
    </>
  );
}
