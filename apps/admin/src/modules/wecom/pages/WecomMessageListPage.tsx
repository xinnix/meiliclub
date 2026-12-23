import { useTable } from '@refinedev/core';
import { Table, Card, Tag, Input, Modal, Space, Button, Empty } from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { PageHeader, useIsEmbedded } from '../../../shared/components';
import type { LooseValue } from '../../../types/api';

interface WecomMessage {
  id: string;
  configId: string;
  direction: string;
  msgType: string;
  fromUser?: string;
  toUser?: string;
  content?: string;
  createdAt: Date;
  config?: { name: string };
}

export const WecomMessageListPage = ({ embedded: embeddedProp }: { embedded?: boolean } = {}) => {
  const embeddedCtx = useIsEmbedded();
  const embedded = embeddedProp ?? embeddedCtx;
  const [searchText, setSearchText] = useState('');
  const [contentModal, setContentModal] = useState<{ open: boolean; content: string }>({
    open: false,
    content: '',
  });

  const { tableQuery, currentPage, setCurrentPage, pageSize, setPageSize, setFilters } =
    useTable<WecomMessage>({
      resource: 'wecom.message',
      pagination: { currentPage: 1, pageSize: 20, mode: 'server' },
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

  const directionMap: Record<string, { color: string; label: string }> = {
    received: { color: 'blue', label: '收到' },
    sent: { color: 'green', label: '发送' },
  };

  const columns = [
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 180,
      render: (date: string) => new Date(date).toLocaleString('zh-CN'),
    },
    {
      title: '配置',
      dataIndex: ['config', 'name'],
      width: 120,
      render: (name: string) => name || '-',
    },
    {
      title: '方向',
      dataIndex: 'direction',
      width: 80,
      render: (dir: string) => {
        const info = directionMap[dir] || { color: 'default', label: dir };
        return <Tag color={info.color}>{info.label}</Tag>;
      },
    },
    {
      title: '消息类型',
      dataIndex: 'msgType',
      width: 100,
      render: (type: string) => <Tag>{type}</Tag>,
    },
    {
      title: '发送者',
      dataIndex: 'fromUser',
      width: 120,
      render: (user: string) => user || '-',
    },
    {
      title: '接收者',
      dataIndex: 'toUser',
      width: 120,
      render: (user: string) => user || '-',
    },
    {
      title: '内容',
      dataIndex: 'content',
      ellipsis: true,
      render: (content: string) => {
        if (!content) return '-';
        try {
          const parsed = JSON.parse(content);
          const text = parsed.content || parsed.text || content;
          return typeof text === 'string' ? text.slice(0, 50) : JSON.stringify(text).slice(0, 50);
        } catch {
          return content.slice(0, 50);
        }
      },
    },
    {
      title: '操作',
      width: 80,
      render: (_: LooseValue, record: WecomMessage) => (
        <a onClick={() => setContentModal({ open: true, content: record.content || '' })}>
          查看详情
        </a>
      ),
    },
  ];

  const mainContent = (
    <>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          placeholder="搜索发送者或内容"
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
        loading={tableQuery.isLoading}
        locale={{ emptyText: <Empty description="暂无企微消息记录" /> }}
        pagination={{
          current: currentPage,
          pageSize,
          total: result?.total || 0,
          onChange: (page, size) => {
            setCurrentPage(page);
            if (size !== pageSize) {
              setPageSize(size);
              setCurrentPage(1);
            }
          },
          showSizeChanger: true,
          showTotal: (total) => `共 ${total} 条`,
        }}
      />

      <Modal
        title="消息详情"
        open={contentModal.open}
        onCancel={() => setContentModal({ open: false, content: '' })}
        footer={null}
        width={600}
      >
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
            maxHeight: 400,
            overflow: 'auto',
          }}
        >
          {contentModal.content}
        </pre>
      </Modal>
    </>
  );

  if (embedded) {
    return <div>{mainContent}</div>;
  }

  return (
    <div>
      <PageHeader title="消息记录" subtitle="企业微信收发消息日志" />
      <Card variant="borderless" style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}>
        {mainContent}
      </Card>
    </div>
  );
};
