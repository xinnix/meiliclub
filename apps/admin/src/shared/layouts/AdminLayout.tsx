import { Layout, Menu, Dropdown, Avatar, Button, Breadcrumb, Alert } from 'antd';
import type { MenuProps } from 'antd';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  UserOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  EditOutlined,
  LockOutlined,
  RobotOutlined,
  ClockCircleOutlined,
  ClusterOutlined,
  MessageOutlined,
  ThunderboltOutlined,
  TeamOutlined,
  ShoppingOutlined,
  FileTextOutlined,
  DashboardOutlined,
  TagsOutlined,
  GiftOutlined,
  QrcodeOutlined,
  BarChartOutlined,
  CustomerServiceOutlined,
  BulbOutlined,
  BookOutlined,
  CreditCardOutlined,
  AuditOutlined,
  NotificationOutlined,
  SoundOutlined,
  RocketOutlined,
  IdcardOutlined,
  FundOutlined,
  ShopOutlined,
  ScanOutlined,
  FieldTimeOutlined,
  InboxOutlined,
  SearchOutlined,
  ExperimentOutlined,
  LinkOutlined,
} from '@ant-design/icons';
import { useState, useMemo, useEffect } from 'react';
import {
  ADMIN_NAV,
  canSeeNavPage,
  isNavGroup,
  parseEnabledModules,
  resolveNavOpenKeys,
  resolveNavSelectedKey,
  type AdminModuleKey,
  type AdminNavEntry,
  type AdminNavGroup,
  type AdminNavLeaf,
} from '@meiliclub/shared';
import { useAuth } from '../auth';
import { ProfileModal } from '../components/ProfileModal';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { LogoMark } from '../components/LogoMark';
import { CommandPalette } from '../components/CommandPalette';
import { ADMIN_BRAND_COLORS } from '../theme/adminTheme';
import type { LooseValue } from '../../types/api';

const { Header, Sider, Content } = Layout;

const iconMap: Record<string, React.ReactNode> = {
  DashboardOutlined: <DashboardOutlined />,
  ClockCircleOutlined: <ClockCircleOutlined />,
  RobotOutlined: <RobotOutlined />,
  ClusterOutlined: <ClusterOutlined />,
  SafetyCertificateOutlined: <SafetyCertificateOutlined />,
  SettingOutlined: <SettingOutlined />,
  UserOutlined: <UserOutlined />,
  MessageOutlined: <MessageOutlined />,
  ThunderboltOutlined: <ThunderboltOutlined />,
  TeamOutlined: <TeamOutlined />,
  ShoppingOutlined: <ShoppingOutlined />,
  FileTextOutlined: <FileTextOutlined />,
  TagsOutlined: <TagsOutlined />,
  GiftOutlined: <GiftOutlined />,
  QrcodeOutlined: <QrcodeOutlined />,
  BarChartOutlined: <BarChartOutlined />,
  CustomerServiceOutlined: <CustomerServiceOutlined />,
  BulbOutlined: <BulbOutlined />,
  BookOutlined: <BookOutlined />,
  CreditCardOutlined: <CreditCardOutlined />,
  AuditOutlined: <AuditOutlined />,
  NotificationOutlined: <NotificationOutlined />,
  SoundOutlined: <SoundOutlined />,
  RocketOutlined: <RocketOutlined />,
  IdcardOutlined: <IdcardOutlined />,
  FundOutlined: <FundOutlined />,
  ShopOutlined: <ShopOutlined />,
  ScanOutlined: <ScanOutlined />,
  FieldTimeOutlined: <FieldTimeOutlined />,
  InboxOutlined: <InboxOutlined />,
  ExperimentOutlined: <ExperimentOutlined />,
  LinkOutlined: <LinkOutlined />,
};

const icon = (name: string) => iconMap[name] ?? <SettingOutlined />;

/** 详情/子路由的上下文面包屑标签解析 */
function resolveSubPageLabel(pathname: string, search: string, page: AdminNavLeaf): string | null {
  if (pathname === `${page.key}/new`) return '新建';
  if (pathname.startsWith(`${page.key}/`)) {
    const rest = pathname.slice(page.key.length + 1);
    // /settings/:segment 命中子 Tab 时展示子 Tab 中文名
    if (page.tabs?.length) {
      const matchedByPath = page.tabs.find((t) => t.path === pathname || t.key === rest);
      if (matchedByPath) return matchedByPath.label;
    }
    if (page.key === '/customers') return '客户详情';
    if (page.key === '/stores') return '门店详情';
    if (page.key === '/orders') return '订单详情';
    if (page.key === '/kf/sessions') return '会话详情';
    if (page.key === '/admins') return '管理员详情';
    if (page.key === '/roles') return '角色详情';
    if (page.key === '/kf/style') return '训练详情';
    return '详情';
  }

  if (page.tabs?.length) {
    const params = new URLSearchParams(search);
    const tabKey = params.get('tab');
    if (tabKey) {
      const matched = page.tabs.find((t) => t.key === tabKey);
      if (matched) return matched.label;
    }
  }
  return null;
}

/** 查找路径命中的导航节点及其所属业务域分组 */
function findNavContext(
  selectedKey: string,
): { group: AdminNavGroup | null; page: AdminNavLeaf } | null {
  for (const entry of ADMIN_NAV) {
    if (!isNavGroup(entry)) {
      if (entry.key === selectedKey) return { group: null, page: entry };
      continue;
    }
    const page = entry.pages.find((p) => p.key === selectedKey);
    if (page) return { group: entry, page };
  }
  return null;
}

export interface AdminLayoutProps {
  /** 可选覆盖（单测注入用）；默认从 import.meta.env.VITE_ENABLED_MODULES 解析 */
  enabledModules?: ReadonlySet<AdminModuleKey>;
}

/**
 * 管理端主壳层：
 * - 菜单完全由 shared `ADMIN_NAV` 派生，并按 `VITE_ENABLED_MODULES` 实例级模块开关与用户权限双层过滤；
 * - 深紫灰侧栏（#1A1628）+ 品牌紫选中态（#6E4BC4）+ 浅灰内容画布（#F5F6FA）；
 * - 顶栏提供动态面包屑与 ⌘K / Ctrl+K 命令面板快速跳转。
 */

/** 业务页从初始化引导跳转（?from=setup）时顶部显示返回引导条 */
function SetupBackBanner() {
  const location = useLocation();
  const navigate = useNavigate();
  const fromSetup = new URLSearchParams(location.search).get('from') === 'setup';
  if (!fromSetup || location.pathname === '/setup') return null;
  return (
    <Alert
      type="info"
      showIcon
      icon={<RocketOutlined />}
      style={{ marginBottom: 16 }}
      message="你正从「初始化引导」跳转到业务页处理当前步骤"
      action={
        <Button type="primary" size="small" onClick={() => navigate('/setup')}>
          返回初始化引导
        </Button>
      }
    />
  );
}

export function AdminLayout({ enabledModules: propEnabledModules }: AdminLayoutProps = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [profileModalVisible, setProfileModalVisible] = useState(false);
  const [passwordModalVisible, setPasswordModalVisible] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const brandName = (import.meta.env.VITE_ADMIN_BRAND_NAME as string | undefined) || '美丽俱乐部';

  const enabledModules = useMemo(
    () =>
      propEnabledModules ??
      parseEnabledModules(import.meta.env.VITE_ENABLED_MODULES as string | undefined),
    [propEnabledModules],
  );

  // 全局 ⌘K / Ctrl+K 快捷键打开快速跳转命令面板
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const menuItems = useMemo((): MenuProps['items'] => {
    const buildLeaf = (page: AdminNavEntry & { key: string }) => ({
      key: page.key,
      icon: icon((page as LooseValue).icon),
      label: (page as LooseValue).label,
    });

    return ADMIN_NAV.flatMap((entry): NonNullable<MenuProps['items']> => {
      if (!isNavGroup(entry)) {
        return canSeeNavPage(entry, user, enabledModules) ? [buildLeaf(entry)] : [];
      }

      const visiblePages = entry.pages.filter((page) => canSeeNavPage(page, user, enabledModules));
      if (visiblePages.length === 0) return [];

      if (entry.sections?.length) {
        const groups = entry.sections
          .map((section) => ({
            type: 'group' as const,
            key: `${entry.key}__${section.key}`,
            label: section.label,
            children: visiblePages
              .filter((page) => page.section === section.key)
              .map((page) => buildLeaf(page)),
          }))
          .filter((g) => g.children.length > 0);

        const ungrouped = visiblePages
          .filter((page) => !page.section)
          .map((page) => buildLeaf(page));

        return [
          {
            key: entry.key,
            icon: icon(entry.icon),
            label: entry.label,
            children: [...ungrouped, ...groups],
          },
        ];
      }

      return [
        {
          key: entry.key,
          icon: icon(entry.icon),
          label: entry.label,
          children: visiblePages.map((page) => buildLeaf(page)),
        },
      ];
    });
  }, [user, enabledModules]);

  const menuKeys = useMemo(
    () => ADMIN_NAV.flatMap((e) => (isNavGroup(e) ? e.pages.map((p) => p.key) : [e.key])),
    [],
  );

  const resolvedSelectedKey = resolveNavSelectedKey(location.pathname);

  // 受控展开态：路由切换时无副作用自动合并展开当前路由所属的一级菜单分组，同时尊重用户手动折叠
  const routeOpenKeys = useMemo(() => resolveNavOpenKeys(location.pathname), [location.pathname]);
  const [manualOpenState, setManualOpenState] = useState<{
    pathname: string;
    keys: string[];
  }>(() => ({ pathname: location.pathname, keys: routeOpenKeys }));

  const openKeys = useMemo(() => {
    if (manualOpenState.pathname === location.pathname) {
      return manualOpenState.keys;
    }
    return Array.from(new Set([...manualOpenState.keys, ...routeOpenKeys]));
  }, [manualOpenState, location.pathname, routeOpenKeys]);

  // 顶栏动态面包屑
  const breadcrumbItems = useMemo(() => {
    const ctx = findNavContext(resolvedSelectedKey);
    if (!ctx) return [];
    const items: Array<{ title: React.ReactNode }> = [];
    if (ctx.group) {
      items.push({ title: <span style={{ color: '#6B687C' }}>{ctx.group.label}</span> });
    }
    const subLabel = resolveSubPageLabel(location.pathname, location.search, ctx.page);
    if (subLabel) {
      items.push({
        title: (
          <a
            onClick={(e) => {
              e.preventDefault();
              navigate(ctx.page.key);
            }}
            style={{ color: '#4B485B' }}
          >
            {ctx.page.label}
          </a>
        ),
      });
      items.push({ title: <span style={{ fontWeight: 500, color: '#1F1B2E' }}>{subLabel}</span> });
    } else {
      items.push({
        title: <span style={{ fontWeight: 500, color: '#1F1B2E' }}>{ctx.page.label}</span>,
      });
    }
    return items;
  }, [resolvedSelectedKey, location.pathname, location.search, navigate]);

  const userMenuItems = [
    {
      key: 'profile',
      icon: <EditOutlined />,
      label: '个人信息',
      onClick: () => setProfileModalVisible(true),
    },
    {
      key: 'password',
      icon: <LockOutlined />,
      label: '修改密码',
      onClick: () => setPasswordModalVisible(true),
    },
    { type: 'divider' as const },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: '退出登录',
      onClick: async () => {
        try {
          await logout();
          navigate('/login');
        } catch (error) {
          console.error('Logout failed:', error);
        }
      },
    },
  ];

  const siderWidth = collapsed ? 76 : 224;

  return (
    <Layout style={{ minHeight: '100vh', background: ADMIN_BRAND_COLORS.layoutBg }}>
      <Sider
        trigger={null}
        collapsible
        collapsed={collapsed}
        width={224}
        collapsedWidth={76}
        style={{
          overflow: 'auto',
          height: '100vh',
          position: 'fixed',
          left: 0,
          top: 0,
          bottom: 0,
          background: ADMIN_BRAND_COLORS.siderBg,
          borderRight: '1px solid rgba(255, 255, 255, 0.06)',
        }}
      >
        <div
          onClick={() => navigate('/dashboard')}
          style={{
            height: 56,
            display: 'flex',
            alignItems: 'center',
            justifyContent: collapsed ? 'center' : 'flex-start',
            padding: collapsed ? '0 8px' : '0 18px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            cursor: 'pointer',
            gap: 10,
          }}
        >
          <LogoMark size={30} />
          {!collapsed && (
            <div
              style={{
                color: '#FFFFFF',
                fontWeight: 600,
                fontSize: 15,
                letterSpacing: 0.3,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {brandName}
            </div>
          )}
        </div>

        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[resolvedSelectedKey]}
          openKeys={collapsed ? undefined : openKeys}
          onOpenChange={(keys) => setManualOpenState({ pathname: location.pathname, keys })}
          items={menuItems}
          style={{
            background: ADMIN_BRAND_COLORS.siderBg,
            borderInlineEnd: 0,
            paddingTop: 8,
            paddingBottom: 16,
          }}
          onClick={({ key }) => {
            if (menuKeys.includes(key)) navigate(key);
          }}
        />
      </Sider>
      <Layout
        style={{
          marginLeft: siderWidth,
          transition: 'margin-left 0.2s ease',
          background: ADMIN_BRAND_COLORS.layoutBg,
          minHeight: '100vh',
        }}
      >
        <Header
          style={{
            height: 56,
            lineHeight: '56px',
            padding: '0 24px 0 12px',
            background: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: `1px solid ${ADMIN_BRAND_COLORS.borderSecondary}`,
            position: 'sticky',
            top: 0,
            zIndex: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Button
              type="text"
              aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed(!collapsed)}
              style={{ fontSize: 16, width: 40, height: 40 }}
            />
            <Breadcrumb items={breadcrumbItems} />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Button
              type="default"
              size="middle"
              icon={<SearchOutlined style={{ color: '#8C8A9A' }} />}
              onClick={() => setPaletteOpen(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                color: '#6B687C',
                background: '#F7F6FB',
                borderColor: ADMIN_BRAND_COLORS.borderSecondary,
                borderRadius: 8,
                paddingInline: 12,
              }}
            >
              <span>快速跳转</span>
              <kbd
                style={{
                  fontSize: 11,
                  lineHeight: '16px',
                  padding: '1px 5px',
                  borderRadius: 4,
                  background: '#FFFFFF',
                  border: `1px solid ${ADMIN_BRAND_COLORS.borderSecondary}`,
                  color: '#8C8A9A',
                  fontFamily: 'inherit',
                }}
              >
                ⌘K
              </kbd>
            </Button>

            <Dropdown menu={{ items: userMenuItems }} placement="bottomRight">
              <div
                style={{
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '4px 8px',
                  borderRadius: 8,
                }}
              >
                <Avatar
                  size="small"
                  icon={<UserOutlined />}
                  src={user?.avatar}
                  style={{ backgroundColor: ADMIN_BRAND_COLORS.primary }}
                />
                <span style={{ fontSize: 14, color: '#1F1B2E' }}>{user?.username || '用户'}</span>
              </div>
            </Dropdown>
          </div>
        </Header>

        <Content
          style={{
            padding: '20px 24px',
            minHeight: 'calc(100vh - 56px)',
            background: ADMIN_BRAND_COLORS.layoutBg,
          }}
        >
          <SetupBackBanner />
          <Outlet />
        </Content>
      </Layout>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        enabledModules={enabledModules}
      />

      <ProfileModal
        visible={profileModalVisible}
        onCancel={() => setProfileModalVisible(false)}
        onSuccess={() => setProfileModalVisible(false)}
      />
      <ChangePasswordModal
        visible={passwordModalVisible}
        onCancel={() => setPasswordModalVisible(false)}
        onSuccess={() => setPasswordModalVisible(false)}
      />
    </Layout>
  );
}
