import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

interface StaffAgentRunRow {
  id: string;
  staffAccountId: string | null;
  staffExtId: number | null;
  staffAccount: {
    id: string;
    name: string;
    scope: string;
    dealerName: string;
    brandName: string;
    staffExtId: number;
  } | null;
  sceneKey: string;
  status: 'SUCCESS' | 'ERROR' | 'DEGRADED';
  toolNames: string[];
  actionCount: number;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  resultSummary: string | null;
  error: string | null;
  refType: string | null;
  refId: string | null;
  createdAt: string;
}

interface StaffAgentActionRow {
  id: string;
  runId: string;
  toolName: string;
  args: unknown;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED' | 'EXECUTED';
  result: string | null;
  error: string | null;
  confirmedAt: string | null;
  createdAt: string;
}

interface StaffAgentRunDetail extends StaffAgentRunRow {
  actions: StaffAgentActionRow[];
}

interface StaffAgentRunListResponse {
  items: StaffAgentRunRow[];
  total: number;
  page: number;
  pageSize: number;
}

const RUN_STATUS_META: Record<string, { label: string; color: string }> = {
  SUCCESS: { label: '成功', color: 'success' },
  DEGRADED: { label: '降级', color: 'warning' },
  ERROR: { label: '失败', color: 'error' },
};

const ACTION_STATUS_META: Record<string, { label: string; color: string }> = {
  EXECUTED: { label: '已执行', color: 'success' },
  CONFIRMED: { label: '已确认执行', color: 'green' },
  PENDING: { label: '待员工确认', color: 'processing' },
  CANCELLED: { label: '已取消', color: 'default' },
  EXPIRED: { label: '已过期', color: 'warning' },
};

const SCENE_LABELS: Record<string, string> = {
  staff_chat: '小芬对话',
  staff_today: '今日速报',
  staff_script: '沟通话术',
  staff_daily_report: '员工日报',
  staff_info_digest: '资讯 AI 摘要',
  staff_content_remix: '内容一键成稿',
  staff_performance_draft: '绩效草稿',
  staff_task_create: '任务创建',
  staff_customer_phone: '客户电话查询',
  staff_memory_save: '客户记忆保存',
};

/**
 * 员工端「小芬」AI 执行审计（挂载在 /agent-triggers?tab=staff-runs，Phase 3 盲区 3A）。
 * 只读追溯员工端触发记录、耗时、Token、工具调用与完整 StaffAgentAction 动作链。
 */
export function StaffAgentRunListPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState<string | undefined>();
  const [sceneKey, setSceneKey] = useState<string | undefined>();
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [dateRange, setDateRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  const startDate = dateRange?.[0]?.format('YYYY-MM-DD');
  const endDate = dateRange?.[1]?.format('YYYY-MM-DD');

  const listQuery = useQuery<StaffAgentRunListResponse>({
    queryKey: ['staff-agent-runs', page, pageSize, status, sceneKey, keyword, startDate, endDate],
    queryFn: () =>
      getTrpcClient().agentRun.staff.list.query({
        page,
        pageSize,
        ...(status ? { status } : {}),
        ...(sceneKey ? { sceneKey } : {}),
        ...(keyword ? { keyword } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
      }),
  });

  const detailQuery = useQuery<StaffAgentRunDetail>({
    queryKey: ['staff-agent-run-detail', activeRunId],
    enabled: Boolean(activeRunId),
    queryFn: () => getTrpcClient().agentRun.staff.getOne.query({ id: activeRunId! }),
  });

  const columns: ColumnsType<StaffAgentRunRow> = [
    {
      title: '触发时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 155,
      render: (val: string) => dayjs(val).format('YYYY-MM-DD HH:mm:ss'),
    },
    {
      title: '触发员工',
      key: 'staff',
      width: 190,
      render: (_, row) =>
        row.staffAccount ? (
          <div>
            <Space size={4}>
              <span style={{ fontWeight: 500 }}>{row.staffAccount.name}</span>
              <Tag style={{ marginInlineEnd: 0 }}>{row.staffAccount.scope}</Tag>
            </Space>
            <div style={{ fontSize: 12, color: '#8c8c8c' }}>{row.staffAccount.dealerName}</div>
          </div>
        ) : (
          <Typography.Text type="secondary">
            {row.staffExtId != null ? `staff#${row.staffExtId}` : '未知员工'}
          </Typography.Text>
        ),
    },
    {
      title: '场景 / 任务类型',
      dataIndex: 'sceneKey',
      key: 'sceneKey',
      width: 150,
      render: (val: string) => (
        <div>
          <div>{SCENE_LABELS[val] ?? val}</div>
          {SCENE_LABELS[val] && (
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              {val}
            </Typography.Text>
          )}
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 85,
      render: (val: string) => {
        const meta = RUN_STATUS_META[val] ?? { label: val, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '耗时',
      dataIndex: 'latencyMs',
      key: 'latencyMs',
      width: 90,
      render: (val: number | null) => (val != null ? `${(val / 1000).toFixed(2)}s` : '—'),
    },
    {
      title: '工具动作',
      key: 'actions',
      width: 170,
      render: (_, row) => (
        <Space size={4} wrap>
          <Tag color={row.actionCount > 0 ? 'purple' : 'default'}>{row.actionCount} 步</Tag>
          {row.toolNames.slice(0, 2).map((t) => (
            <Tag key={t} style={{ marginInlineEnd: 0, fontSize: 11 }}>
              {t}
            </Tag>
          ))}
          {row.toolNames.length > 2 && <Tag>+{row.toolNames.length - 2}</Tag>}
        </Space>
      ),
    },
    {
      title: '摘要 / 错误信息',
      key: 'summary',
      ellipsis: true,
      render: (_, row) =>
        row.error ? (
          <Typography.Text type="danger" ellipsis>
            {row.error}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary" ellipsis>
            {row.resultSummary || '—'}
          </Typography.Text>
        ),
    },
    {
      title: '操作',
      key: 'ops',
      fixed: 'right',
      width: 95,
      render: (_, row) => (
        <Button type="link" size="small" onClick={() => setActiveRunId(row.id)}>
          动作链
        </Button>
      ),
    },
  ];

  const detail = detailQuery.data;

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Space wrap>
        <Input.Search
          allowClear
          placeholder="搜员工姓名 / 门店 / 场景 / 摘要或错误"
          style={{ width: 260 }}
          value={keywordInput}
          onChange={(e) => {
            setKeywordInput(e.target.value);
            if (!e.target.value) {
              setKeyword('');
              setPage(1);
            }
          }}
          onSearch={(v) => {
            setKeyword(v.trim());
            setPage(1);
          }}
        />
        <Select
          allowClear
          placeholder="运行状态"
          style={{ width: 120 }}
          value={status}
          options={Object.entries(RUN_STATUS_META).map(([value, m]) => ({
            value,
            label: m.label,
          }))}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        <Select
          allowClear
          placeholder="场景类型"
          style={{ width: 160 }}
          value={sceneKey}
          options={Object.entries(SCENE_LABELS).map(([value, label]) => ({ value, label }))}
          onChange={(v) => {
            setSceneKey(v);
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
        {(status || sceneKey || keyword || dateRange) && (
          <Button
            onClick={() => {
              setStatus(undefined);
              setSceneKey(undefined);
              setKeywordInput('');
              setKeyword('');
              setDateRange(null);
              setPage(1);
            }}
          >
            重置
          </Button>
        )}
      </Space>

      {listQuery.isError && (
        <Alert
          type="error"
          showIcon
          message="加载员工端小芬审计失败"
          description={listQuery.error instanceof Error ? listQuery.error.message : '请稍后重试'}
        />
      )}

      <Table<StaffAgentRunRow>
        rowKey="id"
        loading={listQuery.isLoading}
        columns={columns}
        dataSource={listQuery.data?.items ?? []}
        scroll={{ x: 1120 }}
        pagination={{
          current: page,
          pageSize,
          total: listQuery.data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条运行审计`,
          onChange: (p, ps) => {
            setPage(p);
            if (ps !== pageSize) {
              setPageSize(ps);
              setPage(1);
            }
          },
        }}
      />

      <Drawer
        title="员工端小芬执行详情与动作链"
        placement="right"
        width={680}
        open={Boolean(activeRunId)}
        onClose={() => setActiveRunId(null)}
        destroyOnClose
      >
        {detailQuery.isLoading ? (
          <div style={{ textAlign: 'center', padding: '48px 0' }}>
            <Spin tip="加载动作链..." />
          </div>
        ) : detailQuery.isError ? (
          <Alert
            type="error"
            showIcon
            message="加载运行详情失败"
            description={
              detailQuery.error instanceof Error ? detailQuery.error.message : '请稍后重试'
            }
          />
        ) : !detail ? (
          <Empty description="暂无记录" />
        ) : (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="触发员工">
                {detail.staffAccount
                  ? `${detail.staffAccount.name}（${detail.staffAccount.scope} · ${detail.staffAccount.dealerName}）`
                  : `staff#${detail.staffExtId ?? '-'}`}
              </Descriptions.Item>
              <Descriptions.Item label="场景">
                {SCENE_LABELS[detail.sceneKey] ?? detail.sceneKey}
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={RUN_STATUS_META[detail.status]?.color}>
                  {RUN_STATUS_META[detail.status]?.label ?? detail.status}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="耗时">
                {detail.latencyMs != null ? `${(detail.latencyMs / 1000).toFixed(2)}s` : '—'}
              </Descriptions.Item>
              <Descriptions.Item label="Token 用量">
                入 {detail.inputTokens ?? '—'} / 出 {detail.outputTokens ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="触发时间">
                {dayjs(detail.createdAt).format('YYYY-MM-DD HH:mm:ss')}
              </Descriptions.Item>
              {detail.refType && (
                <Descriptions.Item label="关联业务对象" span={2}>
                  {detail.refType}: {detail.refId ?? '—'}
                </Descriptions.Item>
              )}
            </Descriptions>

            {detail.error && (
              <Alert type="error" showIcon message="执行错误" description={detail.error} />
            )}

            {detail.resultSummary && (
              <Card size="small" title="结果摘要（不含 Prompt 原文）">
                <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                  {detail.resultSummary}
                </Typography.Paragraph>
              </Card>
            )}

            <Card size="small" title={`工具动作执行链（共 ${detail.actions.length} 步）`}>
              {detail.actions.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="本次运行未产生工具调用动作"
                />
              ) : (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  {detail.actions.map((action, index) => {
                    const meta = ACTION_STATUS_META[action.status] ?? {
                      label: action.status,
                      color: 'default',
                    };
                    return (
                      <Card
                        key={action.id}
                        size="small"
                        type="inner"
                        title={
                          <Space>
                            <Typography.Text strong>
                              #{index + 1} {action.toolName}
                            </Typography.Text>
                            <Tag color={meta.color}>{meta.label}</Tag>
                          </Space>
                        }
                        extra={
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {dayjs(action.createdAt).format('HH:mm:ss')}
                          </Typography.Text>
                        }
                      >
                        {action.args != null && (
                          <div style={{ marginBottom: 8 }}>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              入参：
                            </Typography.Text>
                            <pre
                              style={{
                                margin: '4px 0 0',
                                padding: 8,
                                background: '#fafafa',
                                borderRadius: 4,
                                fontSize: 12,
                                maxHeight: 160,
                                overflow: 'auto',
                              }}
                            >
                              {JSON.stringify(action.args, null, 2)}
                            </pre>
                          </div>
                        )}
                        {action.result && (
                          <Typography.Paragraph
                            style={{ marginBottom: 4, fontSize: 13, whiteSpace: 'pre-wrap' }}
                          >
                            <Typography.Text type="secondary">执行结果：</Typography.Text>
                            {action.result}
                          </Typography.Paragraph>
                        )}
                        {action.error && (
                          <Typography.Paragraph type="danger" style={{ marginBottom: 4 }}>
                            错误：{action.error}
                          </Typography.Paragraph>
                        )}
                        {action.confirmedAt && (
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            员工确认于 {dayjs(action.confirmedAt).format('YYYY-MM-DD HH:mm:ss')}
                          </Typography.Text>
                        )}
                      </Card>
                    );
                  })}
                </Space>
              )}
            </Card>
          </Space>
        )}
      </Drawer>
    </Space>
  );
}
