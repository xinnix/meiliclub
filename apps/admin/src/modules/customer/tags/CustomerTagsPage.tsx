import { useState } from 'react';
import {
  App as AntApp,
  Button,
  Drawer,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FieldDefinition, FormProps } from '../../../shared/components/StandardForm';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useTrpcQuery, useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';
import { TagDefStatusOptions, TagDefOriginOptions } from '../../../shared/constants/enums';

/** TagDef 词表行（受控运营轴字典层；客户数由 contactTag.stats 富化） */
interface TagDefRecord {
  id: string;
  name: string;
  status: string;
  origin: string;
  note: string | null;
  createdAt: string;
  [key: string]: unknown;
}

interface TagAggRecord {
  name: string;
  sources: string[];
  customers: number;
  latestAt: string | null;
}

interface TagContactRecord {
  id: string;
  nickname?: string;
  phone?: string;
  status: string;
  intentLevel: string;
  createdAt: string;
}

const STATUS_META: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: '可用', color: 'green' },
  PENDING: { label: '待审', color: 'orange' },
};

const ORIGIN_META: Record<string, { label: string; color: string }> = {
  MANUAL: { label: '手动', color: 'orange' },
  AI: { label: 'AI 建议', color: 'geekblue' },
  CORP: { label: '企微', color: 'blue' },
};

const STATUS_FILTER_OPTIONS = TagDefStatusOptions.map(({ value, label }) => ({ value, label }));
const ORIGIN_FILTER_OPTIONS = TagDefOriginOptions.map(({ value, label }) => ({ value, label }));

const TAG_DEF_FIELDS: FieldDefinition[] = [
  {
    key: 'name',
    label: '标签名',
    type: 'input',
    required: true,
    maxLength: 12,
    placeholder: '2-12 字，运营语义清晰的词（AI 只能从词表选）',
  },
  {
    key: 'note',
    label: '备注',
    type: 'input',
    maxLength: 100,
    placeholder: '选填：含义 / 适用场景',
  },
];

/** 词表新建/编辑表单（StandardForm 声明式；编辑仅备注生效——词表只增不减不提供改名） */
function TagDefForm({ form }: FormProps) {
  return <StandardForm form={form} isEdit={false} fields={TAG_DEF_FIELDS} />;
}

/** 客户标签词表：TagDef 管理（词表/待审/存量收录）+ 关联客户查看。
 * 存储不变：Contact.tags Json 仍是打标事实 SSOT；本页管「哪些词可用/待审」 */
export function CustomerTagsPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [viewingTag, setViewingTag] = useState<TagDefRecord | null>(null);
  const [orphansOpen, setOrphansOpen] = useState(false);

  const invalidateAll = () => {
    invalidate({ resource: 'tagDef', invalidates: ['list'] });
    invalidate({ resource: 'contactTag', invalidates: ['list'] });
  };

  const statsQuery = useTrpcQuery<Record<string, number>>('contactTag.stats', undefined);
  const orphansQuery = useTrpcQuery<TagAggRecord[]>('contactTag.orphans', undefined, {
    enabled: orphansOpen,
  });

  const contactsQuery = useTrpcQuery<{ items: TagContactRecord[]; total: number }>(
    'contactTag.listContacts',
    { name: viewingTag?.name ?? '', pageSize: 50 },
    { enabled: !!viewingTag },
  );

  const approve = useTrpcMutation<{ approved: number }>('tagDef.approve', {
    onSuccess: () => {
      message.success('已批准，词进入可用词表');
      invalidateAll();
      setViewingTag(null);
    },
  });
  const reject = useTrpcMutation<{ rejected: number }>('tagDef.reject', {
    onSuccess: () => {
      message.success('已拒绝并移除待审词');
      invalidateAll();
      setViewingTag(null);
    },
  });
  const registerExisting = useTrpcMutation<{ ok: boolean }>('tagDef.registerExisting', {
    onSuccess: () => {
      message.success('已收录进词表');
      invalidateAll();
    },
  });
  const removeEverywhere = useTrpcMutation<{ removed: number }>('contactTag.removeTagEverywhere', {
    onSuccess: (data) => {
      message.success(
        data.removed > 0 ? `已从 ${data.removed} 位客户移除该标签` : '无手动来源条目可移除',
      );
      invalidateAll();
    },
  });

  const contactColumns: ColumnType<TagContactRecord>[] = [
    { title: '昵称', dataIndex: 'nickname', width: 140, render: (v: string) => v || '-' },
    { title: '手机号', dataIndex: 'phone', width: 130, render: (v: string) => v || '-' },
    { title: '意向度', dataIndex: 'intentLevel', width: 90, render: (v: string) => <Tag>{v}</Tag> },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      width: 160,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  const orphanColumns: ColumnType<TagAggRecord>[] = [
    { title: '标签名', dataIndex: 'name', width: 180, ellipsis: true },
    {
      title: '客户数',
      dataIndex: 'customers',
      width: 90,
    },
    {
      title: '最近更新',
      dataIndex: 'latestAt',
      width: 150,
      render: (v: string | null) => (v ? new Date(v).toLocaleString('zh-CN') : '-'),
    },
  ];

  const columns: ColumnType<TagDefRecord>[] = [
    { title: '标签名', dataIndex: 'name', key: 'name', width: 180, ellipsis: true },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (v: string) => {
        const meta = STATUS_META[v] ?? { label: v, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '来源',
      dataIndex: 'origin',
      key: 'origin',
      width: 100,
      render: (v: string) => {
        const meta = ORIGIN_META[v] ?? { label: v, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '关联客户数',
      key: 'customers',
      width: 110,
      render: (_: unknown, record) => statsQuery.data?.[record.name] ?? 0,
    },
    {
      title: '备注',
      dataIndex: 'note',
      key: 'note',
      ellipsis: true,
      render: (v: string | null) => v || '-',
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 160,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <>
      <StandardListPage<TagDefRecord>
        resource="tagDef"
        title="客户标签词表"
        columns={columns}
        formComponent={TagDefForm}
        searchFields={[{ field: 'name', placeholder: '搜索标签名' }]}
        filterFields={[
          { field: 'status', type: 'select', options: STATUS_FILTER_OPTIONS, placeholder: '状态' },
          { field: 'origin', type: 'select', options: ORIGIN_FILTER_OPTIONS, placeholder: '来源' },
        ]}
        specialActions={
          <PermissionGuard permission="contacttag:write">
            <Button onClick={() => setOrphansOpen(true)}>收录存量自由词</Button>
          </PermissionGuard>
        }
        renderRowActions={(record) => (
          <Space size={8}>
            <a onClick={() => setViewingTag(record)}>查看客户</a>
            {record.status === 'PENDING' && (
              <PermissionGuard permission="contacttag:review">
                <a onClick={() => approve.mutate({ id: record.id })}>批准</a>
                <Popconfirm
                  title={`拒绝并删除待审词「${record.name}」？`}
                  onConfirm={() => reject.mutate({ id: record.id })}
                >
                  <a style={{ color: '#cf1322' }}>拒绝</a>
                </Popconfirm>
              </PermissionGuard>
            )}
          </Space>
        )}
      />

      {/* 关联客户 Drawer（数据仍走 contactTag.listContacts——Contact.tags 是打标事实 SSOT） */}
      <Drawer
        title={`「${viewingTag?.name}」关联客户`}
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
        <Space style={{ marginTop: 16 }}>
          <PermissionGuard permission="contacttag:write">
            <Popconfirm
              title={`将从所有客户身上移除「${viewingTag?.name}」的手动来源条目，确定？`}
              okButtonProps={{ danger: true }}
              onConfirm={() => viewingTag && removeEverywhere.mutate({ name: viewingTag.name })}
            >
              <Button danger size="small">
                移除客户身上的此标签
              </Button>
            </Popconfirm>
          </PermissionGuard>
          <Typography.Text type="secondary">
            仅移除手动来源；行为/活码条目不受影响。
          </Typography.Text>
        </Space>
      </Drawer>

      {/* 存量自由词收录 Drawer（contactTag.orphans = 聚合词 − 词表已注册） */}
      <Drawer
        title="收录存量自由词"
        open={orphansOpen}
        onClose={() => setOrphansOpen(false)}
        width={620}
        extra={
          <PermissionGuard permission="contacttag:write">
            <Button
              size="small"
              type="primary"
              disabled={!orphansQuery.data?.length}
              onClick={() =>
                registerExisting.mutate({ names: (orphansQuery.data ?? []).map((r) => r.name) })
              }
            >
              全部收录
            </Button>
          </PermissionGuard>
        }
      >
        {orphansQuery.isLoading ? (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        ) : (
          <Table<TagAggRecord>
            rowKey="name"
            columns={[
              ...orphanColumns,
              {
                title: '操作',
                key: 'action',
                width: 90,
                render: (_: unknown, record) => (
                  <PermissionGuard permission="contacttag:write">
                    <a onClick={() => registerExisting.mutate({ names: [record.name] })}>收录</a>
                  </PermissionGuard>
                ),
              },
            ]}
            dataSource={orphansQuery.data ?? []}
            pagination={{ pageSize: 20, showTotal: (total) => `共 ${total} 个自由词` }}
            size="small"
          />
        )}
        <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
          收录后该词进入可用词表：AI 画像打标可选用、分群编译可枚举、打标联想可见。
        </Typography.Paragraph>
      </Drawer>
    </>
  );
}
