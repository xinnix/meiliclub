import { useEffect, useMemo } from 'react';
import { Alert, Card, Spin, Tabs } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { isSuperAdminUser } from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { PageHeader } from '../../../shared/components';
import { LEGACY_TAB_REDIRECT, SETTINGS_TAB_ITEMS } from '../constants';
import { SettingsStateProvider } from './SettingsStateProvider';
import { useSettings } from './useSettings';

const SettingsTabs = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { loading } = useSettings();

  const isSuper = isSuperAdminUser(user);
  const owned = useMemo(() => new Set(user?.permissions ?? []), [user]);

  const readableDomains = useMemo(() => {
    if (isSuper) return null;
    return new Set(
      ['base', 'channel', 'payment', 'ai', 'kf', 'rules', 'itemcode', 'masterdata'].filter((d) =>
        owned.has(`setting:${d}:read`),
      ),
    );
  }, [isSuper, owned]);

  const hasAnySettingDomain = readableDomains === null || readableDomains.size > 0;

  /** Tab 可见 ⇔ super_admin 或命中任一配置域或命中 extraPermissions */
  const visibleTabs = useMemo(
    () =>
      SETTINGS_TAB_ITEMS.filter((item) => {
        const { domains, extraPermissions } = item;
        const superAdminOnly = 'superAdminOnly' in item && item.superAdminOnly;
        if (superAdminOnly && !isSuper) return false;
        if (isSuper) return true;
        if (domains === null) {
          return hasAnySettingDomain || extraPermissions.some((p) => owned.has(p));
        }
        const matchDomain = domains.some((d) => readableDomains?.has(d));
        const matchExtra = extraPermissions.some((p) => owned.has(p));
        return matchDomain || matchExtra;
      }),
    [isSuper, hasAnySettingDomain, owned, readableDomains],
  );

  const rawSegment = location.pathname.split('/')[2] ?? 'overview';
  const pathSegment = LEGACY_TAB_REDIRECT[rawSegment] ?? rawSegment;

  // 历史书签重定向（/settings/kf → wechat；/settings/rules|business → base；/settings/system → overview）
  useEffect(() => {
    if (LEGACY_TAB_REDIRECT[rawSegment]) {
      navigate(`/settings/${LEGACY_TAB_REDIRECT[rawSegment]}`, { replace: true });
    }
  }, [rawSegment, navigate]);

  const fallbackKey = visibleTabs[0]?.key ?? 'overview';

  // 无权访问当前 Tab、或残留未知路径时回落到首个可见 Tab
  useEffect(() => {
    if (loading || visibleTabs.length === 0) return;
    if (!visibleTabs.some((t) => t.key === pathSegment)) {
      navigate(`/settings/${fallbackKey}`, { replace: true });
    }
  }, [loading, pathSegment, visibleTabs, fallbackKey, navigate]);

  const activeTab = visibleTabs.some((t) => t.key === pathSegment) ? pathSegment : fallbackKey;

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (visibleTabs.length === 0) {
    return (
      <Alert
        type="warning"
        showIcon
        message="当前账号没有系统设置的访问权限"
        description="如需查看或修改配置，请联系管理员在「系统与集成 → 角色与权限」中授予对应的配置域权限。"
      />
    );
  }

  return (
    <>
      <Tabs
        activeKey={activeTab}
        onChange={(key) => navigate(`/settings/${key}`)}
        items={visibleTabs.map(({ key, label, icon: Icon }) => ({
          key,
          label: (
            <span>
              <Icon style={{ marginRight: 6 }} />
              {label}
            </span>
          ),
        }))}
        style={{ marginBottom: 16 }}
      />
      <Outlet />
    </>
  );
};

export const SettingsLayout = () => {
  return (
    <SettingsStateProvider>
      <div>
        <PageHeader
          title="系统设置"
          subtitle="平台参数保存至数据库后即时生效；标注「需重启 API」的项（如经营洞察机器人 AIBOT_*）保存后须重启 API 才生效；敏感项留空表示不修改"
        />
        <Card
          variant="borderless"
          styles={{ body: { padding: '8px 20px 20px' } }}
          style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)' }}
        >
          <SettingsTabs />
        </Card>
      </div>
    </SettingsStateProvider>
  );
};
