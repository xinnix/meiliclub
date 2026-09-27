import { useState } from 'react';
import { useTable } from '@refinedev/core';
import { List } from '@refinedev/antd';
import { Table, Card, Input, Modal, Select, App as AntApp } from 'antd';
import { SearchOutlined, TagsOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { ContactStatusTag, IntentLevelTag } from '../components/SessionStateTag';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useTrpcQuery, useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';

interface Contact {
  id: string;
  openId: string;
  nickname?: string;
  phone?: string;
  status: string;
  intentLevel: string;
  createdAt: string;
}

interface TagAggItem {
  name: string;
  sources: string[];
  customers: number;
}

export const ContactListPage = () => {
  const [searchText, setSearchText] = useState('');
  const navigate = useNavigate();
  const { message } = AntApp.useApp();

  // —— 手动打标 ——
  const [taggingContact, setTaggingContact] = useState<Contact | null>(null);
  const [tagNames, setTagNames] = useState<string[]>([]);
  const tagOptionsQuery = useTrpcQuery<{ items: TagAggItem[] }>('contactTag.getMany', {
    pageSize: 200,
    where: { source: 'MANUAL' },
  });
  const addTags = useTrpcMutation<{ added: number }>('contactTag.addTags', {
    onSuccess: (data) => {
      message.success(
        `已为「${taggingContact?.nickname || taggingContact?.openId}」打上 ${data.added} 个标签`,
      );
      setTaggingContact(null);
      setTagNames([]);
    },
  });

  const { tableQuery, currentPage, setCurrentPage, pageSize, setPageSize } = useTable<Contact>({
    resource: 'wechatKf.contact',
    pagination: { currentPage: 1, pageSize: 20, mode: 'server' },
    filters: {
      initial: searchText
        ? [{ field: 'search', operator: 'contains', value: searchText } as any]
        : [],
    },
  });

  const result = tableQuery.data;

  const columns = [
    {
      title: '昵称',
      dataIndex: 'nickname',
      width: 150,
      render: (name: string, record: Contact) => name || record.openId?.slice(-8) || '-',
    },
    {
      title: '手机号',
      dataIndex: 'phone',
      width: 130,
      render: (phone: string) => phone || '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (status: string) => <ContactStatusTag status={status} />,
    },
    {
      title: '意向度',
      dataIndex: 'intentLevel',
      width: 90,
      render: (level: string) => <IntentLevelTag level={level} />,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      width: 180,
      render: (date: string) => new Date(date).toLocaleString('zh-CN'),
    },
    {
      title: '操作',
      width: 160,
      render: (_: any, record: Contact) => (
        <>
          <a onClick={() => navigate(`/kf/sessions?contactId=${record.id}`)}>查看会话</a>
          <PermissionGuard permission="contacttag:write">
            <a
              style={{ marginLeft: 12 }}
              onClick={() => {
                setTaggingContact(record);
                setTagNames([]);
              }}
            >
              打标签
            </a>
          </PermissionGuard>
        </>
      ),
    },
  ];

  return (
    <div style={{ padding: '24px' }}>
      <List>
        <Card>
          <h1 style={{ margin: '0 0 16px 0', fontSize: 24, fontWeight: 'bold' }}>客户管理</h1>

          <Input
            placeholder="搜索昵称、手机号、openId"
            prefix={<SearchOutlined />}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            style={{ width: 300, marginBottom: 16 }}
            allowClear
          />

          <Table
            columns={columns}
            rowKey="id"
            dataSource={result?.data || []}
            loading={tableQuery.isLoading}
            pagination={{
              current: currentPage,
              pageSize,
              total: result?.total || 0,
              onChange: (page, size) => {
                setCurrentPage(page);
                setPageSize(size);
              },
              showSizeChanger: true,
              showTotal: (total) => `共 ${total} 条`,
            }}
          />
        </Card>
      </List>

      <Modal
        title={
          <>
            <TagsOutlined /> 打标签 · {taggingContact?.nickname || taggingContact?.openId}
          </>
        }
        open={!!taggingContact}
        confirmLoading={addTags.isPending}
        onOk={() => {
          if (tagNames.length === 0) {
            message.warning('请至少输入或选择一个标签');
            return;
          }
          addTags.mutate({ contactId: taggingContact!.id, names: tagNames });
        }}
        onCancel={() => setTaggingContact(null)}
        destroyOnClose
      >
        <Select
          mode="tags"
          style={{ width: '100%' }}
          placeholder="选择已有标签或输入新标签后回车"
          value={tagNames}
          onChange={setTagNames}
          options={(tagOptionsQuery.data?.items ?? []).map((t) => ({
            label: t.name,
            value: t.name,
          }))}
          tokenSeparators={[',']}
        />
      </Modal>
    </div>
  );
};
