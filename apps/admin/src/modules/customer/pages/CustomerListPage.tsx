import { useState } from 'react';
import { useInvalidate } from '@refinedev/core';
import { Modal, Select, Space, Typography, App as AntApp, Button, Tag, Alert, Tooltip } from 'antd';
import { TagsOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '../../../shared/components';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useTrpcQuery, useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';
import { MergeStatusTag } from '../components/MergeStatusTag';

/** OneID 归并率报表（oneid.stats，unionid + 手机号双通道覆盖水位） */
interface OneidStats {
  totalContacts: number;
  contactsMerged: number;
  mergeRate: number;
  contacts: { withUnionid: number; withPhone: number };
  users: { total: number; withPhone: number; withUnionid: number };
}

/** 聚合客户行：Contact LEFT JOIN User ∪ 纯小程序 User（customer.list） */
interface CustomerRow extends Record<string, unknown> {
  id: string;
  contactId: string | null;
  userId: string | null;
  mergeStatus: 'MERGED' | 'CONTACT_ONLY' | 'USER_ONLY';
  nickname?: string | null;
  avatarUrl?: string | null;
  phone?: string | null;
  paidAmountFen?: number | null;
  pointsBalance?: number | null;
  totalPaidFen?: number | null;
  ownerName?: string | null;
  ownerEmployeeId?: string | null;
  /** 专属美容师：ACTIVE 渠道绑定 storeStaffId 非空（企微加好友写入） */
  hasAdvisor?: boolean;
  advisorStaffId?: string | null;
  advisorStaffName?: string | null;
  advisorStoreId?: string | null;
  advisorStoreName?: string | null;
  advisorWecomPaired?: boolean | null;
  lastActiveAt?: string | null;
  createdAt?: string | null;
  profileSummary?: string | null;
  profileUpdatedAt?: string | null;
  tags?: unknown;
  metadata?: { profileLockedAt?: string } | null;
}

/** Contact.tags Json 条目（与后端 ContactTagItem 对齐） */
interface ContactTagItem {
  name: string;
  source: string;
}

const parseTags = (tags: unknown): ContactTagItem[] =>
  Array.isArray(tags) ? (tags as ContactTagItem[]).filter((t) => t?.name) : [];

/** 列表展示用：同名去重后的标签名（同客户可能存在多来源同名条目） */
const rowTagNames = (record: CustomerRow): string[] => [
  ...new Set(parseTags(record.tags).map((t) => t.name)),
];

interface EmployeeOption {
  id: string;
  name: string;
  isActive?: boolean;
}

/** 行显示名：昵称优先，缺失回退 userId / contactId 尾 8 位 */
const rowDisplayName = (record: CustomerRow) =>
  record.nickname || record.userId?.slice(-8) || record.contactId?.slice(-8) || '-';

export const CustomerListPage = () => {
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const refetchList = () => invalidate({ resource: 'customer', invalidates: ['list'] });

  // —— OneID 归并率（只读水位）——
  const oneidStatsQuery = useTrpcQuery<OneidStats>('oneid.stats', {});

  // —— 手动打标（联想自受控词表 ACTIVE 词；新词服务端 ensureActive 自动收录）——
  const [taggingContact, setTaggingContact] = useState<CustomerRow | null>(null);
  const [tagNames, setTagNames] = useState<string[]>([]);
  const tagOptionsQuery = useTrpcQuery<{ items: { name: string }[] }>('tagDef.getMany', {
    pageSize: 200,
    filter: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
  });
  const addTags = useTrpcMutation<{ added: number }>('contactTag.addTags', {
    onSuccess: (data) => {
      message.success(
        `已为「${taggingContact ? rowDisplayName(taggingContact) : ''}」打上 ${data.added} 个标签`,
      );
      setTaggingContact(null);
      setTagNames([]);
      refetchList();
    },
  });
  // 仅 MANUAL 来源标签可移除（渠道/行为标签由系统维护）；同步更新 Modal 内展示的行快照
  const removeTag = useTrpcMutation<{ removed: number }>('contactTag.removeTag', {
    onSuccess: (_data, variables) => {
      const v = variables as { contactId: string; name: string };
      message.success(`已移除标签「${v.name}」`);
      setTaggingContact((prev) =>
        prev && prev.contactId === v.contactId
          ? {
              ...prev,
              tags: parseTags(prev.tags).filter(
                (t) => !(t.name === v.name && t.source === 'MANUAL'),
              ),
            }
          : prev,
      );
      refetchList();
    },
  });

  // —— 归属销售（员工跟进任务派单依据）——
  const [ownerContact, setOwnerContact] = useState<CustomerRow | null>(null);
  const [ownerEmployeeId, setOwnerEmployeeId] = useState<string | undefined>(undefined);
  const employeeQuery = useTrpcQuery<{ items: EmployeeOption[] }>('employee.getMany', {
    pageSize: 100,
  });
  const updateOwner = useTrpcMutation('wechatKf.contact.update', {
    onSuccess: () => {
      message.success('归属销售已更新');
      setOwnerContact(null);
      refetchList();
    },
  });

  const columns = [
    {
      title: '客户昵称',
      dataIndex: 'nickname',
      width: 160,
      render: (_: string, record: CustomerRow) => (
        <Link to={`/customers/${record.id}`} style={{ fontWeight: 500 }}>
          {rowDisplayName(record)}
        </Link>
      ),
    },
    {
      title: '标签',
      dataIndex: 'tags',
      width: 220,
      render: (_: unknown, record: CustomerRow) => {
        const names = rowTagNames(record);
        if (names.length === 0) return '-';
        const shown = names.slice(0, 3);
        const rest = names.slice(3);
        return (
          <>
            {shown.map((name) => (
              <Tag key={name} style={{ marginInlineEnd: 4, marginBottom: 2 }}>
                {name}
              </Tag>
            ))}
            {rest.length > 0 && (
              <Tooltip title={rest.join('、')}>
                <Tag style={{ marginInlineEnd: 4, marginBottom: 2 }}>+{rest.length}</Tag>
              </Tooltip>
            )}
          </>
        );
      },
    },
    {
      title: '手机号',
      dataIndex: 'phone',
      width: 130,
      render: (phone: string) => phone || '-',
    },
    {
      title: '归并状态',
      dataIndex: 'mergeStatus',
      width: 100,
      render: (status: string) => <MergeStatusTag status={status} />,
    },
    {
      title: (
        <Tooltip title="后台员工跟进任务（回访、复购提醒）的自动派单依据">
          <span>归属销售（任务派单）</span>
        </Tooltip>
      ),
      dataIndex: 'ownerName',
      width: 150,
      render: (name: string) => name || '无主',
    },
    {
      title: (
        <Tooltip title="客户在企微端实际添加好友的门店服务顾问">
          <span>专属美容师（已加企微）</span>
        </Tooltip>
      ),
      key: 'advisor',
      width: 185,
      render: (_: unknown, record: CustomerRow) => {
        if (!record.hasAdvisor || !record.advisorStaffName) return '-';
        return (
          <Space direction="vertical" size={0}>
            <Space size={4}>
              <span>{record.advisorStaffName}</span>
              {record.advisorWecomPaired === false && (
                <Tooltip title="该美容师尚未在「渠道组织与人员」中配对企微成员">
                  <Tag color="warning">未配对企微成员</Tag>
                </Tooltip>
              )}
            </Space>
            {record.advisorStoreName && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {record.advisorStoreName}
              </Typography.Text>
            )}
          </Space>
        );
      },
    },
    {
      title: '积分',
      dataIndex: 'pointsBalance',
      width: 90,
      render: (points: number | null) => points ?? '-',
    },
    {
      title: '累计消费',
      key: 'paidTotal',
      width: 110,
      render: (_: unknown, record: CustomerRow) => {
        // 双口径不混用：有小程序账号用 User.totalPaidFen，否则回退企微侧 Contact.paidAmountFen
        const fen = record.totalPaidFen ?? record.paidAmountFen;
        return fen != null ? `¥${(fen / 100).toFixed(2)}` : '-';
      },
    },
    {
      title: '最近活跃',
      dataIndex: 'lastActiveAt',
      width: 170,
      render: (date: string) => (date ? new Date(date).toLocaleString('zh-CN') : '-'),
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      width: 170,
      render: (date: string) => (date ? new Date(date).toLocaleString('zh-CN') : '-'),
    },
  ];

  return (
    <>
      <StandardListPage<CustomerRow>
        resource="customer"
        title="客户管理"
        hideCreateButton
        meta={{ method: 'list' }}
        searchFields={[{ field: 'keyword', placeholder: '搜索昵称、手机号、unionid、openId' }]}
        filterFields={[
          {
            field: 'mergeStatus',
            type: 'select',
            placeholder: '归并状态',
            options: [
              { value: 'MERGED', label: '已归并' },
              { value: 'CONTACT_ONLY', label: '仅企微' },
              { value: 'USER_ONLY', label: '仅小程序' },
            ],
          },
          {
            field: 'ownerId',
            type: 'select',
            placeholder: '归属销售',
            resource: 'employee',
          },
        ]}
        renderHeader={() => (
          <>
            <PageHeader
              title="客户管理"
              subtitle="统一聚合微信客服、企微好友与小程序用户，点击客户昵称或「详情」查看客户 360 档案"
            />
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
                    。如需回填历史存量客户归并，请联系系统管理员在后台运维执行。
                  </span>
                }
              />
            )}
          </>
        )}
        columns={columns}
        renderRowActions={(record) => (
          <Space size={8} wrap>
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 0 }}
              onClick={() => navigate(`/customers/${record.id}`)}
            >
              详情
            </Button>
            {record.contactId && (
              <>
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 0 }}
                  onClick={() => navigate(`/kf/sessions?contactId=${record.contactId}`)}
                >
                  会话
                </Button>
                <PermissionGuard permission="contacttag:write">
                  <Button
                    type="link"
                    size="small"
                    style={{ paddingInline: 0 }}
                    onClick={() => {
                      setTaggingContact(record);
                      setTagNames([]);
                    }}
                  >
                    打标签
                  </Button>
                  <Button
                    type="link"
                    size="small"
                    style={{ paddingInline: 0 }}
                    onClick={() => {
                      setOwnerContact(record);
                      setOwnerEmployeeId(record.ownerEmployeeId ?? undefined);
                    }}
                  >
                    调整归属
                  </Button>
                </PermissionGuard>
              </>
            )}
          </Space>
        )}
      />

      <Modal
        title={
          <>
            <TagsOutlined /> 打标签 · {taggingContact ? rowDisplayName(taggingContact) : ''}
          </>
        }
        open={!!taggingContact}
        confirmLoading={addTags.isPending}
        onOk={() => {
          if (tagNames.length === 0) {
            message.warning('请至少输入或选择一个标签');
            return;
          }
          addTags.mutate({ contactId: taggingContact!.contactId!, names: tagNames });
        }}
        onCancel={() => setTaggingContact(null)}
        destroyOnClose
      >
        <div style={{ marginBottom: 12 }}>
          <div style={{ marginBottom: 6, color: '#8a9099', fontSize: 12 }}>当前标签：</div>
          {parseTags(taggingContact?.tags).length === 0 ? (
            <span style={{ color: '#8a9099' }}>暂无标签</span>
          ) : (
            parseTags(taggingContact?.tags).map((t) => (
              <Tooltip key={`${t.name}-${t.source}`} title={`来源：${t.source}`}>
                <Tag
                  closable={t.source === 'MANUAL'}
                  onClose={(e) => {
                    e.preventDefault();
                    removeTag.mutate({ contactId: taggingContact!.contactId!, name: t.name });
                  }}
                >
                  {t.name}
                </Tag>
              </Tooltip>
            ))
          )}
        </div>
        <Select
          mode="tags"
          style={{ width: '100%' }}
          placeholder="从词表选择或输入新词（新词将自动收录进词表）"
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
            <UserSwitchOutlined /> 调整归属 · {ownerContact ? rowDisplayName(ownerContact) : ''}
          </>
        }
        open={!!ownerContact}
        confirmLoading={updateOwner.isPending}
        onOk={() => {
          updateOwner.mutate({
            id: ownerContact!.contactId!,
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
    </>
  );
};
