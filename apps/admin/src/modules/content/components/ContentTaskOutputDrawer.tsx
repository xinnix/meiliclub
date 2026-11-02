import { useEffect, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Drawer,
  Form,
  Radio,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import { RobotOutlined, SendOutlined, SyncOutlined } from '@ant-design/icons';
import { useInvalidate, useList } from '@refinedev/core';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';

/**
 * 内容任务产物查看 + 转朋友圈草稿面板。
 * 红线：此处只创建 MomentDraft 草稿（不发企微）；下发与成员确认在「朋友圈内容」页完成。
 */
export interface ContentTaskRecord {
  id: string;
  title: string;
  channel: string;
  contentType: string;
  status: string;
  brief?: string | null;
  output?: {
    variants?: string[];
    hashtags?: string[];
    imageHint?: string;
    aiGenerated?: boolean;
    disclaimer?: string;
  } | null;
  compliance?: { ok?: boolean; words?: string[] } | null;
  assetIds?: string[];
  publishRef?: { momentDraftId?: string; momentId?: string } | null;
  failReason?: string | null;
  updatedAt?: string;
  [key: string]: unknown;
}

export function ContentTaskOutputDrawer({
  task,
  open,
  onClose,
}: {
  task: ContentTaskRecord | null;
  open: boolean;
  onClose: () => void;
}) {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [variantIndex, setVariantIndex] = useState(0);
  const [imageIds, setImageIds] = useState<string[]>([]);
  const [receivers, setReceivers] = useState<string[] | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [distribution, setDistribution] = useState<DistributionReceipt | null>(null);
  const [receiptLoading, setReceiptLoading] = useState(false);

  const imageOptions = useImageAssetOptions(open);

  useEffect(() => {
    if (open && task) {
      setVariantIndex(0);
      setImageIds(task.assetIds ?? []);
      setReceivers(undefined);
      setDistribution(null);
    }
  }, [open, task]);

  /** 分发回执（P2.5）：DISTRIBUTING/DISTRIBUTED 时拉取成员发表回执与互动计数 */
  useEffect(() => {
    if (open && task && (task.status === 'DISTRIBUTING' || task.status === 'DISTRIBUTED')) {
      fetchDistribution();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id, task?.status]);

  async function fetchDistribution() {
    if (!task) return;
    try {
      const resp = await (getTrpcClient() as LooseValue).contentTask.distribution.query({
        id: task.id,
      });
      setDistribution(resp ?? null);
    } catch {
      /* 回执拉取失败不打断抽屉，同步时间显示为 - */
    }
  }

  /** 强制拉取：调 moment.syncStatus（绕过 cron 节流）后重读回执 */
  async function handleRefreshReceipt() {
    const draftId = distribution?.draft?.id;
    if (!draftId) return;
    setReceiptLoading(true);
    try {
      await (getTrpcClient() as LooseValue).moment.syncStatus.mutate({ id: draftId });
      await fetchDistribution();
      message.success('已从企微拉取最新发表回执与互动数据');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '回执刷新失败');
    } finally {
      setReceiptLoading(false);
    }
  }

  if (!task) return null;

  const variants = task.output?.variants ?? [];
  const canDistribute = task.channel === 'WECOM_MOMENT' && task.status === 'READY';

  async function handleSend() {
    setSending(true);
    try {
      await (getTrpcClient() as LooseValue).contentTask.sendToMoment.mutate({
        id: task!.id,
        data: {
          variantIndex,
          imageIds: imageIds.length ? imageIds : undefined,
          receiverUserids: receivers,
        },
      });
      message.success(
        '已创建朋友圈草稿：请到「内容与获客 → 朋友圈内容」手动下发，成员在企微客户端确认发表',
      );
      invalidate({ resource: 'contentTask', invalidates: ['list'] });
      onClose();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '转草稿失败');
    } finally {
      setSending(false);
    }
  }

  async function handleSync() {
    setSyncing(true);
    try {
      const updated: LooseValue = await (
        getTrpcClient() as LooseValue
      ).contentTask.syncDistribution.mutate({
        id: task!.id,
      });
      message.info(
        updated?.status === 'DISTRIBUTED'
          ? '朋友圈任务已创建，待成员在企微客户端确认发表'
          : updated?.status === 'READY'
            ? '关联草稿已被删除，任务已回到「待分发」，可重新转草稿'
            : '关联草稿尚未完成（未下发/创建中），稍后可再刷新',
      );
      invalidate({ resource: 'contentTask', invalidates: ['list'] });
      if (updated?.status !== 'DISTRIBUTING') onClose();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Drawer
      title={`产物与分发｜${task.title}`}
      width={560}
      open={open}
      onClose={onClose}
      destroyOnHidden
    >
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        {/* AI 生成标识（合规口径沿用 mall 助手 F9：交付运营处即显著标识） */}
        {task.output?.aiGenerated && (
          <Alert
            type="warning"
            showIcon
            icon={<RobotOutlined />}
            message="本产物由 AI 生成"
            description={task.output?.disclaimer}
          />
        )}

        {task.status === 'FAILED' && (
          <Alert type="error" showIcon message="生成失败" description={task.failReason} />
        )}
        {task.compliance && task.compliance.ok === false && (
          <Alert
            type="error"
            showIcon
            message="合规拦截"
            description={`命中禁用词：${(task.compliance.words ?? []).join('、')}（词表在平台参数维护）`}
          />
        )}

        <Card size="small" title="文案版本">
          {variants.length === 0 ? (
            <Typography.Text type="secondary">尚未生成产物</Typography.Text>
          ) : (
            <Radio.Group
              value={Math.min(variantIndex, variants.length - 1)}
              onChange={(e) => setVariantIndex(e.target.value)}
              disabled={!canDistribute}
              style={{ width: '100%' }}
            >
              <Space direction="vertical" style={{ width: '100%' }} size={8}>
                {variants.map((text: string, i: number) => (
                  <Card
                    key={i}
                    size="small"
                    style={
                      i === variantIndex && canDistribute
                        ? { borderColor: '#1677ff', borderWidth: 1 }
                        : undefined
                    }
                  >
                    <Space size={8}>
                      <Radio value={i} disabled={!canDistribute}>
                        <Space size={6}>
                          <Typography.Text strong>版本 {i + 1}</Typography.Text>
                          {i === variantIndex && canDistribute && (
                            <Tag color="processing">将分发</Tag>
                          )}
                        </Space>
                      </Radio>
                    </Space>
                    <Typography.Paragraph
                      style={{ whiteSpace: 'pre-wrap', marginBottom: 0, marginTop: 8 }}
                    >
                      {text}
                    </Typography.Paragraph>
                  </Card>
                ))}
              </Space>
            </Radio.Group>
          )}
        </Card>

        {(task.output?.hashtags ?? []).length > 0 && (
          <Card size="small" title="话题标签">
            <Space size={6} wrap>
              {task.output!.hashtags!.map((t: string) => (
                <Tag key={t} color="geekblue">
                  #{t}
                </Tag>
              ))}
            </Space>
          </Card>
        )}

        {task.output?.imageHint && (
          <Card size="small" title="配图建议">
            <Typography.Text type="secondary">{task.output.imageHint}</Typography.Text>
          </Card>
        )}

        {canDistribute && (
          <Card size="small" title="转朋友圈草稿">
            <Form layout="vertical">
              <Form.Item label="配图（≤9 张，来自选用素材）">
                <Checkbox.Group
                  value={imageIds}
                  onChange={(v) => {
                    const next = v as string[];
                    if (next.length > 9) {
                      message.warning('企微朋友圈配图最多 9 张，已保留前 9 张');
                      setImageIds(next.slice(0, 9));
                    } else {
                      setImageIds(next);
                    }
                  }}
                  options={imageOptions}
                  style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
                />
              </Form.Item>
              <Form.Item
                label="发表成员"
                tooltip="不选 = 任务负责成员（若有），再不选 = 应用可见范围全员；成员在企微客户端确认后发表"
              >
                <ReceiverSelect value={receivers} onChange={setReceivers} />
              </Form.Item>
              <Button type="primary" icon={<SendOutlined />} loading={sending} onClick={handleSend}>
                创建朋友圈草稿
              </Button>
              <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
                仅创建草稿，不会直接发布：后续在「朋友圈内容」页下发企微任务，由成员手动确认发表。
              </Typography.Paragraph>
            </Form>
          </Card>
        )}

        {task.status === 'DISTRIBUTING' && (
          <Card size="small" title="分发状态">
            <Space direction="vertical" style={{ width: '100%' }}>
              <Typography.Text type="secondary">
                已创建朋友圈草稿
                {task.publishRef?.momentDraftId ? `（${task.publishRef.momentDraftId}）` : ''}
                ，待「朋友圈内容」页下发企微任务并经成员确认。
              </Typography.Text>
              <Button icon={<SyncOutlined />} loading={syncing} onClick={handleSync}>
                刷新分发状态
              </Button>
            </Space>
          </Card>
        )}

        {distribution?.draft && (
          <PublishReceiptCard
            distribution={distribution}
            loading={receiptLoading}
            onRefresh={handleRefreshReceipt}
          />
        )}

        {task.status === 'DISTRIBUTED' && !distribution?.draft && (
          <Alert
            type="success"
            showIcon
            message="已分发"
            description={
              task.publishRef?.momentId
                ? `企微朋友圈任务已完成（momentId: ${task.publishRef.momentId}）`
                : '朋友圈发表任务已创建'
            }
          />
        )}

        <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
          主题/目的：{task.brief || '-'}
        </Typography.Paragraph>
      </Space>
    </Drawer>
  );
}

/** 分发回执（P2.5）：contentTask.distribution 返回结构 */
interface DistributionReceipt {
  taskStatus: string;
  draft: {
    id: string;
    status: string;
    momentId: string | null;
    publishTotal: number;
    publishDone: number;
    publishSyncedAt: string | null;
    interactions: { likeCount?: number; commentCount?: number } | null;
    interactionsSyncedAt: string | null;
  } | null;
}

/** 发表回执卡片：成员采纳进度 + 互动计数（红线10：仅运营观察，不进考核） */
function PublishReceiptCard({
  distribution,
  loading,
  onRefresh,
}: {
  distribution: DistributionReceipt;
  loading: boolean;
  onRefresh: () => void;
}) {
  const d = distribution.draft!;
  const pct = d.publishTotal > 0 ? Math.round((d.publishDone / d.publishTotal) * 100) : 0;
  const allPublished = d.publishTotal > 0 && d.publishDone === d.publishTotal;
  return (
    <Card
      size="small"
      title="发表回执与互动"
      extra={
        <Button size="small" icon={<SyncOutlined />} loading={loading} onClick={onRefresh}>
          立即拉取
        </Button>
      }
    >
      <Space direction="vertical" style={{ width: '100%' }} size={4}>
        <Space wrap size={16}>
          <span>
            成员采纳{' '}
            <Typography.Text strong>
              {d.publishDone}/{d.publishTotal}
            </Typography.Text>{' '}
            {d.publishTotal > 0 && (
              <Tag color={allPublished ? 'success' : 'processing'}>{pct}%</Tag>
            )}
          </span>
          {d.interactions && (
            <span>
              👍 <Typography.Text strong>{d.interactions.likeCount ?? 0}</Typography.Text> · 💬{' '}
              <Typography.Text strong>{d.interactions.commentCount ?? 0}</Typography.Text>
            </span>
          )}
        </Space>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          回执每 10 分钟自动同步，互动数据每 6 小时同步；
          {d.publishSyncedAt
            ? `回执 ${new Date(d.publishSyncedAt).toLocaleString('zh-CN')}`
            : '回执未同步'}
          {' · '}
          {d.interactionsSyncedAt
            ? `互动 ${new Date(d.interactionsSyncedAt).toLocaleString('zh-CN')}`
            : '互动未同步'}
        </Typography.Text>
      </Space>
    </Card>
  );
}

/** 发表成员选择（employee 数据源，value = wecomUserid，对齐 MomentDraftForm） */
function ReceiverSelect({
  value,
  onChange,
}: {
  value?: string[];
  onChange?: (v: string[] | undefined) => void;
}) {
  const { result } = useList({ resource: 'employee', pagination: { pageSize: 100 } });
  const options = (result?.data ?? []).map((e) => ({ label: e.name, value: e.wecomUserid }));
  return (
    <Select
      mode="multiple"
      options={options}
      value={value}
      onChange={(v) => onChange(v.length ? v : undefined)}
      placeholder="不选 = 负责成员或可见范围全员"
      allowClear
      showSearch
      optionFilterProp="label"
      style={{ width: '100%' }}
    />
  );
}

/** 图片素材选项（转草稿配图，数据源 contentAsset.options 仅 IMAGE） */
function useImageAssetOptions(enabled: boolean) {
  const [options, setOptions] = useState<{ label: string; value: string }[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (getTrpcClient() as LooseValue).contentAsset.options
      .query({ type: 'IMAGE' })
      .then((rows: { id: string; caption?: string | null; assetUrl: string }[]) => {
        if (cancelled) return;
        setOptions(
          rows.map((a) => ({
            value: a.id,
            label: a.caption || a.assetUrl.split('/').pop() || a.id,
          })),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return options;
}
