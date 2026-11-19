import { useEffect, useMemo } from 'react';
import { Alert, Spin, Tabs } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { isSuperAdminUser } from '@wesale/shared';
import { useAuth } from '../../../shared/auth';
import { SETTINGS_TAB_ITEMS, TAB_DOMAINS } from '../constants';
import { SettingsStateProvider } from './SettingsStateProvider';
import { useSettings } from './useSettings';

/** 当前账号可读的配置域（super_admin 全可见） */
const useReadableDomains = (): Set<string> | null => {
  const { user } = useAuth();
  return useMemo(() => {
    if (isSuperAdminUser(user)) return null; // null = 全部
    const owned = user?.permissions ?? [];
    return new Set(
      ['base', 'channel', 'ai', 'kf', 'rules'].filter((d) => owned.includes(`setting:${d}:read`)),
    );
  }, [user]);
};

const SettingsTabs = ({ readableDomains }: { readableDomains: Set<string> | null }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { loading } = useSettings();

  /** Tab 可见 ⇔ 该 Tab 任一配置域可读（页内分组卡片再由后端按域裁剪） */
  const visibleTabs = useMemo(
    () =>
      SETTINGS_TAB_ITEMS.filter(
        (tab) =>
          readableDomains === null ||
          (TAB_DOMAINS[tab.key] ?? []).some((d) => readableDomains.has(d)),
      ),
    [readableDomains],
  );

  const rawSegment = location.pathname.split('/')[2] ?? 'system';
  const knownSegment = SETTINGS_TAB_ITEMS.some((t) => t.key === rawSegment);

  // 无权访问当前 Tab、或残留未知路径时回落到首个可见 Tab
  //（旧子页路径的重定向在路由层完成，App.tsx settings 子路由）
  useEffect(() => {
    if (loading) return;
    if (
      (!knownSegment || !visibleTabs.some((t) => t.key === rawSegment)) &&
      visibleTabs.length > 0
    ) {
      navigate(`/settings/${visibleTabs[0].key}`, { replace: true });
    }
  }, [loading, rawSegment, knownSegment, visibleTabs, navigate]);

  const activeTab =
    knownSegment && visibleTabs.some((t) => t.key === rawSegment)
      ? rawSegment
      : visibleTabs[0]?.key;

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (visibleTabs.length === 0) {
    // 该账号没有任何配置域权限
    return (
      <Alert
        type="warning"
        showIcon
        message="当前账号没有平台参数的编辑权限"
        description="如需查看或修改配置，请联系管理员在「系统设置 → 角色权限 → 系统设置」中授予对应的配置域权限（基础设施 / 渠道凭据 / AI / 微信客服 / 业务规则）。"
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
  const readableDomains = useReadableDomains();

  return (
    <SettingsStateProvider>
      <div style={{ maxWidth: 860, margin: '0 auto' }}>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="平台参数保存在数据库中，修改保存后即时生效，无需重启服务。留空表示不修改敏感项。"
        />
        <SettingsTabs readableDomains={readableDomains} />
      </div>
    </SettingsStateProvider>
  );
};
