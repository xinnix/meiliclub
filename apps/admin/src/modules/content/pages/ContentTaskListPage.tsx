import { useState } from 'react';
import { usePhaseHint } from '../../../shared/hooks/usePhaseHint';

/** AI 选题等待的拟人化阶段提示（单请求无阶段信号，前端轮换） */
const TOPIC_PHASES = ['正在翻阅客户记忆…', '正在寻找值得写的话题…', '正在斟酌切入角度…'];
import {
  App as AntApp,
  Button,
  Card,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  BulbOutlined,
  CaretRightOutlined,
  FileTextOutlined,
  PictureOutlined,
  RobotOutlined,
} from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate, useList } from '@refinedev/core';
import {
  CONTENT_TASK_CHANNELS,
  CONTENT_TASK_CONTENT_TYPES,
  CONTENT_TASK_STATUSES,
} from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { ContentTaskForm } from '../components/ContentTaskForm';
import { ContentTaskOutputDrawer } from '../components/ContentTaskOutputDrawer';
import type { ContentTaskRecord } from '../components/ContentTaskOutputDrawer';
import { XhsCardsPreviewModal } from '../components/XhsCardsPreviewModal';
import type { LooseValue } from '../../../types/api';

const STATUS_META: Record<string, { color: string; hint?: string }> = {
  DRAFT: { color: 'default', hint: '待生成文案' },
  GENERATING: { color: 'processing', hint: 'AI 正在撰写（约 10-30 秒），完成后刷新' },
  READY: { color: 'success', hint: '产物就绪并已过合规校验，可转朋友圈草稿' },
  DISTRIBUTING: {
    color: 'cyan',
    hint: '已创建朋友圈草稿，待在本页「朋友圈草稿」Tab 下发企微任务',
  },
  DISTRIBUTED: { color: 'green', hint: '朋友圈发表任务已完成（成员已确认）' },
  EXPORTED: { color: 'purple', hint: '物料包已导出（P3）' },
  FAILED: { color: 'error', hint: '生成失败或合规拦截，可重新生成' },
};

const CHANNEL_COLORS: Record<string, string> = {
  WECOM_MOMENT: 'green',
  XIAOHONGSHU: 'red',
  DOUYIN: 'black',
  GENERIC: 'default',
};

interface TopicSuggestion {
  topic: string;
  angle: string;
  evidence: string[];
}

export function ContentTaskListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [drawerTask, setDrawerTask] = useState<ContentTaskRecord | null>(null);
  const [previewTask, setPreviewTask] = useState<ContentTaskRecord | null>(null);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [topicsOpen, setTopicsOpen] = useState(false);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const topicPhase = usePhaseHint(topicsLoading, TOPIC_PHASES);
  const [topics, setTopics] = useState<TopicSuggestion[]>([]);
  const [creatingTopicIndex, setCreatingTopicIndex] = useState<number | null>(null);
  const [createdTopicIdxs, setCreatedTopicIdxs] = useState<Set<number>>(new Set());

  // 负责成员 id → 姓名（列展示用）
  const { result: employeeResult } = useList({
    resource: 'employee',
    pagination: { pageSize: 100 },
  });
  const employeeNameById = new Map<string, string>(
    (employeeResult?.data ?? []).map((e: LooseValue) => [e.id, e.name]),
  );

  function refresh() {
    invalidate({ resource: 'contentTask', invalidates: ['list'] });
  }

  async function handleGenerate(record: ContentTaskRecord) {
    setGeneratingId(record.id);
    const isCarousel = record.contentType === 'CAROUSEL';
    try {
      if (isCarousel) {
        await (getTrpcClient() as LooseValue).contentTask.generateCarousel.mutate({
          id: record.id,
        });
        message.success('卡片组已生成并通过合规校验，可在「预览卡片」查看与合成图片');
      } else {
        await (getTrpcClient() as LooseValue).contentTask.generateCopy.mutate({ id: record.id });
        message.success('文案已生成并通过合规校验，可「产物与分发」转朋友圈草稿');
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '生成失败');
    } finally {
      setGeneratingId(null);
      refresh(); // 成功/失败都落库了状态（FAILED + failReason），统一刷新
    }
  }

  async function handleOpenTopics() {
    setTopicsOpen(true);
    setTopicsLoading(true);
    setTopics([]);
    try {
      const result: TopicSuggestion[] = await (
        getTrpcClient() as LooseValue
      ).contentTask.generateTopics.mutate({ data: { channel: 'WECOM_MOMENT' } });
      setTopics(result);
      if (result.length === 0) {
        message.info('暂无客户记忆可用：先让客户画像跑起来（接待/订单会自动累积记忆）');
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '选题生成失败');
    } finally {
      setTopicsLoading(false);
    }
  }

  /** 点选选题卡片直接创建草稿任务（title=选题截断，brief=切入角度；后续生成→转草稿→下发仍全人工） */
  async function handleCreateFromTopic(t: TopicSuggestion, index: number) {
    setCreatingTopicIndex(index);
    try {
      await (getTrpcClient() as LooseValue).contentTask.create.mutate({
        data: {
          title: t.topic.slice(0, 100),
          channel: 'WECOM_MOMENT',
          brief: t.angle || t.topic,
        },
      });
      message.success('已从选题创建草稿任务，可在列表行「生成文案」继续');
      setCreatedTopicIdxs((prev) => new Set(prev).add(index));
      refresh();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建任务失败');
    } finally {
      setCreatingTopicIndex(null);
    }
  }

  const columns: ColumnType<ContentTaskRecord>[] = [
    { title: '标题', dataIndex: 'title', key: 'title', width: 160, ellipsis: true },
    {
      title: '通道',
      dataIndex: 'channel',
      key: 'channel',
      width: 110,
      render: (v: string) => (
        <Tag color={CHANNEL_COLORS[v] ?? 'default'}>
          {CONTENT_TASK_CHANNELS[v as keyof typeof CONTENT_TASK_CHANNELS]?.label ?? v}
        </Tag>
      ),
    },
    {
      title: '类型',
      dataIndex: 'contentType',
      key: 'contentType',
      width: 80,
      render: (v: string) =>
        CONTENT_TASK_CONTENT_TYPES[v as keyof typeof CONTENT_TASK_CONTENT_TYPES] ?? v,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (v: string, record) => {
        const meta = STATUS_META[v] ?? { color: 'default' };
        return (
          <Tooltip title={meta.hint ?? record.failReason}>
            <Tag color={meta.color}>
              {CONTENT_TASK_STATUSES[v as keyof typeof CONTENT_TASK_STATUSES] ?? v}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: '产物预览',
      key: 'output',
      ellipsis: true,
      render: (_, record) => {
        const first = record.output?.variants?.[0];
        const mainTitle = (record.output as LooseValue)?.titleOptions?.[0];
        const text = first ?? mainTitle;
        if (text) {
          return <Typography.Text type="secondary">{text.slice(0, 60)}</Typography.Text>;
        }
        if (record.failReason) {
          return (
            <Tooltip title={record.failReason}>
              <Typography.Text type="danger">{record.failReason.slice(0, 40)}</Typography.Text>
            </Tooltip>
          );
        }
        return '-';
      },
    },
    {
      title: '合规',
      dataIndex: 'compliance',
      key: 'compliance',
      width: 80,
      render: (v: ContentTaskRecord['compliance']) =>
        v === undefined || v === null ? (
          '-'
        ) : v.ok ? (
          <Tag color="success">通过</Tag>
        ) : (
          <Tooltip title={`命中：${(v.words ?? []).join('、')}`}>
            <Tag color="error">拦截</Tag>
          </Tooltip>
        ),
    },
    {
      title: '负责成员',
      dataIndex: 'assigneeId',
      key: 'assigneeId',
      width: 100,
      render: (id: string | null) => (id ? (employeeNameById.get(id) ?? id) : '-'),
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
    <>
      <StandardListPage<ContentTaskRecord>
        resource="contentTask"
        title="内容任务"
        columns={columns}
        formComponent={ContentTaskForm}
        formWidth={680}
        showDefaultRowActions
        searchFields={[{ field: 'search', placeholder: '搜索标题' }]}
        filterFields={[
          {
            field: 'channel',
            type: 'select',
            placeholder: '通道',
            options: Object.entries(CONTENT_TASK_CHANNELS).map(([value, meta]) => ({
              value,
              label: meta.label,
            })),
          },
          {
            field: 'status',
            type: 'select',
            placeholder: '状态',
            options: Object.entries(CONTENT_TASK_STATUSES).map(([value, label]) => ({
              value,
              label,
            })),
          },
        ]}
        permissions={{
          create: 'content:create',
          update: 'content:update',
          delete: 'content:delete',
        }}
        specialActions={
          <Popconfirm
            title="将聚合客户记忆（仅私域，群体级脱敏）生成内容选题，由 AI 产生一次调用。继续？"
            onConfirm={handleOpenTopics}
          >
            <Button icon={<BulbOutlined />}>AI 选题</Button>
          </Popconfirm>
        }
        renderRowActions={(record) => {
          const canGenerate = ['DRAFT', 'READY', 'FAILED'].includes(record.status);
          const isCarousel = record.contentType === 'CAROUSEL';
          const canPreview =
            isCarousel &&
            record.status === 'READY' &&
            Array.isArray((record.output as LooseValue)?.pages) &&
            ((record.output as LooseValue)?.pages?.length ?? 0) > 0;
          const canView =
            !isCarousel &&
            ((record.output?.variants?.length ?? 0) > 0 || record.status !== 'DRAFT');
          return (
            <Space size={8}>
              {canGenerate && (
                <Popconfirm
                  title={
                    record.status === 'READY'
                      ? '将重新生成并覆盖当前产物，确定？'
                      : record.status === 'FAILED'
                        ? '将重新生成（上次失败原因见列表），确定？'
                        : isCarousel
                          ? '生成 4-7 页小红书卡片组文案（含标题/正文/标签），生成后需过合规校验。继续？'
                          : '生成 3 版文案（含话题标签），生成后需过合规校验。继续？'
                  }
                  onConfirm={() => handleGenerate(record)}
                >
                  <a>
                    {generatingId === record.id ? (
                      <Spin size="small" style={{ marginRight: 4 }} />
                    ) : (
                      <RobotOutlined />
                    )}
                    {record.status === 'DRAFT'
                      ? isCarousel
                        ? '生成卡片组'
                        : '生成文案'
                      : '重新生成'}
                  </a>
                </Popconfirm>
              )}
              {canPreview && (
                <a onClick={() => setPreviewTask(record)}>
                  <PictureOutlined /> 预览卡片
                </a>
              )}
              {canView && (
                <a onClick={() => setDrawerTask(record)}>
                  <CaretRightOutlined /> 产物与分发
                </a>
              )}
            </Space>
          );
        }}
      />
      <ContentTaskOutputDrawer
        task={drawerTask}
        open={!!drawerTask}
        onClose={() => setDrawerTask(null)}
      />
      <XhsCardsPreviewModal
        task={previewTask}
        open={!!previewTask}
        onClose={() => setPreviewTask(null)}
        onChanged={refresh}
      />
      <Modal
        title={
          <Space>
            <BulbOutlined />
            记忆驱动选题（企微朋友圈）
          </Space>
        }
        open={topicsOpen}
        onCancel={() => setTopicsOpen(false)}
        footer={
          <Button icon={<FileTextOutlined />} onClick={handleOpenTopics} loading={topicsLoading}>
            重新生成
          </Button>
        }
        width={560}
      >
        {topicsLoading ? (
          <div style={{ textAlign: 'center', padding: 32 }}>
            <Spin tip={topicPhase || '正在聚合客户记忆生成选题…'} />
          </div>
        ) : (
          <Space direction="vertical" style={{ width: '100%' }} size={8}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              点击选题卡片直接创建「企微朋友圈」草稿任务（切入角度作为任务主题），可连续创建多条
            </Typography.Text>
            {topics.map((t, i) => {
              const created = createdTopicIdxs.has(i);
              return (
                <Card
                  key={i}
                  size="small"
                  title={t.topic}
                  hoverable={!created}
                  onClick={created ? undefined : () => handleCreateFromTopic(t, i)}
                  style={{ cursor: created ? 'default' : 'pointer' }}
                  extra={
                    created ? (
                      <Tag color="success">已创建</Tag>
                    ) : creatingTopicIndex === i ? (
                      <Spin size="small" />
                    ) : (
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        点击创建任务
                      </Typography.Text>
                    )
                  }
                >
                  <Typography.Paragraph style={{ marginBottom: 4 }}>{t.angle}</Typography.Paragraph>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    证据：{(t.evidence ?? []).join('、') || '-'}
                  </Typography.Text>
                </Card>
              );
            })}
            {!topicsLoading && topics.length === 0 && (
              <Typography.Text type="secondary">
                暂无可用选题。客户记忆（偏好/禁忌/周期/场景）会随接待与订单自动累积，积累后在此生成选题，
                把选题填入新建任务的「主题/目的」即可生成物料。
              </Typography.Text>
            )}
          </Space>
        )}
      </Modal>
    </>
  );
}
