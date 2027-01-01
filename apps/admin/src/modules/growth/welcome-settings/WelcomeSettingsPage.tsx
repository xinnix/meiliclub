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
import {
  DEFAULT_WELCOME_TEXT,
  renderWelcomeTemplate,
  WELCOME_CARD_KIND_META,
  WELCOME_MESSAGE_MAX_LENGTH,
  WELCOME_MESSAGE_VARIABLES,
  WELCOME_SCENE_META,
  WELCOME_TEMPLATE_SCENES,
  type WelcomeCardConfig,
  type WelcomeSceneTemplate,
  type WelcomeSceneTemplates,
  type WelcomeTemplateScene,
} from '@meiliclub/shared';
import { useIsEmbedded } from '../../../shared/components';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { WelcomeCardValueInput } from './components/WelcomeCardValueInput';

interface LiveCodeRecord {
  id: string;
  name: string;
  state: string;
  status: 'ACTIVE' | 'DISABLED';
  welcomeCard: WelcomeCardConfig | null;
}

const SAMPLE_WELCOME_VARS: Record<string, string> = Object.fromEntries(
  WELCOME_MESSAGE_VARIABLES.map((v) => [v.key, v.example]),
);

const WELCOME_KIND_COLORS: Record<string, string> = {
  WELCOME_GIFT: 'magenta',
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
 * 1. 欢迎语文案（固定文案模板编辑 + 变量说明 + 渲染预览，不调 LLM）
 * 2. 默认欢迎礼（直加客户/无活码归因，WELCOME_DEFAULT_CARD + 测肤封面）
 * 3. 按活码覆盖（扫码客户，LiveCode.welcomeCard；null=跟随默认）
 */
export function WelcomeSettingsPage() {
  const embedded = useIsEmbedded();
  const { message } = AntApp.useApp();

  // ─── 欢迎语固定文案（SystemSetting WELCOME_MESSAGE_TEXT）───
  const [messageText, setMessageText] = useState('');
  const [defaultText, setDefaultText] = useState(DEFAULT_WELCOME_TEXT);
  const [messageLoading, setMessageLoading] = useState(true);
  const [messageSaving, setMessageSaving] = useState(false);

  useEffect(() => {
    getTrpcClient()
      .liveCode.getWelcomeMessage.query()
      .then((res: { text: string | null; defaultText: string }) => {
        const fallback = res.defaultText || DEFAULT_WELCOME_TEXT;
        setDefaultText(fallback);
        setMessageText(res.text ?? fallback);
      })
      .catch(() => message.error('欢迎语文案读取失败'))
      .finally(() => setMessageLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const welcomePreview = useMemo(() => {
    const template = messageText.trim() || defaultText;
    return renderWelcomeTemplate(template, SAMPLE_WELCOME_VARS);
  }, [messageText, defaultText]);

  async function handleSaveMessage() {
    setMessageSaving(true);
    try {
      const trimmed = messageText.trim();
      await getTrpcClient().liveCode.saveWelcomeMessage.mutate({ text: trimmed || null });
      message.success('欢迎语文案已保存，加好友欢迎语实时生效');
      if (!trimmed) setMessageText(defaultText);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setMessageSaving(false);
    }
  }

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

  // ─── 场景欢迎语模板（SystemSetting WELCOME_SCENE_TEMPLATES）───
  const [sceneTemplates, setSceneTemplates] = useState<WelcomeSceneTemplates>({});
  const [sceneLoading, setSceneLoading] = useState(true);
  const [sceneSaving, setSceneSaving] = useState<Record<string, boolean>>({});

  useEffect(() => {
    getTrpcClient()
      .liveCode.getWelcomeSceneTemplates.query()
      .then((res: { templates?: WelcomeSceneTemplates }) => {
        setSceneTemplates(res?.templates ?? {});
      })
      .catch(() => message.error('场景欢迎语读取失败'))
      .finally(() => setSceneLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateSceneTemplate(scene: WelcomeTemplateScene, patch: Partial<WelcomeSceneTemplate>) {
    setSceneTemplates((prev) => ({
      ...prev,
      [scene]: { ...(prev[scene] ?? {}), ...patch },
    }));
  }

  async function handleSaveScene(scene: WelcomeTemplateScene) {
    const tpl = sceneTemplates[scene] ?? {};
    const nextCard = tpl.card ?? null;
    if (nextCard) {
      const err = validateWelcomeCard(nextCard);
      if (err) {
        message.error(err);
        return;
      }
    }
    const nextTemplates: WelcomeSceneTemplates = {
      ...sceneTemplates,
      [scene]: { text: tpl.text?.trim() || null, card: nextCard },
    };
    setSceneSaving((s) => ({ ...s, [scene]: true }));
    try {
      await getTrpcClient().liveCode.saveWelcomeSceneTemplates.mutate({
        templates: nextTemplates,
      });
      message.success(`${WELCOME_SCENE_META[scene].label}欢迎语已保存，加好友欢迎语实时生效`);
      setSceneTemplates(nextTemplates);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSceneSaving((s) => ({ ...s, [scene]: false }));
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
    <div style={{ padding: embedded ? 0 : 24 }}>
      {!embedded && (
        <Typography.Title level={4} style={{ marginTop: 0 }}>
          加好友欢迎语
        </Typography.Title>
      )}
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        客户加好友后收到的欢迎语文案 +
        小程序卡片（单卡）统一在此配置：扫码客户按活码覆盖（未覆盖跟随默认），直加客户（扫销售名片/搜索添加，无活码归因）走默认欢迎礼。
      </Typography.Paragraph>

      {/* 1. 欢迎语文案（固定文案编辑 + 预览） */}
      <Card
        title="欢迎语文案（固定文案）"
        size="small"
        loading={messageLoading}
        style={{ marginBottom: 16 }}
        extra={
          <Button type="primary" size="small" loading={messageSaving} onClick={handleSaveMessage}>
            保存
          </Button>
        }
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          客户加好友后直接发送下方固定文案（不调用 AI）；支持 {'{{变量}}'}
          替换，留空则使用默认模板。附带小程序卡片时系统会自动追加一句卡片引导语。
        </Typography.Paragraph>
        <Input.TextArea
          rows={4}
          maxLength={WELCOME_MESSAGE_MAX_LENGTH}
          showCount
          value={messageText}
          onChange={(e) => setMessageText(e.target.value)}
          placeholder={defaultText}
        />
        <div style={{ marginTop: 8 }}>
          <Typography.Text type="secondary">可用变量：</Typography.Text>
          <Space size={8} wrap style={{ marginTop: 4 }}>
            {WELCOME_MESSAGE_VARIABLES.map((v) => (
              <Typography.Text key={v.key} code>{`{{${v.key}}}`}</Typography.Text>
            ))}
          </Space>
          <Typography.Paragraph
            type="secondary"
            style={{ marginTop: 4, marginBottom: 8, fontSize: 12 }}
          >
            {WELCOME_MESSAGE_VARIABLES.map(
              (v) => `${v.key}：${v.label}（示例：${v.example}）`,
            ).join('；')}
          </Typography.Paragraph>
        </div>
        <div
          style={{
            background: '#fafafa',
            border: '1px solid #f0f0f0',
            borderRadius: 6,
            padding: 12,
          }}
        >
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            渲染预览（示例数据）
          </Typography.Text>
          <Typography.Paragraph style={{ marginBottom: 0, marginTop: 6, whiteSpace: 'pre-wrap' }}>
            {welcomePreview}
          </Typography.Paragraph>
        </div>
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
        {card?.kind === 'WELCOME_GIFT' && (
          <Alert
            style={{ marginTop: 8 }}
            type="success"
            showIcon
            message={
              <span>
                新人礼卡片将引导新好友进入独立新人礼落地页一键领取多券组合；券包内容请在{' '}
                <Link to="/welcome-gifts">新人礼活动</Link> 管理。
              </span>
            }
          />
        )}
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

      {/* 2.5 场景欢迎语（线上员工个人码 / 线下员工企微名片） */}
      {WELCOME_TEMPLATE_SCENES.map((sceneKey) => {
        const meta = WELCOME_SCENE_META[sceneKey];
        const tpl = sceneTemplates[sceneKey] ?? {};
        const sceneText = tpl.text ?? '';
        const sceneCard = tpl.card ?? null;
        const fallbackTemplate = messageText.trim() || defaultText;
        const previewText = renderWelcomeTemplate(
          sceneText.trim() || fallbackTemplate,
          SAMPLE_WELCOME_VARS,
        );
        return (
          <Card
            key={sceneKey}
            title={`场景欢迎语 · ${meta.label}`}
            size="small"
            loading={sceneLoading}
            style={{ marginBottom: 16 }}
            extra={
              <Button
                type="primary"
                size="small"
                loading={Boolean(sceneSaving[sceneKey])}
                onClick={() => handleSaveScene(sceneKey)}
              >
                保存
              </Button>
            }
          >
            <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
              {meta.description}
              。留空则使用全局默认（文案跟随上方全局欢迎语文案，卡片跟随全局默认欢迎礼）。
            </Typography.Paragraph>
            <Input.TextArea
              rows={3}
              maxLength={WELCOME_MESSAGE_MAX_LENGTH}
              showCount
              value={sceneText}
              onChange={(e) => updateSceneTemplate(sceneKey, { text: e.target.value })}
              placeholder={`留空则使用全局默认：${fallbackTemplate}`}
            />
            <div style={{ marginTop: 8 }}>
              <Typography.Text type="secondary">可用变量：</Typography.Text>
              <Space size={8} wrap style={{ marginTop: 4 }}>
                {WELCOME_MESSAGE_VARIABLES.map((v) => (
                  <Typography.Text key={v.key} code>{`{{${v.key}}}`}</Typography.Text>
                ))}
              </Space>
            </div>
            <div
              style={{
                marginTop: 8,
                background: '#fafafa',
                border: '1px solid #f0f0f0',
                borderRadius: 6,
                padding: 12,
              }}
            >
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                渲染预览（示例数据{sceneText.trim() ? '' : '，当前留空跟随全局默认'}）
              </Typography.Text>
              <Typography.Paragraph
                style={{ marginBottom: 0, marginTop: 6, whiteSpace: 'pre-wrap' }}
              >
                {sceneText.trim() ? previewText : `跟随全局默认：${previewText}`}
              </Typography.Paragraph>
            </div>
            <div style={{ marginTop: 12, maxWidth: 420 }}>
              <WelcomeCardValueInput
                value={sceneCard}
                onChange={(v) => updateSceneTemplate(sceneKey, { card: v })}
                unsetPlaceholder="留空跟随全局默认欢迎礼"
              />
            </div>
            {sceneCard?.kind === 'PRODUCT' && !sceneCard.productId && (
              <Alert
                style={{ marginTop: 8 }}
                type="warning"
                showIcon
                message="商品卡必须选择商品"
              />
            )}
            {sceneCard?.kind === 'COUPON' && !sceneCard.couponTemplateId && (
              <Alert
                style={{ marginTop: 8 }}
                type="warning"
                showIcon
                message="券卡必须选择兑换卡模板"
              />
            )}
            {sceneCard?.kind === 'WELCOME_GIFT' && (
              <Alert
                style={{ marginTop: 8 }}
                type="success"
                showIcon
                message={
                  <span>
                    新人礼卡片为该场景独立发放（不同场景各领各的礼包）；券包内容请在{' '}
                    <Link to="/welcome-gifts">新人礼活动</Link> 管理。
                  </span>
                }
              />
            )}
          </Card>
        );
      })}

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
          message="扫码客户按活码当前覆盖的卡型发送；未配置 = 跟随场景欢迎语 / 全局默认欢迎礼。清空覆盖即恢复跟随。自动生成的 emp_ / ap_ 员工个人码若在此显式配置了覆盖，优先于「线上 · 员工个人码」场景模板。"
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
