import { useState } from 'react';
import { App as AntApp, Drawer, Popconfirm, Space, Spin, Table, Tag, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useTrpcQuery, useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';

interface TagAggRecord {
  name: string;
  sources: string[];
  customers: number;
  latestAt: string | null;
  [key: string]: unknown;
}

interface TagContactRecord {
  id: string;
  nickname?: string;
  phone?: string;
  status: string;
  intentLevel: string;
  createdAt: string;
}

const SOURCE_META: Record<string, { label: string; color: string }> = {
  MANUAL: { label: '手动', color: 'orange' },
  LIVECODE: { label: '活码', color: 'green' },
  CHANNEL: { label: '渠道', color: 'blue' },
  BEHAVIOR: { label: '行为', color: 'geekblue' },
};

const SOURCE_OPTIONS = Object.entries(SOURCE_META).map(([value, meta]) => ({
  value,
  label: meta.label,
}));

function SourceBadges({ sources }: { sources: string[] }) {
  return (
    <Space size={4} wrap>
      {sources.map((s) => {
        const meta = SOURCE_META[s];
        return (
          <Tag key={s} color={meta?.color ?? 'default'}>
            {meta?.label ?? s}
          </Tag>
        );
      })}
    </Space>
  );
}

/** 客户标签：Contact.tags 聚合视图 + 手动标签管理（SSOT 为 Contact.tags，PRD 双写拍板） */
export function CustomerTagsPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [viewingTag, setViewingTag] = useState<TagAggRecord | null>(null);

  const contactsQuery = useTrpcQuery<{ items: TagContactRecord[]; total: number }>(
    'contactTag.listContacts',
    { name: viewingTag?.name ?? '', pageSize: 50 },
    { enabled: !!viewingTag },
  );

  const removeEverywhere = useTrpcMutation<{ removed: number }>('contactTag.removeTagEverywhere', {
    onSuccess: (data) => {
      message.success(`已从 ${data.removed} 位客户移除该标签`);
      invalidate({ resource: 'contactTag', invalidates: ['list'] });
    },
  });

  const contactColumns: ColumnType<TagContactRecord>[] = [
    {
      title: '昵称',
      dataIndex: 'nickname',
      width: 140,
      render: (v: string) => v || '-',
    },
    { title: '手机号', dataIndex: 'phone', width: 130, render: (v: string) => v || '-' },
    {
      title: '意向度',
      dataIndex: 'intentLevel',
      width: 90,
      render: (v: string) => <Tag>{v}</Tag>,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      width: 160,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  const columns: ColumnType<TagAggRecord>[] = [
    { title: '标签名', dataIndex: 'name', key: 'name', width: 200, ellipsis: true },
    {
      title: '来源',
      dataIndex: 'sources',
      key: 'sources',
      width: 150,
      render: (sources: string[]) => <SourceBadges sources={sources} />,
    },
    { title: '关联客户数', dataIndex: 'customers', key: 'customers', width: 110 },
    {
      title: '最近更新',
      dataIndex: 'latestAt',
      key: 'latestAt',
      width: 160,
      render: (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '-'),
    },
  ];

  return (
    <>
      <StandardListPage<TagAggRecord>
        resource="contactTag"
        title="客户标签"
        columns={columns}
        hideCreateButton
        searchFields={[{ field: 'name', placeholder: '搜索标签名' }]}
        filterFields={[
          { field: 'source', type: 'select', options: SOURCE_OPTIONS, placeholder: '来源' },
        ]}
        renderRowActions={(record) => {
          const manualOnly = record.sources.length === 1 && record.sources[0] === 'MANUAL';
          return (
            <Space size={8}>
              <a onClick={() => setViewingTag(record)}>查看客户</a>
              {manualOnly && (
                <PermissionGuard permission="contacttag:write">
                  <Popconfirm
                    title={`将从所有客户身上移除「${record.name}」（共 ${record.customers} 位），确定？`}
                    okButtonProps={{ danger: true }}
                    onConfirm={() => removeEverywhere.mutate({ name: record.name })}
                  >
                    <a style={{ color: '#cf1322' }}>移除标签</a>
                  </Popconfirm>
                </PermissionGuard>
              )}
            </Space>
          );
        }}
      />

      <Drawer
        title={
          viewingTag && (
            <Space>
              <span>「{viewingTag.name}」关联客户</span>
              <SourceBadges sources={viewingTag.sources} />
            </Space>
          )
        }
        open={!!viewingTag}
        onClose={() => setViewingTag(null)}
        width={620}
      >
        {contactsQuery.isLoading ? (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : (
          <Table<TagContactRecord>
            rowKey="id"
            columns={contactColumns}
            dataSource={contactsQuery.data?.items ?? []}
            pagination={{
              total: contactsQuery.data?.total ?? 0,
              pageSize: 50,
              showTotal: (total) => `共 ${total} 位客户`,
            }}
            size="small"
          />
        )}
        {viewingTag && !viewingTag.sources.includes('MANUAL') && (
          <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
            该标签由系统自动生成（来源见上方角标），不可手动移除。
          </Typography.Paragraph>
        )}
      </Drawer>
    </>
  );
}
