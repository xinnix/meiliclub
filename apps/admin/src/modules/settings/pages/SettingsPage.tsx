import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  message,
  Popconfirm,
  Select,
  Space,
  Spin,
  Typography,
} from 'antd';
import { CopyOutlined, LinkOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { DISPLAY_CALLBACK_TEMPLATES } from '@wesale/shared';
import type { SettingFieldView } from '@wesale/shared';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';

interface GroupState {
  key: string;
  label: string;
  description: string;
  guideLabel?: string;
  guideUrl?: string;
  fields: SettingFieldView[];
}

/** 用户编辑中的值（key → 输入内容；secret 输入框不回填已有明文） */
type Edits = Record<string, string>;

export const SettingsPage = () => {
  const trpcClient = useMemo(() => getTrpcClient() as any, []);
  const [groups, setGroups] = useState<GroupState[]>([]);
  const [edits, setEdits] = useState<Edits>({});
  const [loading, setLoading] = useState(true);
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [publicOrigin, setPublicOrigin] = useState<string>('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const groupMetas = await trpcClient.settings.groups.query();
      const loaded: GroupState[] = await Promise.all(
        groupMetas.map(async (g: any) => {
          const { fields } = await trpcClient.settings.getGroup.query({ group: g.key });
          return { ...g, fields };
        }),
      );
      setGroups(loaded);
      const baseFields = loaded.find((g) => g.key === 'base')?.fields ?? [];
      setPublicOrigin(baseFields.find((f) => f.key === 'PUBLIC_API_URL')?.value ?? '');
      setEdits({});
    } catch (e: any) {
      message.error(`加载平台参数失败：${e?.message ?? e}`);
    } finally {
      setLoading(false);
    }
  }, [trpcClient]);

  useEffect(() => {
    load();
  }, [load]);

  const setEdit = (key: string, value: string) => {
    setEdits((prev) => ({ ...prev, [key]: value }));
  };

  const saveGroup = async (groupKey: string) => {
    const group = groups.find((g) => g.key === groupKey);
    if (!group) return;
    const values: Record<string, string> = {};
    for (const field of group.fields) {
      if (field.derivedOnly) continue;
      if (edits[field.key] !== undefined) {
        values[field.key] = edits[field.key];
      }
    }
    setSavingGroup(groupKey);
    try {
      const { fields } = await trpcClient.settings.saveGroup.mutate({ group: groupKey, values });
      setGroups((prev) => prev.map((g) => (g.key === groupKey ? { ...g, fields } : g)));
      if (groupKey === 'base') {
        setPublicOrigin(
          fields.find((f: SettingFieldView) => f.key === 'PUBLIC_API_URL')?.value ?? '',
        );
      }
      setEdits((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(values)) delete next[key];
        return next;
      });
      message.success(`「${group.label}」已保存，改动即时生效`);
    } catch (e: any) {
      message.error(`保存失败：${e?.message ?? e}`);
    } finally {
      setSavingGroup(null);
    }
  };

  const displayValue = (f: SettingFieldView) => {
    if (edits[f.key] !== undefined) return edits[f.key];
    if (f.isSecret) return '';
    return f.value ?? '';
  };

  const secretPlaceholder = (f: SettingFieldView) => {
    if (f.isSet && f.maskedValue) return `已设置（${f.maskedValue}），留空则不修改`;
    return f.placeholder ?? '请输入';
  };

  const renderField = (f: SettingFieldView) => {
    if (f.derivedOnly) {
      if (f.isSet && f.value) {
        return (
          <Input
            value={f.value}
            disabled
            suffix={
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                自动生成
              </Typography.Text>
            }
          />
        );
      }
      return (
        <Input
          placeholder="未派生：请先在「基础」分组填写公网 API 地址并保存"
          disabled
          suffix={
            <Typography.Text type="warning" style={{ fontSize: 12 }}>
              未配置
            </Typography.Text>
          }
        />
      );
    }
    const common = {
      value: displayValue(f),
      onChange: (e: any) => setEdit(f.key, e.target.value),
      placeholder: f.isSecret ? secretPlaceholder(f) : (f.placeholder ?? ''),
    };
    if (f.options?.length) {
      return (
        <Select
          value={displayValue(f) || undefined}
          onChange={(v: string) => setEdit(f.key, v)}
          options={f.options}
          placeholder={f.placeholder ?? '请选择'}
          allowClear
        />
      );
    }
    if (f.type === 'textarea') {
      return <Input.TextArea rows={4} {...common} />;
    }
    if (f.isSecret) {
      return <Input.Password visibilityToggle={false} {...common} />;
    }
    return <Input {...common} />;
  };

  const callbackUrls = (apiOrigin: string) =>
    DISPLAY_CALLBACK_TEMPLATES.map((t) => ({
      ...t,
      url: apiOrigin ? `${apiOrigin.replace(/\/+$/, '')}${t.path}` : '',
    }));

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="平台参数保存在数据库中，修改保存后即时生效，无需重启服务。留空表示不修改敏感项。"
      />

      {groups.map((g) => {
        const total = g.fields.filter((f) => !f.derivedOnly).length;
        const configured = g.fields.filter((f) => f.isSet && !f.derivedOnly).length;
        const dirty = g.fields.some((f) => edits[f.key] !== undefined);
        return (
          <Card
            key={g.key}
            style={{ marginBottom: 16 }}
            title={
              <Space>
                <Badge
                  status={configured === total ? 'success' : configured > 0 ? 'warning' : 'error'}
                  text={
                    <span>
                      {g.label}
                      <Typography.Text
                        type="secondary"
                        style={{ marginLeft: 8, fontWeight: 400, fontSize: 12 }}
                      >
                        已配置 {configured}/{total}
                      </Typography.Text>
                    </span>
                  }
                />
              </Space>
            }
            extra={
              <Space>
                {g.guideUrl && (
                  <Button size="small" icon={<LinkOutlined />} href={g.guideUrl} target="_blank">
                    {g.guideLabel ?? '申请入口'}
                  </Button>
                )}
                <Button size="small" icon={<ReloadOutlined />} onClick={load}>
                  刷新
                </Button>
              </Space>
            }
          >
            <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
              {g.description}
            </Typography.Paragraph>

            {g.key === 'wecom' && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message="此处仅维护主应用凭据（发消息、活码、JS-SDK）；消息接收回调的 Token/EncodingAESKey 在 企业微信 → 应用配置 页按应用维护。"
              />
            )}

            {g.fields.map((f) => (
              <div key={f.key} style={{ marginBottom: 14 }}>
                <Space size={4} align="baseline">
                  <Typography.Text strong={f.isSecret}>{f.label}</Typography.Text>
                  {f.isSet && (
                    <Badge
                      status={f.source === 'db' ? 'success' : 'default'}
                      text={
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {f.source === 'db' ? '数据库' : f.source === 'env' ? '环境变量' : '派生'}
                        </Typography.Text>
                      }
                    />
                  )}
                </Space>
                <div style={{ marginTop: 4 }}>{renderField(f)}</div>
                {f.help && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {f.help}
                  </Typography.Text>
                )}
              </div>
            ))}

            {g.key === 'kf' && (
              <div style={{ marginTop: 8, padding: 12, background: '#fafafa', borderRadius: 6 }}>
                <Typography.Text strong style={{ fontSize: 13 }}>
                  需在第三方平台填写的回调 URL（点击复制）
                </Typography.Text>
                <div style={{ marginTop: 8 }}>
                  {callbackUrls(publicOrigin)
                    .filter((c) => c.group === g.key)
                    .map((c) => (
                      <div key={c.key} style={{ marginBottom: 6 }}>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {c.label}（{c.whereToFill}）：
                        </Typography.Text>
                        <br />
                        {c.url ? (
                          <Typography.Text copyable={{ icon: <CopyOutlined /> }} code>
                            {c.url}
                          </Typography.Text>
                        ) : (
                          <Typography.Text type="warning" style={{ fontSize: 12 }}>
                            请先在「基础」分组填写公网 API 地址
                          </Typography.Text>
                        )}
                      </div>
                    ))}
                </div>
              </div>
            )}

            <div style={{ marginTop: 16, textAlign: 'right' }}>
              <Popconfirm
                title="确认保存该分组？"
                description="敏感项留空不会被修改；保存后即时生效。"
                onConfirm={() => saveGroup(g.key)}
                disabled={!dirty}
              >
                <Button
                  type="primary"
                  icon={<SaveOutlined />}
                  loading={savingGroup === g.key}
                  disabled={!dirty}
                >
                  保存{dirty ? '（有改动）' : ''}
                </Button>
              </Popconfirm>
            </div>
          </Card>
        );
      })}
    </div>
  );
};
