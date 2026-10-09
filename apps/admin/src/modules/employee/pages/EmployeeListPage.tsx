import { useState } from 'react';
import { Avatar, Button, Image, Tag, App as AntApp } from 'antd';
import { SyncOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { EmployeeForm } from '../components/EmployeeForm';

interface EmployeeRecord {
  id: string;
  name: string;
  title?: string;
  bio?: string;
  avatar?: string;
  wecomUserid: string;
  qrUrl?: string;
  sort: number;
  isActive: boolean;
  [key: string]: unknown;
}

const columns: ColumnType<EmployeeRecord>[] = [
  {
    title: '头像',
    dataIndex: 'avatar',
    key: 'avatar',
    width: 70,
    render: (val: string, record) => (
      <Avatar src={val} size={40}>
        {record.name?.charAt(0)}
      </Avatar>
    ),
  },
  {
    title: '姓名',
    dataIndex: 'name',
    key: 'name',
    width: 100,
  },
  {
    title: '职务',
    dataIndex: 'title',
    key: 'title',
    width: 130,
    render: (val: string) => val || '-',
  },
  {
    title: '技能标签',
    dataIndex: 'skills',
    key: 'skills',
    width: 140,
    render: (val: string) =>
      val ? (
        <>
          {val
            .split(/[,，、;；\s]+/)
            .filter(Boolean)
            .map((s) => (
              <Tag key={s} color="blue">
                {s}
              </Tag>
            ))}
        </>
      ) : (
        '-'
      ),
  },
  {
    title: '企微 userid',
    dataIndex: 'wecomUserid',
    key: 'wecomUserid',
    width: 140,
    render: (val: string) => <code>{val}</code>,
  },
  {
    title: '活码二维码',
    dataIndex: 'qrUrl',
    key: 'qrUrl',
    width: 110,
    render: (val: string) =>
      val ? <Image width={40} src={val} alt="企微二维码" /> : <Tag>未生成</Tag>,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 70 },
  {
    title: '状态',
    dataIndex: 'isActive',
    key: 'isActive',
    width: 80,
    render: (val: boolean) =>
      val ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
  },
];

export function EmployeeListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [syncing, setSyncing] = useState(false);

  async function handleSyncFromWecom() {
    if (syncing) return;
    setSyncing(true);
    try {
      const trpcClient = await getTrpcClient();
      const result = await trpcClient.employee.syncFromWecom.mutate({});
      message.success(`同步完成：新建 ${result.created} 名，更新 ${result.updated} 名`);
      invalidate({ resource: 'employee', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败，请检查企微配置与可信 IP');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <StandardListPage<EmployeeRecord>
      resource="employee"
      title="员工管理"
      columns={columns}
      formComponent={EmployeeForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索姓名/职务' }]}
      specialActions={
        <Button icon={<SyncOutlined />} loading={syncing} onClick={handleSyncFromWecom}>
          从企微同步
        </Button>
      }
      permissions={{
        create: 'employee:create',
        update: 'employee:update',
        delete: 'employee:delete',
      }}
    />
  );
}
