import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import type { GuideStoresResponse } from '@meiliclub/shared';
import {
  MasterDataModeBanner,
  PageHeader,
  SourceOriginBadge,
  useIsEmbedded,
} from '../../../shared/components';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import {
  aggregateStores,
  deriveDealerOptions,
  mergeDealerOptions,
  ownerText,
  type DealerOption,
  type GuideStoresGuide,
  type StoreAggregateRow,
} from '../utils/guide-stores';

/**
 * 美导与门店（item 124，只读）：
 * 通过 tRPC channel.guide.stores 透传一物一码开放通道 GET /open/mall/query/guide_stores。
 * 两种视图：按美导看（归属经销商 / 总部 + 下辖门店清单）与按门店看（由 guides[].stores
 * 前端反聚合出门店 → 负责美导姓名去重）。keyword 与归属经销商过滤由服务端执行；
 * 经销商下拉选项从已加载的美导归属中合并派生（过滤后不塌缩）。
 */

const MAX_VISIBLE_TAGS = 6;

function NameTags({ names, emptyText }: { names: string[]; emptyText: string }) {
  if (names.length === 0) return <Typography.Text type="secondary">{emptyText}</Typography.Text>;
  const visible = names.slice(0, MAX_VISIBLE_TAGS);
  const rest = names.slice(MAX_VISIBLE_TAGS);
  return (
    <Space size={[4, 4]} wrap>
      {visible.map((name, index) => (
        <Tag key={`${name}-${index}`}>{name}</Tag>
      ))}
      {rest.length > 0 && (
        <Tooltip title={rest.join('、')}>
          <Tag>+{rest.length}</Tag>
        </Tooltip>
      )}
    </Space>
  );
}

export function GuideStoresPage() {
  const embedded = useIsEmbedded();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<GuideStoresResponse | null>(null);
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [dealerId, setDealerId] = useState<number | undefined>(undefined);
  const [dealerOptions, setDealerOptions] = useState<DealerOption[]>([]);
  const [activeTab, setActiveTab] = useState<'guide' | 'store'>('guide');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const input: { dealerId?: number; keyword?: string } = {};
      if (dealerId !== undefined) input.dealerId = dealerId;
      if (keyword) input.keyword = keyword;
      const res = (await getTrpcClient().channel.guide.stores.query(
        input,
      )) as unknown as GuideStoresResponse;
      setData(res);
      setDealerOptions((prev) => mergeDealerOptions(prev, deriveDealerOptions(res.guides)));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [dealerId, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const guides = useMemo(() => data?.guides ?? [], [data]);
  const stores = useMemo(() => aggregateStores(guides), [guides]);

  const guideColumns: ColumnType<GuideStoresGuide>[] = [
    { title: '美导姓名', dataIndex: 'name', key: 'name', width: 140 },
    {
      title: '编号',
      dataIndex: 'guideCode',
      key: 'guideCode',
      width: 120,
      render: (v: string | null) => v ?? '-',
    },
    {
      title: '归属',
      key: 'owner',
      width: 180,
      render: (_v, record) =>
        record.ownerType === 'HQ' ? <Tag color="blue">总部</Tag> : ownerText(record),
    },
    {
      title: '下辖门店数',
      dataIndex: 'storeCount',
      key: 'storeCount',
      width: 110,
      align: 'right',
    },
    {
      title: '下辖门店',
      key: 'stores',
      render: (_v, record) => (
        <NameTags names={record.stores.map((s) => s.name)} emptyText="暂无门店" />
      ),
    },
  ];

  const storeColumns: ColumnType<StoreAggregateRow>[] = [
    { title: '门店名称', dataIndex: 'name', key: 'name', width: 220 },
    { title: '门店编号', dataIndex: 'storeExtId', key: 'storeExtId', width: 110 },
    {
      title: '归属经销商',
      key: 'dealer',
      width: 180,
      render: (_v, record) =>
        record.dealerName ?? (record.dealerId != null ? `经销商 #${record.dealerId}` : '-'),
    },
    {
      title: '负责美导',
      key: 'guides',
      render: (_v, record) => <NameTags names={record.guides} emptyText="暂无负责美导" />,
    },
  ];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <MasterDataModeBanner domain="GUIDE_STORE" style={{ marginBottom: 0, width: '100%' }} />
      {embedded ? (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <SourceOriginBadge source="itemcode" syncedAt={data?.generatedAt} />
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新
          </Button>
        </div>
      ) : (
        <PageHeader
          title="美导与门店"
          badge={<SourceOriginBadge source="itemcode" syncedAt={data?.generatedAt} />}
          subtitle="实时透传一物一码开放通道的美导与下辖有效门店关系（只读）"
          extra={
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
          }
        />
      )}

      <Card>
        <Space wrap>
          <Input.Search
            allowClear
            enterButton="搜索"
            placeholder="搜索美导姓名 / 编号 / 门店名"
            style={{ width: 300 }}
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            onSearch={(value) => setKeyword(value.trim())}
          />
          <Select
            allowClear
            showSearch
            placeholder="归属经销商"
            style={{ width: 240 }}
            value={dealerId}
            onChange={(value) => setDealerId(value)}
            options={dealerOptions}
            optionFilterProp="label"
          />
          <Typography.Text type="secondary">
            共 {guides.length} 位美导 · {stores.length} 家门店
            {data?.generatedAt ? ` · 数据生成于 ${data.generatedAt}` : ''}
          </Typography.Text>
        </Space>
      </Card>

      {error && (
        <Alert
          type="error"
          showIcon
          message="加载失败"
          description={error}
          action={
            <Button size="small" onClick={() => void load()}>
              重试
            </Button>
          }
        />
      )}

      <Card>
        <Tabs
          activeKey={activeTab}
          onChange={(key) => setActiveTab(key as 'guide' | 'store')}
          items={[
            {
              key: 'guide',
              label: `按美导看（${guides.length}）`,
              children: (
                <Table<GuideStoresGuide>
                  rowKey="guideExtId"
                  size="small"
                  loading={loading}
                  dataSource={guides}
                  columns={guideColumns}
                  pagination={{ pageSize: 20, hideOnSinglePage: true }}
                  locale={{ emptyText: <Empty description="暂无美导数据" /> }}
                />
              ),
            },
            {
              key: 'store',
              label: `按门店看（${stores.length}）`,
              children: (
                <Table<StoreAggregateRow>
                  rowKey="storeExtId"
                  size="small"
                  loading={loading}
                  dataSource={stores}
                  columns={storeColumns}
                  pagination={{ pageSize: 20, hideOnSinglePage: true }}
                  locale={{ emptyText: <Empty description="暂无门店数据" /> }}
                />
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
