import { Badge, Button, Card, List, Space, Typography } from 'antd';
import { ApiOutlined, RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { isSuperAdminUser } from '@meiliclub/shared';
import { SETTINGS_TAB_ITEMS, TAB_DOMAINS } from '../constants';
import { useAuth } from '../../../shared/auth';
import { useSettings } from '../components/useSettings';
import { groupConfigStatus, type GroupState } from '../types';

/**
 * 配置总览：全部分组的配置完成度 + 跳转入口（/settings 默认落地页）。
 *
 * 只展示 data 里实际返回的分组——后端已按配置域过滤，因此无权限的域天然不出现。
 */
export const OverviewSettingsPage = () => {
  const { groups } = useSettings();
  const navigate = useNavigate();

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

  /** 只渲染「本页可读」的分组：某 Tab 一个分组都没返回就整块跳过 */
  const visibleTabs = SETTINGS_TAB_ITEMS.filter(
    ({ key, domains }) =>
      domains !== null && (TAB_DOMAINS[key] ?? []).some((d) => groups.some((g) => g.domain === d)),
  );

  /** 接入实体导航中枢：LLM 接入卡片（记录数 + 当前默认接入名，数据复用 llm 组视图，不新增接口）。
   *  卡片随 llm 组可读渲染（数据来源）；「管理」按钮另按 llmconfig:read 门控——
   *  llmconfig:read 与 setting:ai:read 是两个权限，只授 setting:ai:read 的角色不展示跳不过去的入口 */
  const { user } = useAuth();
  const canManageLlm =
    isSuperAdminUser(user) || (user?.permissions ?? []).includes('llmconfig:read');
  const llmGroup = groups.find((g) => g.key === 'llm');
  const defaultLlmField = llmGroup?.fields.find((f) => f.key === 'LLM_DEFAULT_CONFIG_ID');
  const llmOptionCount = defaultLlmField?.options?.length ?? 0;
  const defaultLlmName = defaultLlmField?.options?.find(
    (o) => o.value === defaultLlmField?.value,
  )?.label;

  return (
    <>
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        共 {groups.length} 个分组 / {totalFields} 项参数，已配置 {totalConfigured}{' '}
        项。点击分组跳转对应子页。
      </Typography.Paragraph>

      {llmGroup && (
        <Card
          style={{ marginBottom: 16 }}
          title={
            <span>
              <ApiOutlined style={{ marginRight: 8 }} />
              LLM 接入
            </span>
          }
          extra={
            canManageLlm ? (
              <Button
                type="link"
                size="small"
                icon={<RightOutlined />}
                onClick={() => navigate('/llm-configs')}
              >
                管理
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
            description="API 地址/密钥/模型的接入记录统一在此维护；平台参数「AI 参数」页与 Agent 配置页按场景选择接入"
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
    </>
  );
};
