import { useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, Empty, Skeleton, Space, Tabs, Typography } from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { isSuperAdminUser } from '@meiliclub/shared';
import { useAuth } from '../../auth';
import { ADMIN_BRAND_COLORS } from '../../theme/adminTheme';
import { EmbeddedContext } from '../EmbeddedContext';
import type { StandardDetailPageProps } from './types';

const CARD_SHADOW = '0 1px 2px rgba(26, 22, 40, 0.04)';

/**
 * 360 实体详情页壳层（Phase 2）：
 * - 对齐 Phase 1 浅灰画布（#F5F6FA）+ 品牌紫 Theme Token（#6E4BC4）
 * - 顶部白色摘要卡片：返回按钮、头像/图标、主标题、副标题、状态 Tag、可选来源徽标、右侧主操作区、底部 3–5 项紧凑关键指标条
 * - 主体白色卡片式 Tabs：支持 URL `?tab=` 双向同步、按权限过滤 Tab、切换无抖动
 */
export function StandardDetailPage({
  title,
  subtitle,
  avatar,
  status,
  originBadge,
  tags,
  extra,
  banner,
  metrics = [],
  tabs,
  children,
  queryParam = 'tab',
  defaultTab,
  backPath,
  backLabel = '返回列表',
  hideBackButton = false,
  loading = false,
  notFound = false,
  notFoundDescription = '记录不存在或已被删除',
  error,
  cardStyle,
}: StandardDetailPageProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const visibleTabs = useMemo(() => {
    if (!tabs?.length) return [];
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

  // URL ?tab= 指向无权或无效 key 时，静默纠正为首个可见 Tab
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

  const handleBack = () => {
    if (backPath) {
      navigate(backPath);
    } else {
      navigate(-1);
    }
  };

  if (loading) {
    return (
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Card variant="borderless" style={{ boxShadow: CARD_SHADOW }}>
          <Skeleton active avatar paragraph={{ rows: 2 }} />
        </Card>
        <Card variant="borderless" style={{ boxShadow: CARD_SHADOW }}>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      </Space>
    );
  }

  if (error) {
    return (
      <Card variant="borderless" style={{ boxShadow: CARD_SHADOW }}>
        {!hideBackButton && (
          <Button
            type="link"
            icon={<ArrowLeftOutlined />}
            onClick={handleBack}
            style={{ paddingInline: 0, marginBottom: 12 }}
          >
            {backLabel}
          </Button>
        )}
        {error}
      </Card>
    );
  }

  if (notFound) {
    return (
      <Card variant="borderless" style={{ boxShadow: CARD_SHADOW }}>
        <Empty description={notFoundDescription} style={{ paddingBlock: 40 }}>
          {!hideBackButton && (
            <Button type="primary" icon={<ArrowLeftOutlined />} onClick={handleBack}>
              {backLabel}
            </Button>
          )}
        </Empty>
      </Card>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 顶部白色摘要卡片 */}
      <Card
        variant="borderless"
        styles={{ body: { padding: '16px 22px 18px' } }}
        style={{ boxShadow: CARD_SHADOW }}
      >
        {!hideBackButton && (
          <div style={{ marginBottom: 10 }}>
            <Button
              type="text"
              size="small"
              icon={<ArrowLeftOutlined />}
              onClick={handleBack}
              style={{
                paddingInline: 4,
                color: '#6B687C',
              }}
            >
              {backLabel}
            </Button>
          </div>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, minWidth: 0, flex: 1 }}>
            {avatar && <div style={{ flexShrink: 0 }}>{avatar}</div>}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <h1
                  style={{
                    margin: 0,
                    fontSize: 20,
                    fontWeight: 600,
                    lineHeight: '28px',
                    color: '#1F1B2E',
                  }}
                >
                  {title}
                </h1>
                {status}
                {originBadge}
                {tags}
              </div>
              {subtitle && (
                <Typography.Text
                  type="secondary"
                  style={{
                    display: 'block',
                    marginTop: 4,
                    fontSize: 13,
                    lineHeight: '20px',
                  }}
                >
                  {subtitle}
                </Typography.Text>
              )}
            </div>
          </div>

          {extra && <Space wrap>{extra}</Space>}
        </div>

        {banner && <div style={{ marginTop: 14 }}>{banner}</div>}

        {metrics.length > 0 && (
          <div
            style={{
              marginTop: 16,
              paddingTop: 14,
              borderTop: `1px solid ${ADMIN_BRAND_COLORS.borderSecondary}`,
              display: 'grid',
              gridTemplateColumns: `repeat(auto-fit, minmax(140px, 1fr))`,
              gap: 16,
            }}
          >
            {metrics.map((metric) => (
              <div key={metric.key} style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, color: '#8C8A9A', lineHeight: '18px' }}>
                  {metric.label}
                </div>
                <div
                  style={{
                    marginTop: 4,
                    fontSize: 18,
                    fontWeight: 600,
                    lineHeight: '26px',
                    color: metric.valueColor ?? '#1F1B2E',
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: 4,
                  }}
                >
                  <span>{metric.value}</span>
                  {metric.suffix && (
                    <span style={{ fontSize: 12, fontWeight: 400, color: '#8C8A9A' }}>
                      {metric.suffix}
                    </span>
                  )}
                </div>
                {metric.hint && (
                  <div style={{ marginTop: 2, fontSize: 12, color: '#8C8A9A' }}>{metric.hint}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* 主体白色卡片式 Tabs */}
      {tabs && tabs.length > 0 ? (
        <Card
          variant="borderless"
          styles={{ body: { padding: '8px 22px 22px' } }}
          style={{ boxShadow: CARD_SHADOW, ...cardStyle }}
        >
          {visibleTabs.length === 0 ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 12 }}
              message="当前账号暂无可用详情分页权限"
              description="请联系管理员在「系统与集成 → 角色与权限」中分配对应权限。"
            />
          ) : (
            <Tabs
              activeKey={activeTab}
              onChange={handleTabChange}
              items={visibleTabs.map((tab) => ({
                key: tab.key,
                label: (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {tab.icon}
                    <span>{tab.label}</span>
                    {typeof tab.count === 'number' && (
                      <span
                        style={{
                          fontSize: 12,
                          color: activeTab === tab.key ? ADMIN_BRAND_COLORS.primary : '#8C8A9A',
                        }}
                      >
                        ({tab.count})
                      </span>
                    )}
                  </span>
                ),
                children: (
                  <EmbeddedContext.Provider value={true}>
                    <div style={{ paddingTop: 8 }}>{tab.children}</div>
                  </EmbeddedContext.Provider>
                ),
              }))}
            />
          )}
        </Card>
      ) : children ? (
        <Card variant="borderless" style={{ boxShadow: CARD_SHADOW, ...cardStyle }}>
          {children}
        </Card>
      ) : null}
    </div>
  );
}
