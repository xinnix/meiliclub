import { useEffect, useMemo } from 'react';
import { Alert, Spin, Tabs } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { isSuperAdminUser } from '@meiliclub/shared';
import { useAuth } from '../../../shared/auth';
import { LEGACY_TAB_REDIRECT, SETTINGS_TAB_ITEMS } from '../constants';
import { SettingsStateProvider } from './SettingsStateProvider';
import { useSettings } from './useSettings';

/** 当前账号可读的配置域（用于裁剪 Tab；super_admin 全可见） */
const useReadableDomains = (): Set<string> | null => {
  const { user } = useAuth();
  return useMemo(() => {
    if (isSuperAdminUser(user)) return null; // null = 全部
    const owned = user?.permissions ?? [];
    return new Set(
      ['base', 'channel', 'payment', 'ai', 'kf', 'rules', 'itemcode'].filter((d) =>
        owned.includes(`setting:${d}:read`),
      ),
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
        ({ domains }) =>
          domains === null ||
          readableDomains === null ||
          domains.some((d) => readableDomains.has(d)),
      ),
    [readableDomains],
  );

  const rawSegment = location.pathname.split('/')[2] ?? 'overview';
  const pathSegment = LEGACY_TAB_REDIRECT[rawSegment] ?? rawSegment;

  // 历史书签重定向（/settings/business → rules；系统/业务两 Tab 试验期路径归位）
  useEffect(() => {
    if (LEGACY_TAB_REDIRECT[rawSegment]) {
      navigate(`/settings/${LEGACY_TAB_REDIRECT[rawSegment]}`, { replace: true });
    }
  }, [rawSegment, navigate]);

  // 无权访问当前 Tab、或残留未知路径时回落到总览
  useEffect(() => {
    if (loading) return;
    const current = SETTINGS_TAB_ITEMS.find((t) => t.key === pathSegment);
    if (
      !current ||
      (current.domains !== null &&
        readableDomains !== null &&
        !current.domains.some((d) => readableDomains.has(d)))
    ) {
      navigate('/settings/overview', { replace: true });
    }
  }, [loading, pathSegment, readableDomains, navigate]);

  const activeTab = visibleTabs.some((t) => t.key === pathSegment) ? pathSegment : 'overview';

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (visibleTabs.length === 1) {
    // 只有总览可看 = 该账号没有任何配置域权限
    return (
      <Alert
        type="warning"
        showIcon
        message="当前账号没有平台参数的编辑权限"
        description="如需查看或修改配置，请联系管理员在「系统设置 → 角色权限 → 系统设置」中授予对应的配置域权限（基础设施 / 渠道凭据 / 支付设置 / AI / 微信客服 / 业务规则 / 一物一码中台）。"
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
