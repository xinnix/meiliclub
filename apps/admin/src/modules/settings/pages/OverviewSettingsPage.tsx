import { Badge, Button, Card, List, Space, Typography } from 'antd';
import { RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { SETTINGS_TAB_ITEMS, TAB_GROUPS } from '../constants';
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
  const visibleTabs = SETTINGS_TAB_ITEMS.filter((t) => t.key !== 'overview').filter(({ key }) =>
    (TAB_GROUPS[key] ?? []).some((k) => groups.some((g) => g.key === k)),
  );

  return (
    <>
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        共 {groups.length} 个分组 / {totalFields} 项参数，已配置 {totalConfigured}{' '}
        项。点击分组跳转对应子页。
      </Typography.Paragraph>

      {visibleTabs.map(({ key, label, icon: Icon }) => {
        const tabGroups = (TAB_GROUPS[key] ?? [])
          .map((k) => groups.find((g) => g.key === k))
          .filter((g): g is GroupState => Boolean(g));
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
