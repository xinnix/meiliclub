import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInvalidate } from '@refinedev/core';
import { App as AntApp, Button, DatePicker, Modal, Popconfirm, Space, Tag, Tooltip } from 'antd';
import {
  AuditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import type { CampaignMsgType } from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';
import { CampaignFormDrawer, type CampaignEditTarget } from '../components/CampaignFormDrawer';
import { CampaignPrecheckModal } from '../components/CampaignPrecheckModal';
import type { LooseValue } from '../../../types/api';

/** 群发行（campaign.getMany，含 segment 摘要） */
interface CampaignRow extends Record<string, unknown> {
  id: string;
  name: string;
  msgType: CampaignMsgType;
  status: string;
  scheduledAt: string | null;
  dispatchedAt: string | null;
  dispatchError: string | null;
  segment: { id: string; name: string; lastMemberCount: number | null } | null;
}

const STATUS_META: Record<string, { color: string; text: string }> = {
  DRAFT: { color: 'default', text: '草稿' },
  SCHEDULED: { color: 'processing', text: '已排期' },
  DISPATCHING: { color: 'processing', text: '派发中' },
  DISPATCHED: { color: 'cyan', text: '已创建任务' },
  COMPLETED: { color: 'success', text: '已完成' },
  FAILED: { color: 'error', text: '失败' },
  CANCELLED: { color: 'default', text: '已取消' },
};

const MSG_TYPE_TEXT: Record<CampaignMsgType, string> = {
  TEXT: '文本',
  IMAGE: '图片',
  LINK: '链接',
  MINIPROGRAM: '小程序',
};

/** 行操作可见性矩阵（与后端状态机约束对齐） */
const canEdit = (s: string) => ['DRAFT', 'FAILED', 'CANCELLED', 'SCHEDULED'].includes(s);
const canDispatch = (s: string) => ['DRAFT', 'FAILED', 'SCHEDULED'].includes(s);
const canSchedule = (s: string) => ['DRAFT', 'FAILED', 'CANCELLED'].includes(s);
const canCancel = (s: string) => s === 'SCHEDULED';
const canPrecheck = (s: string) => ['DRAFT', 'SCHEDULED', 'FAILED', 'CANCELLED'].includes(s);

/**
 * 计划群发列表（PRD F11）：预检 → 排期/立即下发 → 企微群发任务 → 回执。
 * 创建/编辑走抽屉；行操作按状态机显隐。
 */
export const CampaignListPage = () => {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [formOpen, setFormOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<CampaignEditTarget | null>(null);
  const [precheckTarget, setPrecheckTarget] = useState<CampaignRow | null>(null);
  const [scheduleTarget, setScheduleTarget] = useState<CampaignRow | null>(null);
  const [scheduleTime, setScheduleTime] = useState<Dayjs | null>(null);
  // 分群列表「建群发」深链：/campaigns?segmentId=xxx 自动打开新建抽屉并预选分群
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSegmentId = searchParams.get('segmentId');

  useEffect(() => {
    if (!initialSegmentId) return;
    setEditTarget(null);
    setFormOpen(true);
  }, [initialSegmentId]);

  const closeForm = () => {
    setFormOpen(false);
    if (initialSegmentId) {
      const next = new URLSearchParams(searchParams);
      next.delete('segmentId');
      setSearchParams(next, { replace: true });
    }
  };

  const refreshList = () => invalidate({ resource: 'campaign', invalidates: ['list'] });

  const onError = (fallback: string) => (err: Error) => message.error(err?.message || fallback);

  const scheduleMut = useTrpcMutation('campaign.schedule', {
    onSuccess: () => {
      message.success('已排期，到点将自动创建企微群发任务');
      setScheduleTarget(null);
      refreshList();
    },
    onError: onError('排期失败'),
  });
  const dispatchMut = useTrpcMutation('campaign.dispatchNow', {
    onSuccess: () => {
      message.success('企微群发任务已创建（成员企微客户端确认后才发送）');
      refreshList();
    },
    onError: onError('下发失败'),
  });
  const syncMut = useTrpcMutation('campaign.syncStatus', {
    onSuccess: () => {
      message.success('已同步回执');
      refreshList();
    },
    onError: onError('同步失败'),
  });
  const cancelMut = useTrpcMutation('campaign.cancel', {
    onSuccess: () => {
      message.success('已取消排期');
      refreshList();
    },
    onError: onError('取消失败'),
  });
  const deleteMut = useTrpcMutation('campaign.delete', {
    onSuccess: () => {
      message.success('已删除');
      refreshList();
    },
    onError: onError('删除失败'),
  });

  const openEdit = async (record: CampaignRow) => {
    // 编辑需要完整 content（getMany 不带 content，单独拉详情）
    const { getTrpcClient } = await import('../../../shared/trpc/trpcClient');
    const trpc = getTrpcClient() as LooseValue;
    const detail = await trpc.campaign.getOne.query({ id: record.id });
    setEditTarget({
      id: detail.id,
      name: detail.name,
      status: detail.status,
      msgType: detail.msgType,
      content: detail.content,
      scheduledAt: detail.scheduledAt,
      segmentId: detail.segmentId,
    });
    setFormOpen(true);
  };

  return (
    <>
      <StandardListPage<CampaignRow>
        resource="campaign"
        title="计划群发"
        permissions={{
          create: 'campaign:create',
          update: 'campaign:update',
          delete: 'campaign:delete',
        }}
        hideCreateButton
        specialActions={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditTarget(null);
              setFormOpen(true);
            }}
          >
            新建群发
          </Button>
        }
        searchFields={[{ field: 'search', placeholder: '搜索群发名称', width: 220 }]}
        columns={[
          { title: '名称', dataIndex: 'name', ellipsis: true },
          {
            title: '目标分群',
            key: 'segment',
            width: 160,
            ellipsis: true,
            render: (_: unknown, record: CampaignRow) => record.segment?.name ?? '—',
          },
          {
            title: '内容',
            dataIndex: 'msgType',
            width: 90,
            render: (v: CampaignMsgType) => <Tag>{MSG_TYPE_TEXT[v] ?? v}</Tag>,
          },
          {
            title: '状态',
            dataIndex: 'status',
            width: 110,
            render: (v: string, record: CampaignRow) => (
              <Tooltip title={record.dispatchError ?? undefined}>
                <Tag color={STATUS_META[v]?.color}>{STATUS_META[v]?.text ?? v}</Tag>
              </Tooltip>
            ),
          },
          {
            title: '排期时间',
            dataIndex: 'scheduledAt',
            width: 150,
            render: (v: string | null) => (v ? new Date(v).toLocaleString() : '—'),
          },
          {
            title: '派发时间',
            dataIndex: 'dispatchedAt',
            width: 150,
            render: (v: string | null) => (v ? new Date(v).toLocaleString() : '—'),
          },
        ]}
        renderRowActions={(record: CampaignRow) => (
          <Space size={4}>
            {canPrecheck(record.status) && (
              <Button
                size="small"
                type="link"
                icon={<AuditOutlined />}
                onClick={() => setPrecheckTarget(record)}
              >
                预检
              </Button>
            )}
            {canSchedule(record.status) && (
              <Button
                size="small"
                type="link"
                onClick={() => {
                  setScheduleTime(
                    record.scheduledAt ? dayjs(record.scheduledAt) : dayjs().add(1, 'hour'),
                  );
                  setScheduleTarget(record);
                }}
              >
                排期
              </Button>
            )}
            {canDispatch(record.status) && (
              <Popconfirm
                title="立即创建企微群发任务？"
                description="任务创建 ≠ 消息发送；成员需在企微客户端确认后才会真正发送。"
                onConfirm={() => dispatchMut.mutate({ id: record.id })}
              >
                <Button
                  size="small"
                  type="link"
                  icon={<SendOutlined />}
                  loading={dispatchMut.isPending}
                >
                  立即下发
                </Button>
              </Popconfirm>
            )}
            {record.status === 'DISPATCHED' && (
              <Button
                size="small"
                type="link"
                icon={<ReloadOutlined />}
                loading={syncMut.isPending}
                onClick={() => syncMut.mutate({ id: record.id })}
              >
                刷新状态
              </Button>
            )}
            {canCancel(record.status) && (
              <Popconfirm title="取消排期？" onConfirm={() => cancelMut.mutate({ id: record.id })}>
                <Button size="small" type="link" icon={<StopOutlined />}>
                  取消
                </Button>
              </Popconfirm>
            )}
            {canEdit(record.status) && (
              <Button size="small" type="link" onClick={() => openEdit(record)}>
                编辑
              </Button>
            )}
            <Popconfirm
              title="确定删除该群发？"
              onConfirm={() => deleteMut.mutate({ id: record.id })}
            >
              <Button size="small" type="link" danger loading={deleteMut.isPending}>
                删除
              </Button>
            </Popconfirm>
          </Space>
        )}
      />

      <CampaignFormDrawer
        open={formOpen}
        editTarget={editTarget}
        initialSegmentId={initialSegmentId}
        onClose={closeForm}
        onSaved={refreshList}
      />

      <CampaignPrecheckModal
        open={!!precheckTarget}
        campaignId={precheckTarget?.id ?? null}
        campaignName={precheckTarget?.name ?? ''}
        onClose={() => setPrecheckTarget(null)}
      />

      <Modal
        title={`排期：${scheduleTarget?.name ?? ''}`}
        open={!!scheduleTarget}
        onCancel={() => setScheduleTarget(null)}
        onOk={() => {
          if (!scheduleTime) {
            message.error('请选择排期时间');
            return;
          }
          scheduleMut.mutate({ id: scheduleTarget!.id, scheduledAt: scheduleTime.toISOString() });
        }}
        okText="确认排期"
        confirmLoading={scheduleMut.isPending}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <DatePicker
            showTime
            value={scheduleTime}
            onChange={setScheduleTime}
            style={{ width: '100%' }}
          />
          <span style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12 }}>
            到点自动创建企微群发任务；成员需在企微客户端确认后才会发送（任务创建 ≠ 消息发送）。
          </span>
        </Space>
      </Modal>
    </>
  );
};
