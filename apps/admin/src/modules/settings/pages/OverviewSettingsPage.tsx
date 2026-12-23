import { Badge, Button, Card, Divider, List, Space, Typography } from 'antd';
import { ApiOutlined, RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { isSuperAdminUser } from '@meiliclub/shared';
import { SETTINGS_TAB_ITEMS, TAB_DOMAINS } from '../constants';
import { useAuth } from '../../../shared/auth';
import { useSettings } from '../components/useSettings';
import { groupConfigStatus, type GroupState } from '../types';
import { SystemHealthPage } from '../../system';

/**
 * 配置总览与系统体检（/settings/overview，默认落地页）：
 * - 上半区：合流原 /system 系统体检（DB / Redis / 关键约束检查，按 system:read 权限显示）；
 * - 下半区：各配置域完成度总览与快捷跳转入口。
 */
export const OverviewSettingsPage = () => {
  const { groups } = useSettings();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSuper = isSuperAdminUser(user);
  const owned = user?.permissions ?? [];
  const canSystemHealth = isSuper || owned.includes('system:read');
  const canManageLlm = isSuper || owned.includes('llmconfig:read');

  const totalFields = groups.reduce(
    (acc, g) => acc + g.fields.filter((f) => !f.derivedOnly).length,
    0,
  );
  const totalConfigured = groups.reduce(
    (acc, g) => acc + g.fields.filter((f) => f.isSet && !f.derivedOnly).length,
    0,
  );

  const renderGroupRow = (tabKey: string) => (group: GroupState) => (
    <List.Item
      style={{ cursor: 'pointer', padding: '10px 0' }}
      onClick={() => navigate(`/settings/${tabKey}`)}
      actions={[
        <Button key="go" type="link" size="small">
          去配置 <RightOutlined />
        </Button>,
      ]}
    >
      <List.Item.Meta
        title={
          <Space size={8}>
            <Badge status={groupConfigStatus(group)} />
            <Typography.Text strong>{group.label}</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              已配置 {group.fields.filter((f) => f.isSet && !f.derivedOnly).length}/
              {group.fields.filter((f) => !f.derivedOnly).length}
            </Typography.Text>
          </Space>
        }
        description={group.description}
      />
    </List.Item>
  );

  const visibleTabs = SETTINGS_TAB_ITEMS.filter(
    ({ key, domains }) =>
      domains !== null && (TAB_DOMAINS[key] ?? []).some((d) => groups.some((g) => g.domain === d)),
  );

  const llmGroup = groups.find((g) => g.key === 'llm');
  const defaultLlmField = llmGroup?.fields.find((f) => f.key === 'LLM_DEFAULT_CONFIG_ID');
  const llmOptionCount = defaultLlmField?.options?.length ?? 0;
  const defaultLlmName = defaultLlmField?.options?.find(
    (o) => o.value === defaultLlmField?.value,
  )?.label;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {canSystemHealth && (
        <div>
          <SystemHealthPage />
        </div>
      )}

      {groups.length > 0 && (
        <div>
          {canSystemHealth && (
            <Divider orientation="left" orientationMargin={0}>
              <Typography.Text strong>平台参数配置完成度</Typography.Text>
            </Divider>
          )}
          <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
            共 {groups.length} 个分组 / {totalFields} 项参数，已配置 {totalConfigured}{' '}
            项。点击分组跳转对应配置页。
          </Typography.Paragraph>

          {llmGroup && (
            <Card
              style={{ marginBottom: 16 }}
              title={
                <span>
                  <ApiOutlined style={{ marginRight: 8 }} />
                  AI 与模型接入（LLM 凭据）
                </span>
              }
              extra={
                canManageLlm ? (
                  <Button
                    type="link"
                    size="small"
                    icon={<RightOutlined />}
                    onClick={() => navigate('/settings/ai')}
                  >
                    去配置
                  </Button>
                ) : undefined
              }
            >
              <List.Item.Meta
                style={{ padding: 0 }}
                title={
                  <Space size={8}>
                    <Badge
                      status={llmOptionCount > 0 ? 'success' : 'error'}
                      text={
                        <Typography.Text strong>
                          {llmOptionCount > 0 ? `${llmOptionCount} 条接入` : '尚无接入记录'}
                        </Typography.Text>
                      }
                    />
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {defaultLlmName
                        ? `对话默认接入：${defaultLlmName}`
                        : '对话默认接入未选择（AI 对话场景不可用）'}
                    </Typography.Text>
                  </Space>
                }
                description="API 地址 / 密钥 / 模型接入记录统一在「AI 与模型接入」Tab 内维护"
              />
            </Card>
          )}

          {visibleTabs.map(({ key, label, icon: Icon }) => {
            const tabGroups = groups.filter((g) => (TAB_DOMAINS[key] ?? []).includes(g.domain));
            if (tabGroups.length === 0) return null;
            return (
              <Card
                key={key}
                style={{ marginBottom: 16 }}
                title={
                  <span>
                    <Icon style={{ marginRight: 8 }} />
                    {label}
                  </span>
                }
              >
                <List dataSource={tabGroups} renderItem={renderGroupRow(key)} rowKey="key" />
              </Card>
            );
          })}
        </div>
      )}
    </Space>
  );
};
