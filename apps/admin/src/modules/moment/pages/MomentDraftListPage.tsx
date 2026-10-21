import { App as AntApp, Image, Popconfirm, Space, Tag, Tooltip, Typography } from 'antd';
import { SendOutlined, SyncOutlined, CopyOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate, useList } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { MomentDraftForm } from '../components/MomentDraftForm';

interface MomentDraftRecord {
  id: string;
  title: string;
  content: string;
  images: string[];
  receiverUserids: string[];
  status: 'DRAFT' | 'SUBMITTING' | 'SUBMITTED' | 'TASK_CREATED' | 'FAILED';
  momentId?: string | null;
  invalidSenders?: { user_list?: string[]; department_list?: number[] } | null;
  publishError?: string | null;
  taskCreatedAt?: string | null;
  publishStatus?: Array<{ userid: string; published: boolean }> | null;
  publishSyncedAt?: string | null;
  interactions?: {
    likeCount?: number;
    commentCount?: number;
    likeList?: Array<{ userid: string }>;
    commentList?: Array<{ userid: string }>;
  } | null;
  interactionsSyncedAt?: string | null;
  updatedAt: string;
  [key: string]: unknown;
}

const STATUS_META: Record<
  MomentDraftRecord['status'],
  { label: string; color: string; hint?: string }
> = {
  DRAFT: { label: '草稿', color: 'default' },
  SUBMITTING: { label: '提交中', color: 'processing', hint: '正在提交企微创建发表任务' },
  SUBMITTED: {
    label: '已受理',
    color: 'cyan',
    hint: '企微已受理，任务创建中（约 1-2 分钟），可点「刷新状态」',
  },
  TASK_CREATED: {
    label: '待成员发表',
    color: 'success',
    hint: '任务已分发到成员企微客户端，由成员确认后发表（系统不做自动发表）',
  },
  FAILED: { label: '失败', color: 'error', hint: '下发或查询失败，可查看原因后重新下发' },
};

export function MomentDraftListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();

  // wecomUserid → 姓名 映射（发表成员列展示用）
  const { result: employeeResult } = useList({
    resource: 'employee',
    pagination: { pageSize: 100 },
  });
  const memberName = new Map<string, string>(
    (employeeResult?.data ?? []).map((e: any) => [e.wecomUserid, e.name]),
  );

  function refresh() {
    invalidate({ resource: 'moment', invalidates: ['list'] });
  }

  async function handlePublish(record: MomentDraftRecord) {
    try {
      await getTrpcClient().moment.publish.mutate({ id: record.id });
      message.success('已提交企微创建发表任务，任务创建完成后推送给成员确认');
      refresh();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '下发失败');
    }
  }

  async function handleSync(record: MomentDraftRecord) {
    try {
      const updated = await getTrpcClient().moment.syncStatus.mutate({ id: record.id });
      message.info(
        updated?.status === 'TASK_CREATED'
          ? '任务已创建并推送给成员，待其在企微客户端确认发表'
          : '任务仍在创建中，稍后可再刷新',
      );
      refresh();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败');
    }
  }

  async function handleCopy(record: MomentDraftRecord) {
    try {
      await getTrpcClient().moment.create.mutate({
        data: {
          title: `${record.title}（副本）`.slice(0, 50),
          content: record.content ?? '',
          images: record.images ?? [],
          receiverUserids: record.receiverUserids ?? [],
        },
      });
      message.success('已复制为新草稿');
      refresh();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '复制失败');
    }
  }

  const columns: ColumnType<MomentDraftRecord>[] = [
    { title: '标题', dataIndex: 'title', key: 'title', width: 150, ellipsis: true },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 110,
      render: (s: MomentDraftRecord['status']) => {
        const meta = STATUS_META[s] ?? { label: s, color: 'default' };
        return (
          <Tooltip title={meta.hint}>
            <Tag color={meta.color}>{meta.label}</Tag>
          </Tooltip>
        );
      },
    },
    {
      title: '文案',
      dataIndex: 'content',
      key: 'content',
      ellipsis: true,
      render: (v: string) => (
        <Typography.Text type="secondary">{v?.slice(0, 60) || '-'}</Typography.Text>
      ),
    },
    {
      title: '配图',
      dataIndex: 'images',
      key: 'images',
      width: 120,
      render: (imgs: string[]) =>
        (imgs ?? []).length > 0 ? (
          <Image.PreviewGroup>
            <Space size={4}>
              {imgs.slice(0, 3).map((u, i) => (
                <Image key={i} width={32} height={32} src={u} style={{ objectFit: 'cover' }} />
              ))}
              {imgs.length > 3 && <span>+{imgs.length - 3}</span>}
            </Space>
          </Image.PreviewGroup>
        ) : (
          '-'
        ),
    },
    {
      title: '发表成员',
      dataIndex: 'receiverUserids',
      key: 'receiverUserids',
      width: 150,
      ellipsis: true,
      render: (ids: string[]) =>
        (ids ?? []).length > 0
          ? (ids ?? []).map((id) => memberName.get(id) ?? id).join('、')
          : '可见范围全员',
    },
    {
      title: '失败原因',
      dataIndex: 'publishError',
      key: 'publishError',
      width: 180,
      ellipsis: true,
      render: (v: string | null | undefined) =>
        v ? (
          <Tooltip title={v}>
            <Typography.Text type="danger">{v}</Typography.Text>
          </Tooltip>
        ) : (
          '-'
        ),
    },
    {
      title: '无效成员',
      dataIndex: 'invalidSenders',
      key: 'invalidSenders',
      width: 120,
      ellipsis: true,
      render: (v: MomentDraftRecord['invalidSenders']) => {
        const users = v?.user_list ?? [];
        return users.length > 0 ? (
          <Tooltip title={`不在应用可见范围或朋友圈使用范围：${users.join('、')}`}>
            <Tag color="warning">{users.length} 人不可发</Tag>
          </Tooltip>
        ) : (
          '-'
        );
      },
    },
    {
      title: '发表回执',
      dataIndex: 'publishStatus',
      key: 'publishStatus',
      width: 110,
      render: (_: unknown, record: MomentDraftRecord) => {
        const receipt = record.publishStatus ?? [];
        if (receipt.length === 0) return '-';
        const done = receipt.filter((r) => r.published);
        const pending = receipt.filter((r) => !r.published);
        const tip = [
          done.length > 0
            ? `已发表：${done.map((r) => memberName.get(r.userid) ?? r.userid).join('、')}`
            : '',
          pending.length > 0
            ? `待发表：${pending.map((r) => memberName.get(r.userid) ?? r.userid).join('、')}`
            : '',
          record.publishSyncedAt
            ? `同步于 ${new Date(record.publishSyncedAt).toLocaleString('zh-CN')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n');
        return (
          <Tooltip title={<span style={{ whiteSpace: 'pre-wrap' }}>{tip}</span>}>
            <span>
              {done.length === receipt.length ? (
                <Tag color="success">
                  {done.length}/{receipt.length} 已发表
                </Tag>
              ) : (
                <Tag color="processing">
                  {done.length}/{receipt.length} 已发表
                </Tag>
              )}
            </span>
          </Tooltip>
        );
      },
    },
    {
      title: '互动',
      dataIndex: 'interactions',
      key: 'interactions',
      width: 110,
      render: (_: unknown, record: MomentDraftRecord) => {
        const it = record.interactions;
        if (!it) return '-';
        const likeUsers = (it.likeList ?? []).map((l) => memberName.get(l.userid) ?? l.userid);
        const tip = [
          likeUsers.length > 0
            ? `点赞客户：${likeUsers.slice(0, 10).join('、')}${likeUsers.length > 10 ? ' 等' : ''}`
            : '',
          (it.commentList ?? []).length > 0
            ? `评论客户：${(it.commentList ?? [])
                .slice(0, 10)
                .map((c) => memberName.get(c.userid) ?? c.userid)
                .join('、')}`
            : '',
          record.interactionsSyncedAt
            ? `同步于 ${new Date(record.interactionsSyncedAt).toLocaleString('zh-CN')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n');
        const content = (
          <span>
            👍 {it.likeCount ?? 0} · 💬 {it.commentCount ?? 0}
          </span>
        );
        return tip ? (
          <Tooltip title={<span style={{ whiteSpace: 'pre-wrap' }}>{tip}</span>}>{content}</Tooltip>
        ) : (
          content
        );
      },
    },
    {
      title: '任务时间',
      dataIndex: 'taskCreatedAt',
      key: 'taskCreatedAt',
      width: 150,
      render: (v: string | null | undefined) => (v ? new Date(v).toLocaleString('zh-CN') : '-'),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <StandardListPage<MomentDraftRecord>
      resource="moment"
      title="朋友圈内容"
      columns={columns}
      formComponent={MomentDraftForm}
      formWidth={720}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索标题' }]}
      permissions={{
        create: 'moment:create',
        update: 'moment:update',
        delete: 'moment:delete',
      }}
      renderRowActions={(record) => {
        const canPublish = record.status === 'DRAFT' || record.status === 'FAILED';
        const canSync = record.status === 'SUBMITTING' || record.status === 'SUBMITTED';
        return (
          <Space size={8}>
            {canPublish && (
              <Popconfirm
                title="将创建企微发表任务并推送给所选成员，由成员在企微客户端确认后发表。确定下发？"
                onConfirm={() => handlePublish(record)}
              >
                <a>
                  <SendOutlined /> 下发
                </a>
              </Popconfirm>
            )}
            {canSync && (
              <a onClick={() => handleSync(record)}>
                <SyncOutlined /> 刷新状态
              </a>
            )}
            {(record.status === 'TASK_CREATED' || canPublish) && (
              <a onClick={() => handleCopy(record)}>
                <CopyOutlined /> 复制
              </a>
            )}
          </Space>
        );
      }}
    />
  );
}
