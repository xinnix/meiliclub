import { useTable } from '@refinedev/core';
import { List } from '@refinedev/antd';
import { Table, Card, Input, Space, Select, App, Popconfirm, Typography } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useIsEmbedded } from '../../../shared/components';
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

const SESSION_STATES = [
  'GREETING',
  'NEEDS_DISCOVERY',
  'PRODUCT_MATCH',
  'OBJECTION_HANDLING',
  'CLOSING',
  'CONVERTED',
  'ESCALATED',
  'TIMED_OUT',
];

export const SessionListPage = () => {
  const embedded = useIsEmbedded();
  const [searchParams] = useSearchParams();
  // 支持外部带参跳转（工作台待办等）：/kf/sessions?state=ESCALATED
  const [searchText, setSearchText] = useState('');
  const [stateFilter, setStateFilter] = useState<string | undefined>(
    searchParams.get('state') || undefined,
  );
  const navigate = useNavigate();
  const { message } = App.useApp();

  const { tableQuery, currentPage, setCurrentPage, pageSize, setPageSize } = useTable<Session>({
    resource: 'wechatKf.session',
    pagination: { currentPage: 1, pageSize: 20, mode: 'server' },
    filters: {
      initial: [
        ...(searchText
          ? [{ field: 'search', operator: 'contains' as const, value: searchText } as LooseValue]
          : []),
        ...(stateFilter
          ? [{ field: 'state', operator: 'eq' as const, value: stateFilter } as LooseValue]
          : []),
      ],
    },
  });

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

  return (
    <div style={{ padding: embedded ? 0 : 24 }}>
      <List>
        <Card bordered={!embedded} styles={embedded ? { body: { padding: 0 } } : undefined}>
          {!embedded && (
            <h1 style={{ margin: '0 0 16px 0', fontSize: 20, fontWeight: 600 }}>会话管理</h1>
          )}

          <Space style={{ marginBottom: 16 }}>
            <Input
              placeholder="搜索访客昵称"
              prefix={<SearchOutlined />}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              style={{ width: 240 }}
              allowClear
            />
            <Select
              placeholder="会话状态"
              value={stateFilter}
              onChange={setStateFilter}
              style={{ width: 140 }}
              allowClear
              options={SESSION_STATES.map((s) => ({ value: s, label: s }))}
            />
          </Space>

          <Table
            columns={columns}
            rowKey="id"
            dataSource={result?.data || []}
            loading={tableQuery.isLoading}
            pagination={{
              current: currentPage,
              pageSize,
              total: result?.total || 0,
              onChange: (page, size) => {
                setCurrentPage(page);
                setPageSize(size);
              },
              showSizeChanger: true,
              showTotal: (total) => `共 ${total} 条`,
            }}
          />
        </Card>
      </List>
    </div>
  );
};
