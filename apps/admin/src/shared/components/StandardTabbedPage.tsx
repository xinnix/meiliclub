import { useEffect, useMemo, type CSSProperties, type ReactNode } from 'react';
import { Alert, Card, Tabs } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { isSuperAdminUser } from '@meiliclub/shared';
import { useAuth } from '../auth';
import { EmbeddedContext } from './EmbeddedContext';
import { PageHeader } from './PageHeader';

export interface StandardTabItem {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  /**
   * 该 Tab 所需权限（向后兼容单权/多权）：
   *   undefined = 进入本页即可见
   *   string    = 精确命中
   *   string[]  = 任一命中即可
   */
  permission?: string | readonly string[];
  children: ReactNode;
}

export interface StandardTabbedPageProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  extra?: ReactNode;
  tabs: readonly StandardTabItem[];
  /** URL 查询参数名，默认 'tab' */
  queryParam?: string;
  /** 默认 Tab key（缺省取第一个有权限的 Tab） */
  defaultTab?: string;
  cardStyle?: CSSProperties;
}

/**
 * 统一主从 Tab 聚合页原语：
 * - 顶部统一 PageHeader
 * - 白底圆角卡片承载 Tabs，与 URL `?tab=` 双向同步
 * - 按当前登录用户权限裁剪子 Tab；当 URL `?tab=` 指向无权或无效 Tab 时自动回退首个可见 Tab
 */
export function StandardTabbedPage({
  title,
  subtitle,
  badge,
  extra,
  tabs,
  queryParam = 'tab',
  defaultTab,
  cardStyle,
}: StandardTabbedPageProps) {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const visibleTabs = useMemo(() => {
    const isSuper = isSuperAdminUser(user);
    const owned = user?.permissions ?? [];
    return tabs.filter((tab) => {
      if (isSuper || !tab.permission) return true;
      return typeof tab.permission === 'string'
        ? owned.includes(tab.permission)
        : tab.permission.some((p) => owned.includes(p));
    });
  }, [tabs, user]);

  const requestedTab = searchParams.get(queryParam);

  const fallbackTab = useMemo(() => {
    if (defaultTab && visibleTabs.some((t) => t.key === defaultTab)) {
      return defaultTab;
    }
    return visibleTabs[0]?.key ?? '';
  }, [defaultTab, visibleTabs]);

  const activeTab = useMemo(() => {
    if (requestedTab && visibleTabs.some((t) => t.key === requestedTab)) {
      return requestedTab;
    }
    return fallbackTab;
  }, [requestedTab, visibleTabs, fallbackTab]);

  // URL ?tab= 指向无权或无效 key 时，自动静默纠正为首个可见 Tab
  useEffect(() => {
    if (!activeTab) return;
    if (requestedTab && requestedTab !== activeTab) {
      const next = new URLSearchParams(searchParams);
      next.set(queryParam, activeTab);
      setSearchParams(next, { replace: true });
    }
  }, [requestedTab, activeTab, queryParam, searchParams, setSearchParams]);

  const handleTabChange = (nextKey: string) => {
    const next = new URLSearchParams(searchParams);
    next.set(queryParam, nextKey);
    setSearchParams(next, { replace: true });
  };

  return (
    <div>
      <PageHeader title={title} subtitle={subtitle} badge={badge} extra={extra} />
      <Card
        variant="borderless"
        styles={{ body: { padding: '8px 20px 20px' } }}
        style={{ boxShadow: '0 1px 2px rgba(26, 22, 40, 0.04)', ...cardStyle }}
      >
        {visibleTabs.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginTop: 12 }}
            message="当前账号暂无可用子页面权限"
            description="请联系管理员在「系统与集成 → 角色与权限」中分配对应权限。"
          />
        ) : (
          <Tabs
            activeKey={activeTab}
            onChange={handleTabChange}
            destroyOnHidden
            items={visibleTabs.map((tab) => ({
              key: tab.key,
              label: tab.icon ? (
                <span>
                  <span style={{ marginRight: 6 }}>{tab.icon}</span>
                  {tab.label}
                </span>
              ) : (
                tab.label
              ),
              children: (
                <EmbeddedContext.Provider value={true}>
                  <div style={{ paddingTop: 4 }}>{tab.children}</div>
                </EmbeddedContext.Provider>
              ),
            }))}
          />
        )}
      </Card>
    </div>
  );
}
