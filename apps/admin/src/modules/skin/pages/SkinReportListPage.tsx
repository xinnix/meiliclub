import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Col,
  DatePicker,
  Input,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined, UserOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { SKIN_TIP_SKIN_TYPE_OPTIONS } from '@meiliclub/shared';
import { PageHeader } from '../../../shared/components/PageHeader';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ADMIN_BRAND_COLORS } from '../../../shared/theme/adminTheme';
import { SkinReportDetailDrawer } from '../components/SkinReportDetailDrawer';

interface SkinReportListRow {
  id: string;
  userId: string;
  contactId: string | null;
  customerId: string;
  user: {
    id: string;
    nickname: string | null;
    avatar: string | null;
    phone: string | null;
  };
  source: string;
  skinType: string;
  concerns: string[];
  summary: string;
  overallScore: number | null;
  recommendCount: number;
  recommendServiceCount: number;
  recommendGoodsCount: number;
  hasPhoto: boolean;
  hasClaimedCouponAfter: boolean;
  hasOrderedAfter: boolean;
  reportedAt: string;
}

interface SkinReportStatsData {
  totalReports: number;
  totalTestedUsers: number;
  recent7DaysUsers: number;
  recent30DaysUsers: number;
  skinTypeDistribution: Array<{ skinType: string; count: number }>;
  convertedCouponUsers: number;
  convertedOrderUsers: number;
  convertedUsers: number;
  conversionRate: number;
}

interface SkinReportListResponse {
  items: SkinReportListRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const DEFAULT_PAGE_SIZE = 20;

/**
 * 测肤洞察列表页（/skin-reports，Phase 3 盲区 1）：
 * 顶部紧凑 KPI 概览 + 肤质/来源/关键词/时间筛选 + 客户 360 直达 + 右侧完整报告抽屉。
 */
export function SkinReportListPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [skinType, setSkinType] = useState<string | undefined>();
  const [source, setSource] = useState<'SOFT' | 'DEVICE' | undefined>();
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [activeReportId, setActiveReportId] = useState<string | null>(null);

  const startDate = dateRange?.[0]?.format('YYYY-MM-DD');
  const endDate = dateRange?.[1]?.format('YYYY-MM-DD');

  const statsQuery = useQuery<SkinReportStatsData>({
    queryKey: ['skin-reports-stats'],
    queryFn: () => getTrpcClient().skin.report.stats.query(),
  });

  const listQuery = useQuery<SkinReportListResponse>({
    queryKey: ['skin-reports-list', page, pageSize, keyword, skinType, source, startDate, endDate],
    queryFn: () =>
      getTrpcClient().skin.report.list.query({
        page,
        pageSize,
        ...(keyword ? { keyword } : {}),
        ...(skinType ? { skinType } : {}),
        ...(source ? { source } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
      }),
  });

  const skinTypeOptions = useMemo(() => {
    const merged = new Set<string>(SKIN_TIP_SKIN_TYPE_OPTIONS);
    for (const item of statsQuery.data?.skinTypeDistribution ?? []) {
      if (item.skinType) merged.add(item.skinType);
    }
    return Array.from(merged).map((v) => ({ label: v, value: v }));
  }, [statsQuery.data?.skinTypeDistribution]);

  const topSkinType = statsQuery.data?.skinTypeDistribution?.[0];

  const handleReset = () => {
    setKeywordInput('');
    setKeyword('');
    setSkinType(undefined);
    setSource(undefined);
    setDateRange(null);
    setPage(1);
  };

  const columns: ColumnsType<SkinReportListRow> = [
    {
      title: '客户',
      key: 'user',
      width: 210,
      render: (_, row) => (
        <Space size={8}>
          <Avatar size="small" src={row.user.avatar || undefined} icon={<UserOutlined />} />
          <div style={{ minWidth: 0 }}>
            <Link to={`/customers/${row.customerId}`} style={{ fontWeight: 500 }}>
              {row.user.nickname || '未命名顾客'}
            </Link>
            <div style={{ fontSize: 12, color: '#8c8c8c' }}>{row.user.phone || '未留手机号'}</div>
          </div>
        </Space>
      ),
    },
    {
      title: '来源',
      dataIndex: 'source',
      key: 'source',
      width: 100,
      render: (val: string) => (
        <Tag color={val === 'DEVICE' ? 'purple' : 'blue'}>
          {val === 'DEVICE' ? '仪器导入' : '自助测肤'}
        </Tag>
      ),
    },
    {
      title: '肤质类型',
      dataIndex: 'skinType',
      key: 'skinType',
      width: 110,
      render: (val: string) => <Tag color="geekblue">{val}</Tag>,
    },
    {
      title: '主要肌肤问题',
      dataIndex: 'concerns',
      key: 'concerns',
      width: 220,
      render: (concerns: string[]) =>
        concerns.length > 0 ? (
          <Space size={4} wrap>
            {concerns.slice(0, 3).map((c) => (
              <Tag key={c} style={{ marginInlineEnd: 0 }}>
                {c}
              </Tag>
            ))}
            {concerns.length > 3 && <Tag>+{concerns.length - 3}</Tag>}
          </Space>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: '综合分',
      dataIndex: 'overallScore',
      key: 'overallScore',
      width: 90,
      render: (val: number | null) =>
        val != null ? (
          <Typography.Text
            strong
            style={{
              color: val >= 80 ? '#52c41a' : val >= 60 ? ADMIN_BRAND_COLORS.primary : '#fa8c16',
            }}
          >
            {val} 分
          </Typography.Text>
        ) : (
          '—'
        ),
    },
    {
      title: '推荐方案',
      key: 'recommend',
      width: 145,
      render: (_, row) =>
        row.recommendCount > 0 ? (
          <Typography.Text style={{ fontSize: 12 }}>
            服务 {row.recommendServiceCount} · 商品 {row.recommendGoodsCount}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary">无推荐</Typography.Text>
        ),
    },
    {
      title: '测肤后转化',
      key: 'conversion',
      width: 150,
      render: (_, row) =>
        row.hasClaimedCouponAfter || row.hasOrderedAfter ? (
          <Space size={4} wrap>
            {row.hasClaimedCouponAfter && <Tag color="green">已领券</Tag>}
            {row.hasOrderedAfter && <Tag color="gold">已下单</Tag>}
          </Space>
        ) : (
          <Typography.Text type="secondary">暂无</Typography.Text>
        ),
    },
    {
      title: '测肤时间',
      dataIndex: 'reportedAt',
      key: 'reportedAt',
      width: 160,
      render: (val: string) => dayjs(val).format('YYYY-MM-DD HH:mm'),
    },
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: 110,
      render: (_, row) => (
        <Button type="link" size="small" onClick={() => setActiveReportId(row.id)}>
          查看报告
        </Button>
      ),
    },
  ];

  const stats = statsQuery.data;

  return (
    <div>
      <PageHeader
        title="测肤洞察"
        subtitle="汇聚小程序顾客 AI 自助测肤与仪器精测报告，追踪肤质分布、推荐方案与测肤后领券/下单转化"
        extra={
          <Button
            icon={<ReloadOutlined />}
            onClick={() => {
              void statsQuery.refetch();
              void listQuery.refetch();
            }}
          >
            刷新
          </Button>
        }
      />

      {/* 顶部紧凑 KPI 摘要卡 */}
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="borderless">
            <Statistic
              title="总测肤次数"
              value={stats?.totalReports ?? 0}
              suffix="次"
              valueStyle={{ color: ADMIN_BRAND_COLORS.primary }}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              累计覆盖 {stats?.totalTestedUsers ?? 0} 位顾客
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="borderless">
            <Statistic title="近 30 日测肤人数" value={stats?.recent30DaysUsers ?? 0} suffix="人" />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              近 7 日活跃测肤 {stats?.recent7DaysUsers ?? 0} 人
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="borderless">
            <Statistic
              title="高频肤质 Top"
              value={topSkinType ? topSkinType.skinType : '暂无'}
              suffix={topSkinType ? `（${topSkinType.count} 次）` : undefined}
            />
            <div style={{ marginTop: 4 }}>
              {(stats?.skinTypeDistribution ?? []).slice(1, 4).map((item) => (
                <Tag key={item.skinType} style={{ fontSize: 11 }}>
                  {item.skinType} {item.count}
                </Tag>
              ))}
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card size="small" variant="borderless">
            <Statistic
              title="后续转化人数（领券/下单）"
              value={stats?.convertedUsers ?? 0}
              suffix={stats ? `人（${stats.conversionRate}%）` : '人'}
              valueStyle={{ color: '#52c41a' }}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              领券 {stats?.convertedCouponUsers ?? 0} 人 · 下单 {stats?.convertedOrderUsers ?? 0} 人
            </Typography.Text>
          </Card>
        </Col>
      </Row>

      <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            allowClear
            placeholder="搜客户昵称 / 手机号"
            style={{ width: 220 }}
            value={keywordInput}
            onChange={(e) => {
              setKeywordInput(e.target.value);
              if (!e.target.value) {
                setKeyword('');
                setPage(1);
              }
            }}
            onSearch={(val) => {
              setKeyword(val.trim());
              setPage(1);
            }}
          />
          <Select
            allowClear
            placeholder="按肤质筛选"
            style={{ width: 150 }}
            value={skinType}
            options={skinTypeOptions}
            onChange={(val) => {
              setSkinType(val);
              setPage(1);
            }}
          />
          <Select
            allowClear
            placeholder="测肤来源"
            style={{ width: 130 }}
            value={source}
            options={[
              { label: '自助测肤', value: 'SOFT' },
              { label: '仪器导入', value: 'DEVICE' },
            ]}
            onChange={(val) => {
              setSource(val);
              setPage(1);
            }}
          />
          <DatePicker.RangePicker
            value={dateRange}
            onChange={(vals) => {
              setDateRange(vals);
              setPage(1);
            }}
          />
          {(keyword || skinType || source || dateRange) && (
            <Button onClick={handleReset}>重置</Button>
          )}
        </Space>

        {listQuery.isError && (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 12 }}
            message="加载测肤报告列表失败"
            description={listQuery.error instanceof Error ? listQuery.error.message : '请稍后重试'}
          />
        )}

        <Table<SkinReportListRow>
          rowKey="id"
          loading={listQuery.isLoading}
          columns={columns}
          dataSource={listQuery.data?.items ?? []}
          scroll={{ x: 1180 }}
          pagination={{
            current: page,
            pageSize,
            total: listQuery.data?.total ?? 0,
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 条测肤报告`,
            onChange: (nextPage, nextPageSize) => {
              setPage(nextPage);
              if (nextPageSize !== pageSize) {
                setPageSize(nextPageSize);
                setPage(1);
              }
            },
          }}
        />
      </Card>

      <SkinReportDetailDrawer reportId={activeReportId} onClose={() => setActiveReportId(null)} />
    </div>
  );
}
