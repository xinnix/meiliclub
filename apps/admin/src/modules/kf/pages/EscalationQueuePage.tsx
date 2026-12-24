import { useQuery } from '@tanstack/react-query';
import { List } from '@refinedev/antd';
import { Card, Table, Tag, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useIsEmbedded } from '../../../shared/components';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { KfServiceStateTag } from '../components/SessionStateTag';
import type { LooseValue } from '../../../types/api';

interface QueueRow {
  id: string;
  openKfId: string | null;
  kfServiceState: number | null;
  servicerUserId: string | null;
  sessionRound: number;
  lastActiveAt: string;
  contact?: { id: string; nickname?: string; openId: string } | null;
  escalationReason: string | null;
  waitingSince: string | null;
  waitingMinutes: number | null;
  dueForReclaim: boolean;
}

interface QueueData {
  items: QueueRow[];
  reclaimThresholdMinutes: number | null;
}

// 等待时长展示：不足 60 分钟按分钟计，超过折算小时
const formatWaiting = (minutes: number | null): string => {
  if (minutes === null) return '-';
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
};

/**
 * 待接入队列（只读实时视图）：kfServiceState 2(待接入池)/3(人工接待) 的会话，
 * 附升级原因、等待时长与「即将回收」标记（超过回收阈值，顾客下次发消息将自动回收给 AI 接管）。
 */
export const EscalationQueuePage = () => {
  const embedded = useIsEmbedded();
  const navigate = useNavigate();
  const trpc = getTrpcClient() as LooseValue;

  const query = useQuery({
    queryKey: ['kfEscalationQueue'],
    queryFn: () => trpc.wechatKf.session.escalationQueue.query({ limit: 200 }),
    refetchInterval: 30_000,
  });

  const data = query.data as QueueData | undefined;
  const threshold = data?.reclaimThresholdMinutes ?? null;

  const columns = [
    {
      title: '访客',
      width: 150,
      render: (_: LooseValue, record: QueueRow) =>
        record.contact?.nickname || record.contact?.openId?.slice(-8) || '-',
    },
    {
      title: '客服账号',
      dataIndex: 'openKfId',
      width: 140,
      render: (id: string | null) => id?.slice(-12) || '-',
    },
    {
      title: '接待状态',
      dataIndex: 'kfServiceState',
      width: 110,
      render: (state: number | null) => <KfServiceStateTag state={state} />,
    },
    {
      title: '升级原因',
      dataIndex: 'escalationReason',
      width: 200,
      render: (reason: string | null) => reason || '-',
    },
    {
      title: '当前接待人',
      dataIndex: 'servicerUserId',
      width: 120,
      render: (userid: string | null) => userid || '-',
    },
    {
      title: '轮次',
      dataIndex: 'sessionRound',
      width: 70,
      render: (round: number) => (round ? `第 ${round} 次` : '-'),
    },
    {
      title: '等待时长',
      dataIndex: 'waitingMinutes',
      width: 190,
      render: (minutes: number | null, record: QueueRow) => {
        if (record.waitingSince === null) return '-';
        return (
          <>
            <span>{formatWaiting(minutes)}</span>
            {record.dueForReclaim && (
              <Tag color="red" style={{ marginLeft: 8 }}>
                即将回收
              </Tag>
            )}
          </>
        );
      },
    },
    {
      title: '最后活跃',
      dataIndex: 'lastActiveAt',
      width: 170,
      render: (date: string) => (date ? new Date(date).toLocaleString('zh-CN') : '-'),
    },
    {
      title: '操作',
      width: 100,
      render: (_: LooseValue, record: QueueRow) => (
        <a onClick={() => navigate(`/kf/sessions/${record.id}`)}>进入会话</a>
      ),
    },
  ];

  return (
    <div style={{ padding: embedded ? 0 : 24 }}>
      <List>
        <Card bordered={!embedded} styles={embedded ? { body: { padding: 0 } } : undefined}>
          {!embedded && (
            <h1 style={{ margin: '0 0 16px 0', fontSize: 20, fontWeight: 600 }}>待接入队列</h1>
          )}
          <Typography.Text type="secondary">
            {threshold === null
              ? '回收已关闭（KF_HUMAN_IDLE_RECLAIM_MINUTES 未配置或 <=0），不会自动回收排队会话'
              : `空闲超过 ${threshold} 分钟无人工响应的会话，顾客下次发消息时将自动回收给 AI 接管；列表每 30 秒自动刷新。`}
          </Typography.Text>
          {/* 等待最久的排最前（后端已按 waitingMinutes 降序） */}
          <Table
            style={{ marginTop: 16 }}
            columns={columns}
            rowKey="id"
            dataSource={data?.items || []}
            loading={query.isLoading}
            pagination={false}
          />
        </Card>
      </List>
    </div>
  );
};
