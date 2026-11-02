import { useState } from 'react';
import { useInvalidate } from '@refinedev/core';
import { App as AntApp, Button, Popconfirm, Space, Tag, Tooltip } from 'antd';
import { CloudUploadOutlined, ReloadOutlined, TeamOutlined } from '@ant-design/icons';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';
import { SegmentCompileDrawer } from '../components/SegmentCompileDrawer';
import { SegmentMembersDrawer } from '../components/SegmentMembersDrawer';
import type { LooseValue } from '../../../types/api';

/** 分群行（segment.getMany） */
interface SegmentRow extends Record<string, unknown> {
  id: string;
  name: string;
  naturalQuery: string;
  filterSpec: { conditions?: Array<Record<string, LooseValue>> };
  compileVersion: number;
  lastMemberCount: number | null;
  lastComputedAt: string | null;
  remark: string | null;
  updatedAt: string;
}

/** 编辑抽屉的上下文（重新编译既有分群） */
interface SegmentEditTarget {
  id: string;
  name: string;
  naturalQuery: string;
  filterSpec: unknown;
}

/**
 * 客户分群列表（PRD F11）：创建不走通用表单，走「AI 编译」抽屉
 * （自然语言 → DSL → 预览 → 保存）；行操作：成员预览 / 重新编译 / 刷新人数 / 删除。
 */
export const SegmentListPage = () => {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [compileOpen, setCompileOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<SegmentEditTarget | null>(null);
  const [membersTarget, setMembersTarget] = useState<SegmentRow | null>(null);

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
          <Button
            type="primary"
            icon={<CloudUploadOutlined />}
            onClick={() => {
              setEditTarget(null);
              setCompileOpen(true);
            }}
          >
            AI 编译建分群
          </Button>
        }
        searchFields={[{ field: 'search', placeholder: '搜索分群名', width: 220 }]}
        columns={[
          { title: '分群名', dataIndex: 'name', ellipsis: true },
          {
            title: '客户描述',
            dataIndex: 'naturalQuery',
            ellipsis: true,
            render: (v: string) => <Tooltip title={v}>{v}</Tooltip>,
          },
          {
            title: '人数（缓存）',
            key: 'members',
            width: 130,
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
          <Space size={4}>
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
              onClick={() => {
                setEditTarget({
                  id: record.id,
                  name: record.name,
                  naturalQuery: record.naturalQuery,
                  filterSpec: record.filterSpec,
                });
                setCompileOpen(true);
              }}
            >
              重新编译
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
        onClose={() => setCompileOpen(false)}
        onSaved={refreshList}
      />
      <SegmentMembersDrawer
        open={!!membersTarget}
        segment={membersTarget}
        onClose={() => setMembersTarget(null)}
      />
    </>
  );
};
