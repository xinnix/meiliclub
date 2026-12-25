import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInvalidate } from '@refinedev/core';
import { App as AntApp, Button, Popconfirm, Space, Tag, Tooltip } from 'antd';
import {
  CloudUploadOutlined,
  DownloadOutlined,
  EditOutlined,
  GiftOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { SegmentCompileDrawer, type SegmentEditTarget } from '../components/SegmentCompileDrawer';
import { SegmentMembersDrawer } from '../components/SegmentMembersDrawer';
import { SegmentGrantCouponModal } from '../components/SegmentGrantCouponModal';
import { formatSpecSummary } from '../components/conditionFormat';
import type { LooseValue } from '../../../types/api';

/** 分群行（segment.getMany） */
interface SegmentRow extends Record<string, unknown> {
  id: string;
  name: string;
  naturalQuery: string;
  filterSpec: unknown;
  compileVersion: number;
  lastMemberCount: number | null;
  lastComputedAt: string | null;
  remark: string | null;
  updatedAt: string;
}

/**
 * 客户分群列表：支持「条件筛选」传统 builder 与「AI 描述生成」双模式创建；
 * 行操作：成员预览 / 编辑 / 复制 / 发券 / 建群发 / 导出 CSV / 刷新人数 / 删除。
 */
export const SegmentListPage = () => {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const [compileOpen, setCompileOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<SegmentEditTarget | null>(null);
  const [copySource, setCopySource] = useState<SegmentEditTarget | null>(null);
  const [membersTarget, setMembersTarget] = useState<SegmentRow | null>(null);
  const [grantTarget, setGrantTarget] = useState<SegmentRow | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [initialTab, setInitialTab] = useState<'builder' | 'ai'>('builder');

  const refreshCount = useTrpcMutation('segment.refreshCount', {
    onSuccess: (data: LooseValue) => {
      message.success(`当前 ${data.count} 人`);
      invalidate({ resource: 'segment', invalidates: ['list'] });
    },
    onError: () => message.error('刷新失败'),
  });

  const deleteSegment = useTrpcMutation('segment.delete', {
    onSuccess: () => {
      message.success('已删除');
      invalidate({ resource: 'segment', invalidates: ['list'] });
    },
    onError: () => message.error('删除失败'),
  });

  const refreshList = () => invalidate({ resource: 'segment', invalidates: ['list'] });

  const openCreate = (tab: 'builder' | 'ai' = 'builder') => {
    setEditTarget(null);
    setCopySource(null);
    setInitialTab(tab);
    setCompileOpen(true);
  };
  const openEdit = (record: SegmentRow) => {
    setInitialTab('builder');
    setEditTarget({
      id: record.id,
      name: record.name,
      naturalQuery: record.naturalQuery,
      filterSpec: record.filterSpec,
    });
    setCopySource(null);
    setCompileOpen(true);
  };
  const openCopy = (record: SegmentRow) => {
    setInitialTab('builder');
    setEditTarget(null);
    setCopySource({
      id: record.id,
      name: record.name,
      naturalQuery: record.naturalQuery,
      filterSpec: record.filterSpec,
    });
    setCompileOpen(true);
  };

  const exportCsv = async (record: SegmentRow) => {
    if (exportingId) return;
    setExportingId(record.id);
    try {
      const trpc = getTrpcClient() as LooseValue;
      const res = await trpc.segment.export.query({
        filterSpec: record.filterSpec,
        name: record.name,
      });
      const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename ?? '分群成员.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      if (res.truncated) {
        message.warning(`共 ${res.total} 人，已导出前 ${res.rowCount} 行（上限 1 万）`);
      } else {
        message.success(`已导出 ${res.rowCount} 行`);
      }
    } catch (e) {
      message.error((e as Error)?.message || '导出失败');
    } finally {
      setExportingId(null);
    }
  };

  return (
    <>
      <StandardListPage<SegmentRow>
        resource="segment"
        title="客户分群"
        permissions={{
          create: 'segment:create',
          update: 'segment:update',
          delete: 'segment:delete',
        }}
        hideCreateButton
        specialActions={
          <Space>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate('builder')}>
              新建分群
            </Button>
            <Button icon={<CloudUploadOutlined />} onClick={() => openCreate('ai')}>
              AI 描述生成
            </Button>
          </Space>
        }
        searchFields={[{ field: 'search', placeholder: '搜索分群名', width: 220 }]}
        columns={[
          { title: '分群名', dataIndex: 'name', ellipsis: true },
          {
            title: '筛选条件',
            key: 'spec',
            ellipsis: true,
            render: (_: unknown, record: SegmentRow) => {
              const summary = formatSpecSummary(record.filterSpec as LooseValue);
              return (
                <Tooltip title={summary}>
                  <span>{summary}</span>
                </Tooltip>
              );
            },
          },
          {
            title: '客户描述',
            dataIndex: 'naturalQuery',
            ellipsis: true,
            width: 180,
            render: (v: string) => <Tooltip title={v}>{v}</Tooltip>,
          },
          {
            title: '人数（缓存）',
            key: 'members',
            width: 120,
            render: (_: unknown, record: SegmentRow) => (
              <Tooltip
                title={
                  record.lastComputedAt
                    ? `计算于 ${new Date(record.lastComputedAt).toLocaleString()}`
                    : '尚未计算'
                }
              >
                <Tag>{record.lastMemberCount ?? '—'}</Tag>
              </Tooltip>
            ),
          },
          {
            title: '更新时间',
            dataIndex: 'updatedAt',
            width: 120,
            render: (v: string) => new Date(v).toLocaleDateString(),
          },
        ]}
        renderRowActions={(record: SegmentRow) => (
          <Space size={0} wrap>
            <Button
              size="small"
              type="link"
              icon={<TeamOutlined />}
              onClick={() => setMembersTarget(record)}
            >
              成员
            </Button>
            <Button
              size="small"
              type="link"
              icon={<EditOutlined />}
              onClick={() => openEdit(record)}
            >
              编辑
            </Button>
            <Button size="small" type="link" onClick={() => openCopy(record)}>
              复制
            </Button>
            <PermissionGuard permission="coupon:create">
              <Button
                size="small"
                type="link"
                icon={<GiftOutlined />}
                onClick={() => setGrantTarget(record)}
              >
                发券
              </Button>
            </PermissionGuard>
            <PermissionGuard permission="campaign:create">
              <Button
                size="small"
                type="link"
                icon={<SendOutlined />}
                onClick={() => navigate(`/campaigns?segmentId=${record.id}`)}
              >
                建群发
              </Button>
            </PermissionGuard>
            <Button
              size="small"
              type="link"
              icon={<DownloadOutlined />}
              loading={exportingId === record.id}
              onClick={() => exportCsv(record)}
            >
              导出
            </Button>
            <Button
              size="small"
              type="link"
              icon={<ReloadOutlined />}
              loading={refreshCount.isPending}
              onClick={() => refreshCount.mutate({ id: record.id })}
            >
              刷新人数
            </Button>
            <Popconfirm
              title="确定删除该分群？"
              onConfirm={() => deleteSegment.mutate({ id: record.id })}
            >
              <Button size="small" type="link" danger loading={deleteSegment.isPending}>
                删除
              </Button>
            </Popconfirm>
          </Space>
        )}
      />
      <SegmentCompileDrawer
        open={compileOpen}
        editSegment={editTarget}
        copySource={copySource}
        initialTab={initialTab}
        onClose={() => setCompileOpen(false)}
        onSaved={refreshList}
      />
      <SegmentMembersDrawer
        open={!!membersTarget}
        segment={membersTarget}
        onClose={() => setMembersTarget(null)}
      />
      <SegmentGrantCouponModal
        open={!!grantTarget}
        segment={grantTarget}
        onClose={() => setGrantTarget(null)}
      />
    </>
  );
};
