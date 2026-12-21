import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Input,
  Modal,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useList } from '@refinedev/core';
import { WELCOME_CARD_KIND_META, type WelcomeCardConfig } from '@meiliclub/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { WelcomeCardValueInput } from './components/WelcomeCardValueInput';

interface LiveCodeRecord {
  id: string;
  name: string;
  state: string;
  status: 'ACTIVE' | 'DISABLED';
  welcomeCard: WelcomeCardConfig | null;
}

interface WelcomeProfileSummary {
  enabled?: boolean;
  llmModel?: string | null;
  fallbackText?: string | null;
  llmConfig?: { name?: string } | null;
}

const WELCOME_KIND_COLORS: Record<string, string> = {
  COUPON: 'gold',
  PRODUCT: 'blue',
  SKIN: 'purple',
};

function validateWelcomeCard(card: WelcomeCardConfig): string | null {
  if (card.kind === 'PRODUCT' && !card.productId) return '商品卡必须选择商品';
  if (card.kind === 'COUPON' && !card.couponTemplateId) return '券卡必须选择兑换卡模板';
  return null;
}

/**
 * 加好友欢迎语配置单一入口：
 * 1. 欢迎语文案（只读摘要 + 跳转 /agent-profiles 的 welcome_msg 场景）
 * 2. 默认欢迎礼（直加客户/无活码归因，WELCOME_DEFAULT_CARD + 测肤封面）
 * 3. 按活码覆盖（扫码客户，LiveCode.welcomeCard；null=跟随默认）
 */
export function WelcomeSettingsPage() {
  const { message } = AntApp.useApp();

  // ─── 欢迎语文案摘要（welcome_msg 场景）───
  const { result: profileResult } = useList({
    resource: 'agentProfile',
    pagination: { pageSize: 10 },
    filters: [{ field: 'sceneKey', operator: 'eq', value: 'welcome_msg' }],
  });
  const welcomeProfile = useMemo(
    () => ((profileResult?.data ?? []) as unknown as WelcomeProfileSummary[])[0],
    [profileResult?.data],
  );

  // ─── 券模板名映射（列表展示用）───
  const { result: templateResult } = useList({
    resource: 'coupon.template',
    pagination: { pageSize: 200 },
  });
  const templateNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of (templateResult?.data ?? []) as unknown as { id: string; name: string }[]) {
      map.set(t.id, t.name);
    }
    return map;
  }, [templateResult?.data]);

  // ─── 全局默认欢迎礼 ───
  const [card, setCard] = useState<WelcomeCardConfig | null>(null);
  const [skinCoverUrl, setSkinCoverUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getTrpcClient()
      .liveCode.getWelcomeDefault.query()
      .then((res: { card: WelcomeCardConfig | null; skinCoverUrl: string | null }) => {
        setCard(res.card ?? null);
        setSkinCoverUrl(res.skinCoverUrl ?? '');
      })
      .catch(() => message.error('默认欢迎礼读取失败'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSaveDefault() {
    if (card) {
      const err = validateWelcomeCard(card);
      if (err) {
        message.error(err);
        return;
      }
    }
    setSaving(true);
    try {
      await getTrpcClient().liveCode.saveWelcomeDefault.mutate({
        card,
        skinCoverUrl: skinCoverUrl.trim() || null,
      });
      message.success('已保存，加好友欢迎语实时生效');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  // ─── 按活码覆盖 ───
  const [liveCodes, setLiveCodes] = useState<LiveCodeRecord[]>([]);
  const [liveCodesLoading, setLiveCodesLoading] = useState(true);
  const [editing, setEditing] = useState<LiveCodeRecord | null>(null);
  const [editCard, setEditCard] = useState<WelcomeCardConfig | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  async function loadLiveCodes() {
    setLiveCodesLoading(true);
    try {
      const res = await getTrpcClient().liveCode.getMany.query({ page: 1, limit: 100 });
      setLiveCodes(((res as { items?: LiveCodeRecord[] })?.items ?? []) as LiveCodeRecord[]);
    } catch {
      message.error('活码列表读取失败');
    } finally {
      setLiveCodesLoading(false);
    }
  }

  useEffect(() => {
    loadLiveCodes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openEdit(record: LiveCodeRecord) {
    setEditing(record);
    setEditCard(record.welcomeCard ?? null);
  }

  async function handleSaveOverride() {
    if (!editing) return;
    if (editCard) {
      const err = validateWelcomeCard(editCard);
      if (err) {
        message.error(err);
        return;
      }
    }
    setSavingEdit(true);
    try {
      await getTrpcClient().liveCode.update.mutate({
        id: editing.id,
        data: { welcomeCard: editCard },
      });
      message.success('已保存，该活码加好友欢迎语实时生效');
      setEditing(null);
      await loadLiveCodes();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingEdit(false);
    }
  }

  const columns: ColumnType<LiveCodeRecord>[] = [
    { title: '活码名称', dataIndex: 'name', key: 'name', width: 200, ellipsis: true },
    {
      title: 'state',
      dataIndex: 'state',
      key: 'state',
      width: 140,
      render: (v: string) => <Typography.Text code>{v}</Typography.Text>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (s: LiveCodeRecord['status']) =>
        s === 'ACTIVE' ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '当前覆盖',
      key: 'welcomeCard',
      render: (_, record) => {
        const c = record.welcomeCard;
        if (!c) return <Tag>跟随默认</Tag>;
        const label = WELCOME_CARD_KIND_META[c.kind]?.label ?? c.kind;
        const templateName = c.couponTemplateId
          ? (templateNameMap.get(c.couponTemplateId) ?? c.couponTemplateId)
          : null;
        return (
          <Space size={6}>
            <Tag color={WELCOME_KIND_COLORS[c.kind] ?? 'default'}>{`自定义：${label}`}</Tag>
            {c.kind === 'COUPON' && templateName && (
              <Typography.Text type="secondary">{templateName}</Typography.Text>
            )}
          </Space>
        );
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 90,
      render: (_, record) => <a onClick={() => openEdit(record)}>编辑</a>,
    },
  ];

  return (
    <div style={{ padding: 24 }}>
      <Typography.Title level={4} style={{ marginTop: 0 }}>
        加好友欢迎语
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        客户加好友后收到的欢迎语文案 +
        小程序卡片（单卡）统一在此配置：扫码客户按活码覆盖（未覆盖跟随默认），直加客户（扫销售名片/搜索添加，无活码归因）走默认欢迎礼。
      </Typography.Paragraph>

      {/* 1. 欢迎语文案（只读摘要） */}
      <Card title="欢迎语文案" size="small" style={{ marginBottom: 16 }}>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            欢迎语文案在智能体配置 → welcome_msg 场景维护（LLM 生成 + 兜底模板）。
          </Typography.Text>
          <Space size={12} wrap>
            <span>
              场景状态：
              {welcomeProfile ? (
                welcomeProfile.enabled ? (
                  <Tag color="success">启用</Tag>
                ) : (
                  <Tag color="default">停用</Tag>
                )
              ) : (
                <Tag>未配置</Tag>
              )}
            </span>
            <span>
              模型：
              {welcomeProfile?.llmModel || welcomeProfile?.llmConfig?.name || '跟随全局'}
            </span>
            <span>
              兜底模板：
              {welcomeProfile?.fallbackText ? (
                <Typography.Text
                  ellipsis
                  style={{ maxWidth: 360 }}
                  title={welcomeProfile.fallbackText}
                >
                  {welcomeProfile.fallbackText}
                </Typography.Text>
              ) : (
                '未配置'
              )}
            </span>
            <Link to="/agent-profiles">去配置</Link>
          </Space>
        </Space>
      </Card>

      {/* 2. 默认欢迎礼 */}
      <Card
        title="默认欢迎礼"
        size="small"
        loading={loading}
        style={{ marginBottom: 16 }}
        extra={
          <Button type="primary" size="small" loading={saving} onClick={handleSaveDefault}>
            保存
          </Button>
        }
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          直加客户（扫销售名片 /
          搜索添加，无活码归因）以及未单独配置的活码，加好友时随欢迎语发送的小程序卡片（单卡）。未配置
          = 纯文本无卡。
        </Typography.Paragraph>
        <div style={{ maxWidth: 420 }}>
          <WelcomeCardValueInput
            value={card}
            onChange={setCard}
            unsetPlaceholder="未配置（纯文本无卡）"
          />
        </div>
        {card?.kind === 'COUPON' && (
          <Alert
            style={{ marginTop: 8 }}
            type="info"
            showIcon
            message="券卡按所选兑换卡模板发放：模板需启用、绑定商品在售且未达发放上限，否则降级纯文本"
          />
        )}
        {card?.kind === 'SKIN' && (
          <Input
            style={{ marginTop: 8, maxWidth: 420 }}
            placeholder="测肤卡封面图 URL（留空用内置默认封面；建议 520×416、≤1MB）"
            value={skinCoverUrl}
            onChange={(e) => setSkinCoverUrl(e.target.value)}
            allowClear
          />
        )}
        {card?.kind === 'PRODUCT' && !card.productId && (
          <Alert
            style={{ marginTop: 8 }}
            type="warning"
            showIcon
            message="商品卡必须选择商品（保存校验存在，发放时校验在售，下架自动降级纯文本）"
          />
        )}
      </Card>

      {/* 3. 按活码覆盖 */}
      <Card
        title="按活码覆盖"
        size="small"
        extra={
          <Typography.Text type="secondary">
            券模板管理见 <Link to="/coupon-templates">卡模板</Link>
          </Typography.Text>
        }
      >
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message="扫码客户按活码当前覆盖的卡型发送；未配置 = 跟随默认欢迎礼。清空覆盖即恢复跟随默认。"
        />
        <Table<LiveCodeRecord>
          rowKey="id"
          size="small"
          loading={liveCodesLoading}
          columns={columns}
          dataSource={liveCodes}
          pagination={false}
        />
      </Card>

      <Modal
        open={Boolean(editing)}
        title={editing ? `编辑活码欢迎语 - ${editing.name}` : '编辑活码欢迎语'}
        onCancel={() => setEditing(null)}
        onOk={handleSaveOverride}
        okText="保存"
        confirmLoading={savingEdit}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          仅影响该活码扫码添加的客户；清空 = 跟随默认欢迎礼。
        </Typography.Paragraph>
        <WelcomeCardValueInput
          value={editCard}
          onChange={setEditCard}
          unsetPlaceholder="跟随默认（使用默认欢迎礼）"
        />
        <div style={{ marginTop: 8 }}>
          <Button
            type="link"
            size="small"
            style={{ paddingLeft: 0 }}
            onClick={() => setEditCard(null)}
          >
            清空（跟随默认）
          </Button>
        </div>
        {editCard?.kind === 'PRODUCT' && !editCard.productId && (
          <Alert style={{ marginTop: 8 }} type="warning" showIcon message="商品卡必须选择商品" />
        )}
        {editCard?.kind === 'COUPON' && !editCard.couponTemplateId && (
          <Alert
            style={{ marginTop: 8 }}
            type="warning"
            showIcon
            message="券卡必须选择兑换卡模板"
          />
        )}
      </Modal>
    </div>
  );
}
