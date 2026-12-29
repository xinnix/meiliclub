import { useState, type ReactNode } from 'react';
import {
  Alert,
  App as AntApp,
  Badge,
  Button,
  Card,
  Collapse,
  Divider,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { LinkOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { isSuperAdminUser, type SettingFieldView } from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import type { LooseValue } from '../../../types/api';
import { useSettings } from './useSettings';
import { CallbackUrlBox } from './CallbackUrlBox';
import { groupConfigStatus, type GroupState, type SettingSection } from '../types';

interface SettingGroupCardProps {
  group: GroupState;
  /** 可选：字段按主题分段展示（同一后端分组，一次保存） */
  sections?: SettingSection[];
  /** 可选：字段之后、保存按钮之前的附加内容（如回调 URL 复制块） */
  extraContent?: ReactNode;
  /** 只读模式（初始化引导按权限裁剪：缺少 setting:<domain>:update 时仅展示） */
  readOnly?: boolean;
}

/** 单个配置分组的卡片：字段渲染 + 分组级保存。数据与编辑状态来自 SettingsLayout 上下文 */
export const SettingGroupCard = ({
  group,
  sections,
  extraContent,
  readOnly = false,
}: SettingGroupCardProps) => {
  const { edits, setEdit, saveGroup, savingGroup, reload, clearSetting, publicOrigin } =
    useSettings();
  const { message } = AntApp.useApp();
  const { user } = useAuth();
  const [followingDefault, setFollowingDefault] = useState(false);

  /** 批量绑定 agent_profiles 的权限（写动作不在 setting:<domain>:* 里，单独门控） */
  const canBatchBind =
    isSuperAdminUser(user) || (user?.permissions ?? []).includes('agentprofile:update');

  /** 「一键全量跟随默认」：清除全部对话场景的单独绑定（sceneBinding 提示的就地修复动作） */
  const followDefaultAll = async () => {
    setFollowingDefault(true);
    try {
      const res: LooseValue = await (
        getTrpcClient() as LooseValue
      ).agentProfile.followDefaultAll.mutate();
      message.success(
        `已清除 ${(res as { updated: number }).updated} 个场景的单独绑定，全站跟随「对话默认接入」`,
      );
      await reload();
    } catch (e) {
      message.error(`操作失败：${(e as Error)?.message ?? e}`);
    } finally {
      setFollowingDefault(false);
    }
  };

  const total = group.fields.filter((f) => !f.derivedOnly).length;
  const configured = group.fields.filter((f) => f.isSet && !f.derivedOnly).length;
  const dirty = group.fields.some((f) => edits[f.key] !== undefined);
  const restartRequiredFields = group.fields.filter((f) => f.requiresRestart);

  const displayValue = (f: SettingFieldView) => {
    if (edits[f.key] !== undefined) return edits[f.key];
    if (f.isSecret) return '';
    return f.value ?? '';
  };

  const secretPlaceholder = (f: SettingFieldView) => {
    // 继承态：说明留空将继续继承，输入即脱离继承（与 isSet 的掩码提示区分开）
    if (f.inherit && f.selfSet === false) {
      return f.inherit.active
        ? `继承「${f.inherit.fromLabel}」中；填写此处将改为独立配置`
        : (f.placeholder ?? '请输入');
    }
    if (f.isSet && f.maskedValue) return `已设置（${f.maskedValue}），留空则不修改`;
    return f.placeholder ?? '请输入';
  };

  /** 值来源角标：继承态（自身未配置、回退目标生效）显式标注，与独立配置的「数据库/环境变量」区分 */
  const renderSourceBadge = (f: SettingFieldView) => {
    if (f.inherit && f.selfSet === false) {
      if (!f.inherit.active) return null;
      return (
        <Badge
          status="warning"
          text={
            <Typography.Text type="warning" style={{ fontSize: 12 }}>
              继承「{f.inherit.fromLabel}」
            </Typography.Text>
          }
        />
      );
    }
    if (f.isSet) {
      return (
        <Badge
          status={f.source === 'db' ? 'success' : 'default'}
          text={
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {f.source === 'db' ? '数据库' : f.source === 'env' ? '环境变量' : '派生'}
            </Typography.Text>
          }
        />
      );
    }
    return null;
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
          placeholder="未派生：请先在「基础与存储」页填写公网 API 地址并保存"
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
      onChange: (e) => setEdit(f.key, e.target.value),
      placeholder: f.isSecret ? secretPlaceholder(f) : (f.placeholder ?? ''),
      disabled: readOnly,
    };
    if (f.options?.length) {
      return (
        <Select
          value={displayValue(f) || undefined}
          onChange={(v: string) => setEdit(f.key, v)}
          options={f.options}
          placeholder={f.placeholder ?? '请选择'}
          allowClear
          disabled={readOnly}
        />
      );
    }
    if (f.type === 'boolean') {
      // 生效值：用户本次编辑 > 已设置值 > 目录默认值
      const effective =
        edits[f.key] !== undefined
          ? edits[f.key]
          : f.isSet
            ? (f.value ?? '')
            : (f.defaultValue ?? '');
      const checked = effective === 'true';
      const untouched = edits[f.key] === undefined && !f.isSet;
      return (
        <Space size={8}>
          <Switch
            checked={checked}
            disabled={readOnly}
            onChange={(v) => setEdit(f.key, v ? 'true' : 'false')}
          />
          <Typography.Text type={untouched ? 'secondary' : undefined} style={{ fontSize: 12 }}>
            {untouched
              ? `未设置（默认${checked ? '开启' : '关闭'}）`
              : checked
                ? '已开启'
                : '已关闭'}
          </Typography.Text>
        </Space>
      );
    }
    if (f.type === 'number') {
      return (
        <InputNumber
          stringMode
          style={{ width: '100%' }}
          value={displayValue(f)}
          onChange={(v) => setEdit(f.key, v ?? '')}
          placeholder={f.placeholder ?? (f.defaultValue ? `默认 ${f.defaultValue}` : '请输入数值')}
          disabled={readOnly}
        />
      );
    }
    if (f.isSecret && f.key.endsWith('_PEM')) {
      // PEM 必须按多行文本输入：单行 Input 会吞掉换行，存库变单行 PEM
      return <Input.TextArea rows={4} {...common} />;
    }
    if (f.type === 'textarea') {
      return <Input.TextArea rows={4} {...common} />;
    }
    if (f.isSecret) {
      return <Input.Password visibilityToggle={false} {...common} />;
    }
    return <Input {...common} />;
  };

  const renderFieldList = (fields: SettingFieldView[], requiredKeys?: string[]) => (
    <>
      {fields.map((f) => (
        <div key={f.key} style={{ marginBottom: 14 }}>
          <Space size={4} align="baseline">
            <Typography.Text strong={f.isSecret}>{f.label}</Typography.Text>
            {requiredKeys?.includes(f.key) && (
              <>
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  *
                </Typography.Text>
                <Tag color="red" style={{ marginInlineEnd: 0 }}>
                  必填
                </Tag>
              </>
            )}
            {renderSourceBadge(f)}
            {f.requiresRestart && (
              <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                需重启 API
              </Tag>
            )}
            {!readOnly && f.inherit && f.selfSet === true && (
              <Popconfirm
                title={`恢复继承「${f.inherit.fromLabel}」？`}
                description="删除本项已配置的值，改用继承目标的生效值（原值不可恢复）。"
                okText="恢复继承"
                onConfirm={() => clearSetting(group.key, f.key)}
              >
                <Button size="small" type="link" style={{ padding: 0 }}>
                  恢复继承
                </Button>
              </Popconfirm>
            )}
          </Space>
          <div style={{ marginTop: 4 }}>{renderField(f)}</div>
          {f.sceneBinding && (
            <Space size={8} wrap style={{ marginTop: 2 }}>
              <Typography.Text
                type={f.sceneBinding.bound > 0 ? 'warning' : 'secondary'}
                style={{ fontSize: 12 }}
              >
                {f.sceneBinding.total} 个对话场景中 {f.sceneBinding.bound} 个已单独绑定接入
                {f.sceneBinding.bound > 0
                  ? '——修改本项仅影响未绑定场景；也可一键拉平后到「AI 与自动化 → Agent 配置」页做个别覆盖'
                  : '，修改本项对全部对话场景即时生效'}
              </Typography.Text>
              {canBatchBind && f.sceneBinding.bound > 0 && (
                <Popconfirm
                  title="全量跟随默认？"
                  description={`将清除 ${f.sceneBinding.bound} 个场景的单独绑定，统一跟随「对话默认接入」。可逆：之后可在 Agent 配置页逐场景重新绑定。`}
                  okText="清除绑定"
                  onConfirm={followDefaultAll}
                >
                  <Button
                    size="small"
                    type="link"
                    style={{ padding: 0, fontSize: 12 }}
                    loading={followingDefault}
                  >
                    一键全量跟随默认
                  </Button>
                </Popconfirm>
              )}
            </Space>
          )}
          {f.help && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {f.help}
            </Typography.Text>
          )}
        </div>
      ))}
    </>
  );

  const sectionedFields = sections
    ? sections
        .map((s) => ({
          section: s,
          fields: s.fieldKeys
            .map((k) => group.fields.find((f) => f.key === k))
            .filter((f): f is SettingFieldView => Boolean(f)),
        }))
        .filter(({ fields }) => fields.length > 0)
    : null;

  /** 本次实际变更的字段（保存前展示，避免误改敏感项而不自知） */
  const changedFields = group.fields.filter((f) => !f.derivedOnly && edits[f.key] !== undefined);

  return (
    <Card
      style={{ marginBottom: 16 }}
      title={
        <Badge
          status={groupConfigStatus(group)}
          text={
            <span>
              {group.label}
              <Typography.Text
                type="secondary"
                style={{ marginLeft: 8, fontWeight: 400, fontSize: 12 }}
              >
                已配置 {configured}/{total}
              </Typography.Text>
            </span>
          }
        />
      }
      extra={
        <Space>
          {group.guideUrl && (
            <Button size="small" icon={<LinkOutlined />} href={group.guideUrl} target="_blank">
              {group.guideLabel ?? '申请入口'}
            </Button>
          )}
          <Button size="small" icon={<ReloadOutlined />} onClick={reload}>
            刷新
          </Button>
        </Space>
      }
    >
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        {group.description}
      </Typography.Paragraph>

      {readOnly && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={`只读：当前账号缺少 ${group.domain} 配置域更新权限（setting:${group.domain}:update），仅可查看`}
        />
      )}

      {restartRequiredFields.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="本组含需重启 API 才生效的项"
          description={`标记「需重启 API」的字段（${restartRequiredFields.map((f) => f.label).join('、')}）保存后不会立即生效，请在保存后重启 API 服务。`}
        />
      )}

      {group.key === 'wecom' && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="一个自建应用 = 一套回调凭据 = 一个回调 URL（/api/wecom/callback）"
          description="Secret 管「发消息」，下方回调 Token / EncodingAESKey 管「收消息」验签，同时接收自建应用事件与微信客服 kf_msg_or_event。请在企微后台「应用管理 → 自建应用 → 接收消息 → 设置API接收」填写统一回调 URL（/api/wecom/callback）并勾选「微信客服消息和事件」；再到「应用管理 → 微信客服 → API」勾选授权该自建应用并绑定客服账号。「微信客服接入」组的 Secret 与回调 Token/EncodingAESKey 常规留空即可自动复用本组配置。"
        />
      )}

      {sectionedFields
        ? sectionedFields.map(({ section, fields }, idx) => (
            <div key={section.title}>
              {idx > 0 && <Divider style={{ margin: '24px 0 16px' }} />}
              {section.collapsed ? (
                <Collapse
                  size="small"
                  style={{ marginBottom: 8 }}
                  items={[
                    {
                      key: section.title,
                      label: section.title,
                      children: (
                        <>
                          {section.description && (
                            <Typography.Paragraph
                              type="secondary"
                              style={{ fontSize: 12, marginTop: 0 }}
                            >
                              {section.description}
                            </Typography.Paragraph>
                          )}
                          {section.notice && (
                            <Alert
                              type="info"
                              showIcon
                              style={{ marginBottom: 12 }}
                              message={section.notice}
                            />
                          )}
                          {renderFieldList(fields, section.requiredKeys)}
                        </>
                      ),
                    },
                  ]}
                />
              ) : (
                <>
                  <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 12 }}>
                    {section.title}
                    {section.description && (
                      <Typography.Text
                        type="secondary"
                        style={{ marginLeft: 8, fontWeight: 400, fontSize: 12 }}
                      >
                        {section.description}
                      </Typography.Text>
                    )}
                  </Typography.Title>
                  {section.notice && (
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 12 }}
                      message={section.notice}
                    />
                  )}
                  {renderFieldList(fields, section.requiredKeys)}
                </>
              )}
            </div>
          ))
        : renderFieldList(group.fields)}

      {extraContent ?? <CallbackUrlBox group={group.key} apiOrigin={publicOrigin} />}

      {!readOnly && (
        <div style={{ marginTop: 16, textAlign: 'right' }}>
          <Popconfirm
            title={`确认保存「${group.label}」？`}
            description={
              <div style={{ maxWidth: 320 }}>
                <div>
                  本次将修改 {changedFields.length} 项，
                  {changedFields.some((f) => f.requiresRestart)
                    ? '其中标记「需重启 API」的项须重启 API 后生效，其余保存后即时生效'
                    : '保存后即时生效'}
                  ；敏感项留空不会被修改。
                </div>
                <div style={{ marginTop: 6, fontSize: 12, color: '#666' }}>
                  {changedFields.map((f) => (
                    <div key={f.key}>
                      · {f.label}
                      {f.requiresRestart ? '（需重启 API）' : ''}
                    </div>
                  ))}
                </div>
              </div>
            }
            onConfirm={() => saveGroup(group.key)}
            disabled={!dirty}
          >
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={savingGroup === group.key}
              disabled={!dirty}
            >
              保存{dirty ? '（有改动）' : ''}
            </Button>
          </Popconfirm>
        </div>
      )}
    </Card>
  );
};
