import { useState } from 'react';
import { App as AntApp, Image, Modal, Popconfirm, Space, Tag, Typography } from 'antd';
import { QrcodeOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate, useList } from '@refinedev/core';
import { WELCOME_CARD_KIND_META } from '@meiliclub/shared';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { LiveCodeForm } from './components/LiveCodeForm';
import { WelcomeDefaultCardSetting } from './components/WelcomeDefaultCardSetting';

interface LiveCodeRecord {
  id: string;
  name: string;
  state: string;
  contactWayConfigId: string;
  qrUrl?: string | null;
  memberUserids: string[];
  autoTags: { name: string; tagId?: string }[];
  welcomeStrategyId?: string | null;
  welcomeCard?: { kind: string; productId?: string; title?: string } | null;
  welcomeStrategy?: {
    name: string;
    action: string;
    couponTemplate?: { name: string; product?: { name: string } } | null;
  } | null;
  status: 'ACTIVE' | 'DISABLED';
  addedCount?: number;
  updatedAt: string;
  [key: string]: unknown;
}

/** 欢迎卡型标签色（NONE/沿用 → default） */
const WELCOME_KIND_COLORS: Record<string, string> = {
  COUPON: 'gold',
  PRODUCT: 'blue',
  SKIN: 'purple',
};

const STATUS_OPTIONS = [
  { label: '启用', value: 'ACTIVE' },
  { label: '停用', value: 'DISABLED' },
];

export function LiveCodeListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [qrRecord, setQrRecord] = useState<LiveCodeRecord | null>(null);

  // wecomUserid → 姓名 映射（接待成员列展示用）
  const { result: employeeResult } = useList({
    resource: 'employee',
    pagination: { pageSize: 100 },
  });
  const memberName = new Map<string, string>(
    (employeeResult?.data ?? []).map((e) => [e.wecomUserid, e.name]),
  );

  async function handleSetStatus(record: LiveCodeRecord, status: 'ACTIVE' | 'DISABLED') {
    try {
      const trpcClient = getTrpcClient();
      await trpcClient.liveCode.setStatus.mutate({ id: record.id, status });
      message.success(
        status === 'DISABLED' ? '已停用，扫码无法再添加' : '已启用，二维码已重新生成',
      );
      invalidate({ resource: 'liveCode', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    }
  }

  const columns: ColumnType<LiveCodeRecord>[] = [
    { title: '名称', dataIndex: 'name', key: 'name', width: 160, ellipsis: true },
    {
      title: 'state',
      dataIndex: 'state',
      key: 'state',
      width: 120,
      render: (v: string) => (
        <Typography.Text code copyable={{ tooltips: ['复制', '已复制'] }}>
          {v}
        </Typography.Text>
      ),
    },
    {
      title: '接待成员',
      dataIndex: 'memberUserids',
      key: 'memberUserids',
      width: 160,
      ellipsis: true,
      render: (ids: string[]) =>
        (ids ?? []).map((id) => memberName.get(id) ?? id).join('、') || '-',
    },
    {
      title: '自动标签',
      dataIndex: 'autoTags',
      key: 'autoTags',
      width: 160,
      render: (tags: LiveCodeRecord['autoTags']) =>
        (tags ?? []).length > 0 ? (
          <Space size={4} wrap>
            {tags.map((t) => (
              <Tag key={t.name} color="orange">
                {t.name}
              </Tag>
            ))}
          </Space>
        ) : (
          '-'
        ),
    },
    {
      title: '欢迎卡型',
      dataIndex: 'welcomeCard',
      key: 'welcomeCard',
      width: 140,
      ellipsis: true,
      render: (_, record: LiveCodeRecord) => {
        const kind = record.welcomeCard?.kind;
        // 未配置沿用现状口径：有绑定策略 → 券卡，无 → 纯文本
        const label = kind
          ? (WELCOME_CARD_KIND_META[kind]?.label ?? kind)
          : record.welcomeStrategyId
            ? '券卡·沿用'
            : '纯文本·沿用';
        const tip =
          record.welcomeStrategy?.name ?? (record.welcomeStrategyId ? '策略已解绑' : undefined);
        return (
          <Tag color={kind ? (WELCOME_KIND_COLORS[kind] ?? 'default') : 'default'} title={tip}>
            {label}
          </Tag>
        );
      },
    },
    {
      title: '添加人数',
      dataIndex: 'addedCount',
      key: 'addedCount',
      width: 90,
      render: (v: number | undefined) => v ?? '-',
    },
    {
      title: '二维码',
      dataIndex: 'qrUrl',
      key: 'qrUrl',
      width: 90,
      render: (val: string | null | undefined, record) =>
        val ? <Image width={40} src={val} alt={`${record.name} 二维码`} /> : <Tag>待生成</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 80,
      render: (s: LiveCodeRecord['status']) =>
        s === 'ACTIVE' ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <>
      <WelcomeDefaultCardSetting />
      <StandardListPage<LiveCodeRecord>
        resource="liveCode"
        title="企微活码"
        columns={columns}
        formComponent={LiveCodeForm}
        formWidth={640}
        showDefaultRowActions
        searchFields={[{ field: 'search', placeholder: '搜索名称 / state' }]}
        filterFields={[
          { field: 'status', type: 'select', options: STATUS_OPTIONS, placeholder: '状态' },
        ]}
        permissions={{
          create: 'livecode:create',
          update: 'livecode:update',
          delete: 'livecode:delete',
        }}
        renderRowActions={(record) => (
          <Space size={8}>
            <a onClick={() => setQrRecord(record)}>
              <QrcodeOutlined /> 二维码
            </a>
            {record.status === 'ACTIVE' ? (
              <Popconfirm
                title="停用后扫码无法再添加好友，确定停用？"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleSetStatus(record, 'DISABLED')}
              >
                <a type="danger" style={{ color: '#cf1322' }}>
                  停用
                </a>
              </Popconfirm>
            ) : (
              <Popconfirm
                title="启用将重新生成二维码（旧码作废），确定启用？"
                onConfirm={() => handleSetStatus(record, 'ACTIVE')}
              >
                <a style={{ color: '#389e0d' }}>启用</a>
              </Popconfirm>
            )}
          </Space>
        )}
      />

      <Modal
        title={`企微活码二维码 · ${qrRecord?.name ?? ''}`}
        open={!!qrRecord}
        onCancel={() => setQrRecord(null)}
        footer={null}
        width={360}
        centered
      >
        {qrRecord?.qrUrl ? (
          <div style={{ textAlign: 'center' }}>
            <img src={qrRecord.qrUrl} alt="企微联系我二维码" style={{ width: '100%' }} />
            <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
              投放于包裹卡 / 门店 / 广告等物料，客户扫码添加后按 state「{qrRecord.state}
              」归因并自动打标签。
            </Typography.Paragraph>
          </div>
        ) : (
          <Typography.Paragraph type="secondary" style={{ textAlign: 'center', padding: 24 }}>
            二维码待生成：企微凭证未配置时仅保存记录，配置后编辑或启停用即可生成。
          </Typography.Paragraph>
        )}
      </Modal>
    </>
  );
}
