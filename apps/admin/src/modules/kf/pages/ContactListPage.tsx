import { useState } from 'react';
import { useTable } from '@refinedev/core';
import { List } from '@refinedev/antd';
import { Table, Card, Input, Modal, Select, App as AntApp, Button, Tag, Alert } from 'antd';
import {
  SearchOutlined,
  TagsOutlined,
  UserSwitchOutlined,
  FileTextOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { ContactStatusTag, IntentLevelTag } from '../components/SessionStateTag';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useTrpcQuery, useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';

/** OneID 归并率报表（oneid.stats，unionid + 手机号双通道覆盖水位） */
interface OneidStats {
  totalContacts: number;
  contactsMerged: number;
  mergeRate: number;
  contacts: { withUnionid: number; withPhone: number };
  users: { total: number; withPhone: number; withUnionid: number };
}

interface Contact {
  id: string;
  openId: string;
  nickname?: string;
  phone?: string;
  status: string;
  intentLevel: string;
  createdAt: string;
  profileSummary?: string | null;
  profileUpdatedAt?: string | null;
  metadata?: { profileLockedAt?: string } | null;
  owner?: { id: string; name?: string | null } | null;
}

interface TagAggItem {
  name: string;
  sources: string[];
  customers: number;
}

interface EmployeeOption {
  id: string;
  name: string;
  isActive?: boolean;
}

export const ContactListPage = () => {
  const [searchText, setSearchText] = useState('');
  const navigate = useNavigate();
  const { message } = AntApp.useApp();

  // —— OneID 归并率（只读水位）——
  const oneidStatsQuery = useTrpcQuery<OneidStats>('oneid.stats', {});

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

  // —— 归属销售（销售任务派单依据）——
  const [ownerContact, setOwnerContact] = useState<Contact | null>(null);
  const [ownerEmployeeId, setOwnerEmployeeId] = useState<string | undefined>(undefined);
  const employeeQuery = useTrpcQuery<{ items: EmployeeOption[] }>('employee.getMany', {
    pageSize: 100,
  });
  const updateOwner = useTrpcMutation('wechatKf.contact.update', {
    onSuccess: () => {
      message.success('归属销售已更新');
      setOwnerContact(null);
      tableQuery.refetch();
    },
  });

  // —— 客户画像（查看/编辑/锁定/再生）——
  const [profileContact, setProfileContact] = useState<Contact | null>(null);
  const [profileSummary, setProfileSummary] = useState('');
  const [profileLocked, setProfileLocked] = useState(false);
  const updateProfile = useTrpcMutation<{ ok: boolean }>('wechatKf.contact.updateProfile', {
    onSuccess: (_data, variables) => {
      const v = variables as { lock?: boolean; regenerate?: boolean };
      if (v.regenerate) {
        message.success('已提交后台重新生成，稍后刷新查看');
      } else if (v.lock === true) {
        message.success('画像已保存并锁定（自动更新跳过该客户）');
        setProfileLocked(true);
      } else if (v.lock === false) {
        message.success('已解锁，恢复自动更新');
        setProfileLocked(false);
      } else {
        message.success('画像已保存');
      }
      tableQuery.refetch();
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
    meta: { include: { owner: { select: { id: true, name: true } } } },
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
      title: '归属销售',
      key: 'owner',
      width: 110,
      render: (_: any, record: Contact) => record.owner?.name || '无主',
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      width: 180,
      render: (date: string) => new Date(date).toLocaleString('zh-CN'),
    },
    {
      title: '操作',
      width: 300,
      render: (_: any, record: Contact) => (
        <>
          <a onClick={() => navigate(`/kf/sessions?contactId=${record.id}`)}>查看会话</a>
          <a
            style={{ marginLeft: 12 }}
            onClick={() => navigate(`/kf/memories?contactId=${record.id}`)}
          >
            记忆
          </a>
          <PermissionGuard permission="contacttag:write">
            <a
              style={{ marginLeft: 12 }}
              onClick={() => {
                setProfileContact(record);
                setProfileSummary(record.profileSummary ?? '');
                setProfileLocked(Boolean(record.metadata?.profileLockedAt));
              }}
            >
              画像
            </a>
            <a
              style={{ marginLeft: 12 }}
              onClick={() => {
                setTaggingContact(record);
                setTagNames([]);
              }}
            >
              打标签
            </a>
            <a
              style={{ marginLeft: 12 }}
              onClick={() => {
                setOwnerContact(record);
                setOwnerEmployeeId(record.owner?.id);
              }}
            >
              调整归属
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

          {oneidStatsQuery.data && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message={
                <span>
                  OneID 归并率 <b>{oneidStatsQuery.data.mergeRate}%</b>
                  （已归并 {oneidStatsQuery.data.contactsMerged} /{' '}
                  {oneidStatsQuery.data.totalContacts}）， unionid 覆盖{' '}
                  {oneidStatsQuery.data.contacts.withUnionid}、手机号覆盖{' '}
                  {oneidStatsQuery.data.contacts.withPhone}；可归并用户池：手机号{' '}
                  {oneidStatsQuery.data.users.withPhone}/{oneidStatsQuery.data.users.total}
                  。回填存量：
                  <code>pnpm --filter @wesale/api exec tsx scripts/oneid-backfill.ts</code>
                </span>
              }
            />
          )}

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
            <FileTextOutlined /> 客户画像 ·{' '}
            {profileContact?.nickname || profileContact?.openId?.slice(-8)}
          </>
        }
        open={!!profileContact}
        confirmLoading={updateProfile.isPending}
        onCancel={() => setProfileContact(null)}
        destroyOnClose
        footer={[
          <Button key="cancel" onClick={() => setProfileContact(null)}>
            关闭
          </Button>,
          <Button
            key="regenerate"
            loading={updateProfile.isPending}
            onClick={() =>
              updateProfile.mutate({ contactId: profileContact!.id, regenerate: true })
            }
          >
            AI 重新生成
          </Button>,
          ...(profileLocked
            ? [
                <Button
                  key="unlock"
                  loading={updateProfile.isPending}
                  onClick={() =>
                    updateProfile.mutate({ contactId: profileContact!.id, lock: false })
                  }
                >
                  解锁
                </Button>,
              ]
            : []),
          <Button
            key="saveLock"
            loading={updateProfile.isPending}
            onClick={() =>
              updateProfile.mutate({
                contactId: profileContact!.id,
                profileSummary,
                lock: true,
              })
            }
          >
            保存并锁定
          </Button>,
          <Button
            key="save"
            type="primary"
            loading={updateProfile.isPending}
            onClick={() => updateProfile.mutate({ contactId: profileContact!.id, profileSummary })}
          >
            保存
          </Button>,
        ]}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="画像随客户行为自动更新（客服消息/订单/粘贴对话）；手动编辑后建议锁定，防止被自动覆盖"
        />
        {profileLocked && (
          <div style={{ marginBottom: 8 }}>
            <Tag color="green">已锁定 · 自动更新跳过</Tag>
          </div>
        )}
        {profileContact?.profileUpdatedAt && (
          <div style={{ marginBottom: 8, color: '#8a9099', fontSize: 12 }}>
            最近生成：{new Date(profileContact.profileUpdatedAt).toLocaleString('zh-CN')}
          </div>
        )}
        <Input.TextArea
          rows={8}
          maxLength={2000}
          showCount
          placeholder="暂无画像：客户产生客服消息/订单/粘贴对话后自动生成，或点「AI 重新生成」"
          value={profileSummary}
          onChange={(e) => setProfileSummary(e.target.value)}
        />
      </Modal>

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

      <Modal
        title={
          <>
            <UserSwitchOutlined /> 调整归属 ·{' '}
            {ownerContact?.nickname || ownerContact?.openId?.slice(-8)}
          </>
        }
        open={!!ownerContact}
        confirmLoading={updateOwner.isPending}
        onOk={() => {
          updateOwner.mutate({
            id: ownerContact!.id,
            data: { ownerEmployeeId: ownerEmployeeId ?? null },
          });
        }}
        onCancel={() => setOwnerContact(null)}
        destroyOnClose
      >
        <Select
          style={{ width: '100%' }}
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="选择归属销售（清空 = 无主，任务全员可见）"
          value={ownerEmployeeId}
          onChange={(v) => setOwnerEmployeeId(v)}
          options={(employeeQuery.data?.items ?? []).map((e) => ({
            label: e.name,
            value: e.id,
          }))}
        />
      </Modal>
    </div>
  );
};
