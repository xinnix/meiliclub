import { useMemo, useState } from 'react';
import { Button, Form, Input, Modal, Popconfirm, Select, Tag, Tooltip, message } from 'antd';
import { LockFilled, LockOutlined, PlusOutlined, UnlockOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useSearchParams } from 'react-router-dom';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { useTrpcMutation, useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';

/**
 * 客户结构化记忆（ContactMemory，vision §8）：列表 + 待审队列 + 行级查改删锁。
 * 提取由画像引擎自动写入；本页负责人工修正（编辑自动上锁，免疫 LLM 合并）。
 */

// ─── 常量（与 Prisma ContactMemoryType/Status 枚举对齐） ─────────

const TYPE_META: Record<string, { label: string; color: string }> = {
  PREFERENCE: { label: '偏好', color: 'blue' },
  TABOO: { label: '禁忌', color: 'red' },
  CYCLE: { label: '周期', color: 'cyan' },
  HISTORY: { label: '历史', color: 'default' },
  CONTEXT: { label: '场景', color: 'purple' },
  AUTHORIZATION: { label: '授权', color: 'green' },
};

const STATUS_META: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: '生效中', color: 'success' },
  NEEDS_REVIEW: { label: '待确认', color: 'warning' },
  SUPERSEDED: { label: '已废弃', color: 'default' },
  RETIRED: { label: '已删除', color: 'default' },
};

const SOURCE_LABEL: Record<string, string> = {
  profile_run: 'AI 提取',
  manual: '手工',
  admin: '后台',
  sidebar: '侧边栏',
};

interface MemoryRecord {
  id: string;
  contactId: string;
  type: string;
  subject: string;
  content: string;
  confidence: number;
  status: string;
  note?: string | null;
  sourceType: string;
  sourceExcerpt?: string | null;
  lockedAt?: string | null;
  updatedAt: string;
  contact?: { id: string; nickname?: string | null } | null;
  [key: string]: unknown; // StandardListPage 泛型约束 Record<string, unknown>
}

// ─── 编辑/新建 Modal ─────────────────────────────────────────────

function MemoryEditModal({
  open,
  record,
  presetContactId,
  onClose,
  onSaved,
}: {
  open: boolean;
  record: MemoryRecord | null; // null = 新建
  presetContactId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form] = Form.useForm();
  const save = useTrpcMutation<MemoryRecord>('wechatKf.contactMemory.save', {
    onSuccess: () => {
      message.success(record ? '记忆已更新（已自动上锁）' : '记忆已创建（已自动上锁）');
      onSaved();
      onClose();
    },
  });

  // 新建时选客户：拉最近活跃客户本地过滤（量级场景足够；跨页搜索后续按需换后端搜索）
  const contacts = useTrpcQuery<{
    items: { id: string; nickname?: string | null; openId: string }[];
  }>(
    'wechatKf.contact.getMany',
    open && !record && !presetContactId
      ? { limit: 100, orderBy: { lastActiveAt: 'desc' } }
      : undefined,
    { enabled: open && !record && !presetContactId },
  );

  const initialValues = useMemo(
    () =>
      record
        ? { type: record.type, subject: record.subject, content: record.content }
        : { type: 'PREFERENCE', contactId: presetContactId ?? undefined },
    [record, presetContactId],
  );

  return (
    <Modal
      title={record ? '编辑记忆' : '新建记忆'}
      open={open}
      onCancel={onClose}
      confirmLoading={save.isPending}
      onOk={() =>
        form.validateFields().then((values) =>
          save.mutate({
            contactId: record?.contactId ?? values.contactId,
            id: record?.id,
            type: values.type,
            subject: values.subject,
            content: values.content,
          }),
        )
      }
    >
      <Form form={form} layout="vertical" initialValues={initialValues} preserve={false}>
        {!record && !presetContactId && (
          <Form.Item
            name="contactId"
            label="客户"
            rules={[{ required: true, message: '请选择客户' }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="选择客户"
              options={(contacts.data?.items ?? []).map((c) => ({
                value: c.id,
                label: c.nickname || c.openId,
              }))}
            />
          </Form.Item>
        )}
        <Form.Item name="type" label="类型" rules={[{ required: true }]}>
          <Select
            options={Object.entries(TYPE_META).map(([value, m]) => ({ value, label: m.label }))}
          />
        </Form.Item>
        <Form.Item
          name="subject"
          label="主题词"
          rules={[{ required: true, message: '2-12 字主题词（同主题更新沿用原词）' }]}
        >
          <Input maxLength={12} placeholder="如：过敏原 / 香型偏好 / 复购周期" />
        </Form.Item>
        <Form.Item name="content" label="内容" rules={[{ required: true, message: '一句话结论' }]}>
          <Input.TextArea
            rows={3}
            maxLength={200}
            showCount
            placeholder="如：对山椒素过敏，外用含辣产品会红肿"
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

// ─── 列表页 ──────────────────────────────────────────────────────

export function ContactMemoryListPage() {
  const [searchParams] = useSearchParams();
  const presetContactId = searchParams.get('contactId');
  const presetStatus = searchParams.get('status');

  const [editing, setEditing] = useState<MemoryRecord | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const confirm = useTrpcMutation('wechatKf.contactMemory.confirm');
  const setLock = useTrpcMutation('wechatKf.contactMemory.setLock');
  const remove = useTrpcMutation('wechatKf.contactMemory.remove', {
    onSuccess: () => message.success('已删除（软墓碑保留审计）'),
  });
  const invalidate = useInvalidate();
  const refetchAll = () =>
    invalidate({ resource: 'wechatKf.contactMemory', invalidates: ['list'] });

  const columns: ColumnType<MemoryRecord>[] = [
    {
      title: '客户',
      dataIndex: ['contact', 'nickname'],
      width: 130,
      ellipsis: true,
      render: (_: unknown, record) => record.contact?.nickname || record.contactId.slice(-8),
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 80,
      render: (val: string) => (
        <Tag color={TYPE_META[val]?.color}>{TYPE_META[val]?.label ?? val}</Tag>
      ),
    },
    {
      title: '主题',
      dataIndex: 'subject',
      width: 110,
      ellipsis: true,
    },
    {
      title: '内容',
      dataIndex: 'content',
      ellipsis: true,
      render: (val: string, record) => (
        <Tooltip title={record.sourceExcerpt ? `素材摘录：${record.sourceExcerpt}` : val}>
          <span>
            {val}
            {record.status === 'NEEDS_REVIEW' && (
              <Tag color="warning" style={{ marginLeft: 6 }}>
                待确认
              </Tag>
            )}
          </span>
        </Tooltip>
      ),
    },
    {
      title: '置信度',
      dataIndex: 'confidence',
      width: 80,
      render: (val: number) => val.toFixed(2),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (val: string) => (
        <Tag color={STATUS_META[val]?.color}>{STATUS_META[val]?.label ?? val}</Tag>
      ),
    },
    {
      title: '来源',
      dataIndex: 'sourceType',
      width: 90,
      render: (val: string) => SOURCE_LABEL[val] ?? val,
    },
    {
      title: '锁定',
      dataIndex: 'lockedAt',
      width: 70,
      render: (val?: string | null) => (val ? <LockFilled style={{ color: '#faad14' }} /> : '—'),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      width: 165,
      render: (val: string) => new Date(val).toLocaleString(),
    },
  ];

  return (
    <>
      <StandardListPage<MemoryRecord>
        resource="wechatKf.contactMemory"
        title={presetStatus === 'NEEDS_REVIEW' ? '客户记忆 · 待确认队列' : '客户记忆'}
        columns={columns}
        meta={{ include: { contact: { select: { id: true, nickname: true } } } }}
        defaultFilters={{
          ...(presetContactId ? { contactId: presetContactId } : {}),
          ...(presetStatus ? { status: presetStatus } : {}),
        }}
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '状态',
            options: Object.entries(STATUS_META).map(([value, m]) => ({ value, label: m.label })),
          },
          {
            field: 'type',
            type: 'select',
            placeholder: '类型',
            options: Object.entries(TYPE_META).map(([value, m]) => ({ value, label: m.label })),
          },
        ]}
        specialActions={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
          >
            新建记忆
          </Button>
        }
        renderRowActions={(record) => (
          <>
            {record.status === 'NEEDS_REVIEW' && (
              <Button
                size="small"
                type="link"
                loading={confirm.isPending}
                onClick={() => confirm.mutate({ id: record.id }, { onSuccess: refetchAll })}
              >
                确认
              </Button>
            )}
            <Button
              size="small"
              type="link"
              onClick={() => {
                setEditing(record);
                setModalOpen(true);
              }}
            >
              编辑
            </Button>
            <Button
              size="small"
              type="link"
              icon={record.lockedAt ? <UnlockOutlined /> : <LockOutlined />}
              title={record.lockedAt ? '解锁（重新交还 AI 自动更新）' : '锁定（免疫 AI 覆盖）'}
              onClick={() =>
                setLock.mutate({ id: record.id, lock: !record.lockedAt }, { onSuccess: refetchAll })
              }
            />
            <Popconfirm
              title="删除这条记忆？"
              description="软删除：保留审计记录，不再注入"
              onConfirm={() => remove.mutate({ id: record.id }, { onSuccess: refetchAll })}
            >
              <Button size="small" type="link" danger>
                删除
              </Button>
            </Popconfirm>
          </>
        )}
      />
      <MemoryEditModal
        open={modalOpen}
        record={editing}
        presetContactId={presetContactId}
        onClose={() => setModalOpen(false)}
        onSaved={refetchAll}
      />
    </>
  );
}
