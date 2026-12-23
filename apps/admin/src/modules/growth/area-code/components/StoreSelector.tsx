import { useEffect, useMemo, useState, type Key } from 'react';
import { Alert, Button, Input, Modal, Select, Space, Table, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';

export interface StoreSelectionMeta {
  id: string;
  storeName?: string | null;
  name?: string | null;
  province?: string | null;
  city?: string | null;
  district?: string | null;
}

interface CandidateRow {
  id: string;
  storeId: string;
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

interface StoreSelectorProps {
  value?: string[];
  onChange?: (ids: string[]) => void;
  selectedMeta?: StoreSelectionMeta[];
  onMetaChange?: (meta: StoreSelectionMeta[]) => void;
  disabled?: boolean;
}

function toMeta(row: CandidateRow): StoreSelectionMeta {
  return {
    id: row.id,
    storeName: row.storeName,
    name: row.storeName,
    province: row.province,
    city: row.city,
    district: row.district,
  };
}

/**
 * 区域码所含门店选择器：
 * - 只列营业中、未软删且绑定了启用中活码的门店
 * - 省/市/区为可选多级筛选条件（任意一级可停），支持关键字搜索与服务端分页
 */
export function StoreSelector({
  value,
  onChange,
  selectedMeta,
  onMetaChange,
  disabled,
}: StoreSelectorProps) {
  const valueIds = useMemo(() => value ?? [], [value]);
  const [open, setOpen] = useState(false);
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [draftMeta, setDraftMeta] = useState<Map<string, StoreSelectionMeta>>(new Map());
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
    const map = new Map<string, StoreSelectionMeta>();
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
    const next = new Map<string, StoreSelectionMeta>();
    valueIds.forEach((id) => {
      const m = metaById.get(id);
      if (m) next.set(id, m);
    });
    setDraftMeta(next);
    setRequestSeq((s) => s + 1);
    setOpen(true);
  }

  // 拉取候选门店
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getTrpcClient()
      .areaCode.listStoreCandidates.query({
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
    { title: '门店名称', dataIndex: 'storeName', key: 'storeName', width: 220, ellipsis: true },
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
      const next = new Map<string, StoreSelectionMeta>();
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
    const metas: StoreSelectionMeta[] = draftIds.map(
      (id) => draftMeta.get(id) ?? metaById.get(id) ?? { id, storeName: id },
    );
    onMetaChange?.(metas);
    setOpen(false);
  }

  const selectedCount = valueIds.length;

  return (
    <>
      <Space wrap>
        <Button type="default" onClick={handleOpen} disabled={disabled}>
          {selectedCount > 0 ? `已选 ${selectedCount} 家门店，点击调整` : '选择所含门店'}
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
          {valueIds.length > 30 && <Tag>等共 {valueIds.length} 家</Tag>}
        </div>
      )}

      <Modal
        title="选择门店（仅列出营业中且已绑定启用中活码的门店）"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={handleConfirm}
        okText={`确定（已选 ${draftIds.length} 家）`}
        width={1040}
        destroyOnClose
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="未绑定启用中活码的门店不在列表中；请先在「活码 → 门店活码」批量生成或手工绑定后再来勾选。"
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
            placeholder="搜索门店名 / 地址"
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
            showTotal: (t) => `共 ${t} 家可选门店`,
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
