// apps/admin/src/modules/role/pages/RoleListPage.tsx
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTable, useCreate, useUpdate } from '@refinedev/core';
import { Table, Button, Modal, Form, Input, Space, Tag, Card, App, Empty } from 'antd';
import {
  SearchOutlined,
  TeamOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { RoleForm } from '../components/RoleForm';
import type { LooseValue } from '../../../types/api';

interface Role {
  id: string;
  name: string;
  slug: string;
  description?: string;
  level: number;
  isSystem: boolean;
  createdAt: Date;
  _count: {
    users: number;
    permissions: number;
  };
}

/**
 * 角色管理页面
 *
 * 管理系统内置角色与自定义角色；系统内置角色不可删除，支持按需新建自定义角色并在详情页配置细粒度权限。
 */
export const RoleListPage = ({ embedded: embeddedProp }: { embedded?: boolean } = {}) => {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const navigate = useNavigate();
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [editingRecord, setEditingRecord] = useState<Role | null>(null);
  const [searchText, setSearchText] = useState('');
  const [form] = Form.useForm();
  const { message } = App.useApp();

  const { mutate: create, mutation: createMutation } = useCreate();
  const { mutate: update, mutation: updateMutation } = useUpdate();
  const { tableQuery, currentPage, setCurrentPage, pageSize, setPageSize, setFilters } =
    useTable<Role>({
      resource: 'role',
      pagination: {
        currentPage: 1,
        pageSize: 20,
        mode: 'server',
      },
    });

  useEffect(() => {
    setFilters(
      searchText.trim()
        ? [{ field: 'search', operator: 'contains', value: searchText.trim() } as LooseValue]
        : [],
      'replace',
    );
  }, [searchText, setFilters]);

  const result = tableQuery.data;
  const query = tableQuery;

  const handleCreate = () => {
    setEditingRecord(null);
    form.resetFields();
    form.setFieldsValue({ level: 100 });
    setIsModalVisible(true);
  };

  const handleEdit = (record: Role) => {
    setEditingRecord(record);
    form.setFieldsValue({
      name: record.name,
      description: record.description,
      level: record.level,
    });
    setIsModalVisible(true);
  };

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();

      if (editingRecord) {
        update(
          {
            resource: 'role',
            id: editingRecord.id,
            values: {
              name: values.name,
              description: values.description,
              ...(editingRecord.isSystem ? {} : { level: values.level }),
            },
          },
          {
            onSuccess: () => {
              message.success('更新成功');
              setIsModalVisible(false);
              query.refetch();
            },
            onError: (error) => {
              message.error('更新失败: ' + (error.message || '未知错误'));
            },
          },
        );
      } else {
        create(
          {
            resource: 'role',
            values: {
              name: values.name,
              slug: values.slug.trim(),
              description: values.description || undefined,
              level: values.level ?? 100,
            },
          },
          {
            onSuccess: () => {
              message.success('创建成功');
              setIsModalVisible(false);
              query.refetch();
            },
            onError: (error) => {
              message.error('创建失败: ' + (error.message || '未知错误'));
            },
          },
        );
      }
    } catch (error) {
      console.error('Form validation error:', error);
    }
  };

  const columns = [
    {
      title: '角色名称',
      dataIndex: 'name',
      width: 150,
      render: (name: string, record: Role) => (
        <Space>
          <span>{name}</span>
          {record.isSystem && <Tag color="blue">系统</Tag>}
        </Space>
      ),
    },
    {
      title: '标识',
      dataIndex: 'slug',
      width: 150,
      render: (slug: string) => <Tag color="default">{slug}</Tag>,
    },
    {
      title: '描述',
      dataIndex: 'description',
      render: (desc: string) => desc || '-',
    },
    {
      title: '层级',
      dataIndex: 'level',
      width: 100,
      render: (level: number) => (
        <Tag color={level === 0 ? 'red' : level < 50 ? 'orange' : 'default'}>{level}</Tag>
      ),
    },
    {
      title: '用户数',
      dataIndex: '_count',
      width: 100,
      render: (count: Role['_count']) => (
        <Tag icon={<TeamOutlined />} color="blue">
          {count.users}
        </Tag>
      ),
    },
    {
      title: '权限数',
      dataIndex: '_count',
      width: 100,
      render: (count: Role['_count']) => (
        <Tag icon={<KeyOutlined />} color="green">
          {count.permissions}
        </Tag>
      ),
    },
    {
      title: '操作',
      width: 180,
      fixed: 'right' as const,
      render: (_: LooseValue, record: Role) => (
        <Space size="small">
          <Button size="small" type="link" onClick={() => handleEdit(record)}>
            编辑
          </Button>
          <Button
            size="small"
            type="link"
            onClick={() => navigate(`/roles/${record.id}`)}
            icon={<KeyOutlined />}
          >
            权限
          </Button>
        </Space>
      ),
    },
  ];

  const createAction = (
    <PermissionGuard permission="role:create">
      <Button type="primary" icon={<PlusOutlined />} onClick={handleCreate}>
        新建角色
      </Button>
    </PermissionGuard>
  );

  const mainContent = (
    <>
      {embedded && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
          {createAction}
        </div>
      )}

      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          placeholder="搜索角色名称或标识"
          prefix={<SearchOutlined />}
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            setCurrentPage(1);
          }}
          style={{ width: 300 }}
          allowClear
        />
        {searchText.trim() && (
          <Button
            icon={<ReloadOutlined />}
            onClick={() => {
              setSearchText('');
              setCurrentPage(1);
            }}
          >
            重置
          </Button>
        )}
      </Space>

      <Table
        columns={columns}
        rowKey="id"
        dataSource={result?.data || []}
        loading={query.isLoading}
        locale={{ emptyText: <Empty description="暂无角色" /> }}
        pagination={{
          current: currentPage,
          pageSize,
          total: result?.total || 0,
          showSizeChanger: true,
          hideOnSinglePage: true,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (page, size) => {
            setCurrentPage(page);
            if (size !== pageSize) {
              setPageSize(size);
              setCurrentPage(1);
            }
          },
        }}
      />

      <Modal
        title={editingRecord ? '编辑角色' : '新建角色'}
        open={isModalVisible}
        onOk={handleSubmit}
        confirmLoading={createMutation.isPending || updateMutation.isPending}
        onCancel={() => setIsModalVisible(false)}
        okText="确定"
        cancelText="取消"
        width={600}
      >
        <RoleForm
          form={form}
          isEdit={!!editingRecord}
          isSystemRole={Boolean(editingRecord?.isSystem)}
        />
      </Modal>
    </>
  );

  if (embedded) {
    return <div>{mainContent}</div>;
  }

  return (
    <div>
      <PageHeader
        title="角色管理"
        subtitle="管理系统内置角色与自定义角色，点击「权限」配置各角色可访问的页面与操作权限"
        extra={createAction}
      />
      <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
        {mainContent}
      </Card>
    </div>
  );
};
