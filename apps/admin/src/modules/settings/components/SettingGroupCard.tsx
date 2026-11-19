import type { ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Switch,
  Typography,
} from 'antd';
import { LinkOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import type { SettingFieldView } from '@wesale/shared';
import { useSettings } from './useSettings';
import { groupConfigStatus, type GroupState, type SettingSection } from '../types';

interface SettingGroupCardProps {
  group: GroupState;
  /** 可选：字段按主题分段展示（同一后端分组，一次保存） */
  sections?: SettingSection[];
  /** 可选：字段之后、保存按钮之前的附加内容（如回调 URL 复制块） */
  extraContent?: ReactNode;
}

/** 单个配置分组的卡片：字段渲染 + 分组级保存。数据与编辑状态来自 SettingsLayout 上下文 */
export const SettingGroupCard = ({ group, sections, extraContent }: SettingGroupCardProps) => {
  const { edits, setEdit, saveGroup, savingGroup, reload } = useSettings();

  const total = group.fields.filter((f) => !f.derivedOnly).length;
  const configured = group.fields.filter((f) => f.isSet && !f.derivedOnly).length;
  const dirty = group.fields.some((f) => edits[f.key] !== undefined);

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
          <Switch checked={checked} onChange={(v) => setEdit(f.key, v ? 'true' : 'false')} />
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

  const renderFieldList = (fields: SettingFieldView[]) => (
    <>
      {fields.map((f) => (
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

      {group.key === 'wecom' && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="本组是主应用的「发消息」凭据（调 API 用）"
          description="「收消息」的回调 Token / EncodingAESKey 在「渠道与集成 → 企微应用」维护——同一个自建应用，收发分离。注意微信客服另有独立的回调 Token/AESKey（在下方「微信客服接入」组），别混填。"
        />
      )}

      {sectionedFields
        ? sectionedFields.map(({ section, fields }, idx) => (
            <div key={section.title}>
              {idx > 0 && <Divider style={{ margin: '24px 0 16px' }} />}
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
              {renderFieldList(fields)}
            </div>
          ))
        : renderFieldList(group.fields)}

      {extraContent}

      <div style={{ marginTop: 16, textAlign: 'right' }}>
        <Popconfirm
          title={`确认保存「${group.label}」？`}
          description={
            <div style={{ maxWidth: 320 }}>
              <div>
                本次将修改 {changedFields.length} 项，保存后即时生效；敏感项留空不会被修改。
              </div>
              <div style={{ marginTop: 6, fontSize: 12, color: '#666' }}>
                {changedFields.map((f) => (
                  <div key={f.key}>· {f.label}</div>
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
    </Card>
  );
};
