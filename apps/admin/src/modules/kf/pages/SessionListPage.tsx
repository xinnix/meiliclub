import { useTable } from '@refinedev/core';
import {
  Table,
  Card,
  Input,
  Space,
  Select,
  App,
  Popconfirm,
  Typography,
  Button,
  Empty,
} from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { SessionStateTag, IntentLevelTag, KfServiceStateTag } from '../components/SessionStateTag';
import type { LooseValue } from '../../../types/api';

interface Session {
  id: string;
  sessionKey: string;
  openKfId: string;
  state: string;
  intentLevel: string;
  kfServiceState?: number | null;
  sessionRound?: number;
  turnCount: number;
  lastActiveAt: string;
  contact?: {
    id: string;
    nickname?: string;
    openId: string;
  };
}

const SESSION_STATE_OPTIONS = [
  { value: 'GREETING', label: '欢迎接待' },
  { value: 'NEEDS_DISCOVERY', label: '需求了解' },
  { value: 'PRODUCT_MATCH', label: '方案推荐' },
  { value: 'OBJECTION_HANDLING', label: '异议处理' },
  { value: 'CLOSING', label: '促单成交' },
  { value: 'CONVERTED', label: '已成交' },
  { value: 'ESCALATED', label: '已转人工' },
  { value: 'TIMED_OUT', label: '已结束/超时' },
];

export const SessionListPage = ({ embedded: embeddedProp }: { embedded?: boolean } = {}) => {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const [searchParams, setSearchParams] = useSearchParams();
  // 支持外部带参跳转（工作台待办 / 客户详情等）：/kf/sessions?state=ESCALATED&contactId=xxx
  const [searchText, setSearchText] = useState('');
  const [stateFilter, setStateFilter] = useState<string | undefined>(
    searchParams.get('state') || undefined,
  );
  const contactIdFilter = searchParams.get('contactId') || undefined;
  const navigate = useNavigate();
  const { message } = App.useApp();

  const { tableQuery, currentPage, setCurrentPage, pageSize, setPageSize, setFilters } =
    useTable<Session>({
      resource: 'wechatKf.session',
      pagination: { currentPage: 1, pageSize: 20, mode: 'server' },
      filters: {
        initial: [
          ...(stateFilter
            ? [{ field: 'state', operator: 'eq' as const, value: stateFilter } as LooseValue]
            : []),
          ...(contactIdFilter
            ? [
                {
                  field: 'contactId',
                  operator: 'eq' as const,
                  value: contactIdFilter,
                } as LooseValue,
              ]
            : []),
        ],
      },
    });

  useEffect(() => {
    const nextFilters: LooseValue[] = [];
    if (searchText.trim()) {
      nextFilters.push({ field: 'search', operator: 'contains', value: searchText.trim() });
    }
    if (stateFilter) {
      nextFilters.push({ field: 'state', operator: 'eq', value: stateFilter });
    }
    if (contactIdFilter) {
      nextFilters.push({ field: 'contactId', operator: 'eq', value: contactIdFilter });
    }
    setFilters(nextFilters, 'replace');
  }, [searchText, stateFilter, contactIdFilter, setFilters]);

  const handleReset = () => {
    setSearchText('');
    setStateFilter(undefined);
    if (searchParams.has('state') || searchParams.has('contactId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('state');
      next.delete('contactId');
      setSearchParams(next, { replace: true });
    }
    setCurrentPage(1);
  };

  const hasActiveFilters = Boolean(searchText.trim() || stateFilter || contactIdFilter);

  const result = tableQuery.data;

  const handleTakeOver = async (session: Session) => {
    try {
      const trpc = getTrpcClient() as LooseValue;
      await trpc.wechatKf.session.takeOver.mutate({ id: session.id });
      message.success('已接手会话');
      tableQuery.refetch();
    } catch (e) {
      message.error('接手失败: ' + (e.message || '未知错误'));
    }
  };

  // 关闭会话：结束企微侧接待（trans(4)）并复位本地状态；顾客下一条消息回到 AI 接待
  const handleCloseSession = async (session: Session) => {
    try {
      const trpc = getTrpcClient() as LooseValue;
      await trpc.wechatKf.session.closeSession.mutate({ id: session.id });
      message.success('已关闭会话');
      tableQuery.refetch();
    } catch (e) {
      message.error('关闭失败: ' + (e.message || '未知错误'));
    }
  };

  const columns = [
    {
      title: '访客',
      width: 150,
      render: (_: LooseValue, record: Session) =>
        record.contact?.nickname || record.contact?.openId?.slice(-8) || '-',
    },
    {
      title: '会话 ID',
      width: 150,
      render: (_: LooseValue, record: Session) => (
        <Typography.Text
          copyable={{ text: record.id, tooltips: ['复制完整会话 ID', '已复制'] }}
          style={{ fontFamily: 'monospace', fontSize: 12 }}
        >
          {record.id}
        </Typography.Text>
      ),
    },
    {
      title: '进线',
      width: 80,
      render: (_: LooseValue, record: Session) =>
        record.sessionRound ? `第 ${record.sessionRound} 次` : '-',
    },
    {
      title: '客服账号',
      dataIndex: 'openKfId',
      width: 160,
      render: (id: string) => id?.slice(-12) || '-',
    },
    {
      title: '接待状态',
      dataIndex: 'kfServiceState',
      width: 110,
      render: (state: number | null | undefined) => <KfServiceStateTag state={state} />,
    },
    {
      title: '销售阶段',
      dataIndex: 'state',
      width: 100,
      render: (state: string) => <SessionStateTag state={state} />,
    },
    {
      title: '意向度',
      dataIndex: 'intentLevel',
      width: 90,
      render: (level: string) => <IntentLevelTag level={level} />,
    },
    {
      title: '消息轮数',
      dataIndex: 'turnCount',
      width: 90,
    },
    {
      title: '最后活跃',
      dataIndex: 'lastActiveAt',
      width: 180,
      render: (date: string) => (date ? new Date(date).toLocaleString('zh-CN') : '-'),
    },
    {
      title: '操作',
      width: 200,
      render: (_: LooseValue, record: Session) => (
        <Space>
          <a onClick={() => navigate(`/kf/sessions/${record.id}`)}>进入会话</a>
          {['GREETING', 'NEEDS_DISCOVERY', 'PRODUCT_MATCH', 'OBJECTION_HANDLING'].includes(
            record.state,
          ) && (
            <a onClick={() => handleTakeOver(record)} style={{ color: '#ff4d4f' }}>
              接手
            </a>
          )}
          {record.kfServiceState !== 4 && (
            <Popconfirm
              title="关闭后访客下一条消息将由 AI 接待，确认关闭？"
              onConfirm={() => handleCloseSession(record)}
            >
              <a>关闭</a>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const tableContent = (
    <>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          placeholder="搜索访客昵称或会话 Key"
          prefix={<SearchOutlined />}
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            setCurrentPage(1);
          }}
          style={{ width: 240 }}
          allowClear
        />
        <Select
          placeholder="销售阶段"
          value={stateFilter}
          onChange={(val) => {
            setStateFilter(val);
            setCurrentPage(1);
          }}
          style={{ width: 150 }}
          allowClear
          options={SESSION_STATE_OPTIONS}
        />
        {hasActiveFilters && (
          <Button icon={<ReloadOutlined />} onClick={handleReset}>
            重置
          </Button>
        )}
      </Space>

      <Table
        columns={columns}
        rowKey="id"
        dataSource={result?.data || []}
        loading={tableQuery.isLoading}
        scroll={{ x: 1200 }}
        locale={{ emptyText: <Empty description="暂无客服会话记录" /> }}
        pagination={{
          current: currentPage,
          pageSize,
          total: result?.total || 0,
          onChange: (page, size) => {
            setCurrentPage(page);
            if (size !== pageSize) {
              setPageSize(size);
              setCurrentPage(1);
            }
          },
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 条`,
        }}
      />
    </>
  );

  if (embedded) {
    return <div>{tableContent}</div>;
  }

  return (
    <div>
      <PageHeader title="会话管理" subtitle="查看与接管微信客服 AI 接待会话" />
      <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
        {tableContent}
      </Card>
    </div>
  );
};
