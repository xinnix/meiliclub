import { useCallback, useEffect, useState } from 'react';
import { Button, Drawer, Popconfirm, Space, Table, Tag, Tooltip, App as AntApp } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

/**
 * 顾问分配记录抽屉（advisor-assignment-plan Phase A admin 侧）
 *
 * 展示某员工名下的「专属顾问分配单」：在跟客户（尚未加好友的也算，分配即承接责任）、
 * 已换下的历史记录；支持强制改派与收回（收回后客户回到无主态，下次访问重新分配）。
 * 可解释性：reason + scoreSnapshot 记录「为什么是他」（负载/好友数快照）。
 */

interface AssignmentRecord {
  id: string;
  subjectType: 'USER' | 'ANON';
  subjectId: string;
  employeeId: string;
  status: 'ACTIVE' | 'REPLACED' | 'REVOKED';
  source: string;
  reason?: string | null;
  scoreSnapshot?: { score?: number; activeAssignments?: number; newFriends30d?: number } | null;
  assignedAt: string;
  endedAt?: string | null;
  endedReason?: string | null;
}

const STATUS_TAG: Record<string, { color: string; label: string }> = {
  ACTIVE: { color: 'success', label: '在跟' },
  REPLACED: { color: 'warning', label: '已换下' },
  REVOKED: { color: 'default', label: '已收回' },
};

const SOURCE_LABEL: Record<string, string> = {
  STAFF_PAGE: '顾问页',
  REDEEM: '核销页',
  MALL: '商城',
  KF_UPGRADE: '客服升级',
  USER_ROTATE: '客户换人',
  ADMIN: '管理端改派',
};

const ENDED_REASON_LABEL: Record<string, string> = {
  USER_ROTATE: '客户换人',
  ADVISOR_INACTIVE: '顾问停用',
  ADMIN: '管理端收回',
  ANON_MERGED: '匿名归并',
};

export interface AssignmentDrawerProps {
  open: boolean;
  employeeId: string | null;
  employeeName?: string;
  onClose: () => void;
}

export function AssignmentDrawer({
  open,
  employeeId,
  employeeName,
  onClose,
}: AssignmentDrawerProps) {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<AssignmentRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!employeeId) return;
    setLoading(true);
    try {
      const trpcClient = await getTrpcClient();
      const res = await trpcClient.employee.listAssignments.query({
        employeeId,
        page: 1,
        pageSize: 50,
      });
      setRows(res.items as AssignmentRecord[]);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载分配记录失败');
    } finally {
      setLoading(false);
    }
  }, [employeeId, message]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  async function handleRevoke(record: AssignmentRecord) {
    try {
      const trpcClient = await getTrpcClient();
      await trpcClient.employee.revokeAssignment.mutate({ assignmentId: record.id });
      message.success('已收回该客户的顾问分配，下次访问会重新分配');
      void load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '收回失败');
    }
  }

  const columns: ColumnType<AssignmentRecord>[] = [
    {
      title: '客户主体',
      dataIndex: 'subjectId',
      key: 'subjectId',
      width: 220,
      render: (val: string, record) => (
        <Space direction="vertical" size={0}>
          <code style={{ fontSize: 12 }}>{val}</code>
          <Tag color={record.subjectType === 'USER' ? 'blue' : 'default'}>
            {record.subjectType === 'USER' ? '登录用户' : '匿名'}
          </Tag>
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (val: string) => {
        const tag = STATUS_TAG[val] ?? { color: 'default', label: val };
        return <Tag color={tag.color}>{tag.label}</Tag>;
      },
    },
    {
      title: '来源',
      dataIndex: 'source',
      key: 'source',
      width: 100,
      render: (val: string) => SOURCE_LABEL[val] ?? val,
    },
    {
      title: '分配依据',
      key: 'reason',
      width: 190,
      render: (_, record) => {
        const snap = record.scoreSnapshot;
        if (!snap?.score && snap?.score !== 0) return <Tag>{record.reason ?? '-'}</Tag>;
        return (
          <Tooltip
            title={`评分 = 在跟 ${snap.activeAssignments ?? 0} × W1 + 近30天好友 ${snap.newFriends30d ?? 0} × W2`}
          >
            <Space size={4} wrap>
              <Tag color="purple">分 {snap.score}</Tag>
              <Tag>{snap.activeAssignments ?? 0} 在跟</Tag>
              <Tag>{snap.newFriends30d ?? 0} 新好友</Tag>
            </Space>
          </Tooltip>
        );
      },
    },
    {
      title: '分配时间',
      dataIndex: 'assignedAt',
      key: 'assignedAt',
      width: 160,
      render: (val: string) => new Date(val).toLocaleString('zh-CN', { hour12: false }),
    },
    {
      title: '结束',
      key: 'ended',
      width: 150,
      render: (_, record) =>
        record.endedAt ? (
          <Space direction="vertical" size={0}>
            <span style={{ fontSize: 12 }}>
              {new Date(record.endedAt).toLocaleString('zh-CN', { hour12: false })}
            </span>
            <Tag>{ENDED_REASON_LABEL[record.endedReason ?? ''] ?? record.endedReason ?? '-'}</Tag>
          </Space>
        ) : (
          <Tag color="processing">进行中</Tag>
        ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 90,
      render: (_, record) =>
        record.status === 'ACTIVE' ? (
          <Popconfirm
            title="确认收回该分配？"
            description="收回后客户下次访问会重新分配顾问"
            onConfirm={() => handleRevoke(record)}
          >
            <Button type="link" size="small" danger>
              收回
            </Button>
          </Popconfirm>
        ) : null,
    },
  ];

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={900}
      title={`分配记录${employeeName ? ` — ${employeeName}` : ''}`}
      extra={
        <Button size="small" onClick={() => void load()}>
          刷新
        </Button>
      }
    >
      <Table<AssignmentRecord>
        rowKey="id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={rows}
        pagination={false}
        scroll={{ x: 980 }}
      />
    </Drawer>
  );
}
