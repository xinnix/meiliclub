import { Layout, Menu, Dropdown, Avatar, Button } from 'antd';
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
  FileSearchOutlined,
  ClusterOutlined,
  WechatOutlined,
  MessageOutlined,
  ThunderboltOutlined,
  TeamOutlined,
  ShoppingOutlined,
  FileTextOutlined,
  DashboardOutlined,
  TagsOutlined,
  TagOutlined,
  GiftOutlined,
  QrcodeOutlined,
  EnvironmentOutlined,
  SyncOutlined,
  BarChartOutlined,
  CustomerServiceOutlined,
  BulbOutlined,
  BookOutlined,
  CreditCardOutlined,
  AuditOutlined,
  ApiOutlined,
  ToolOutlined,
  PictureOutlined,
  BgColorsOutlined,
  PartitionOutlined,
  NotificationOutlined,
  SoundOutlined,
  RocketOutlined,
  IdcardOutlined,
  FundOutlined,
  ShopOutlined,
  HighlightOutlined,
  ScanOutlined,
  ShareAltOutlined,
  FieldTimeOutlined,
  FormOutlined,
  ScheduleOutlined,
  InboxOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { useState, useMemo } from 'react';
import {
  ADMIN_NAV,
  canSeeNavPage,
  isNavGroup,
  resolveNavOpenKeys,
  resolveNavSelectedKey,
  type AdminNavEntry,
} from '@meiliclub/shared';
import { useAuth } from '../auth';
import { ProfileModal } from '../components/ProfileModal';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { LogoMark } from '../components/LogoMark';
import type { LooseValue } from '../../types/api';

const { Header, Sider, Content } = Layout;

const iconMap: Record<string, React.ReactNode> = {
  DashboardOutlined: <DashboardOutlined />,
  ClockCircleOutlined: <ClockCircleOutlined />,
  FileSearchOutlined: <FileSearchOutlined />,
  EditOutlined: <EditOutlined />,
  RobotOutlined: <RobotOutlined />,
  ClusterOutlined: <ClusterOutlined />,
  SafetyCertificateOutlined: <SafetyCertificateOutlined />,
  SettingOutlined: <SettingOutlined />,
  UserOutlined: <UserOutlined />,
  WechatOutlined: <WechatOutlined />,
  MessageOutlined: <MessageOutlined />,
  ThunderboltOutlined: <ThunderboltOutlined />,
  TeamOutlined: <TeamOutlined />,
  ShoppingOutlined: <ShoppingOutlined />,
  FileTextOutlined: <FileTextOutlined />,
  TagsOutlined: <TagsOutlined />,
  GiftOutlined: <GiftOutlined />,
  QrcodeOutlined: <QrcodeOutlined />,
  EnvironmentOutlined: <EnvironmentOutlined />,
  SyncOutlined: <SyncOutlined />,
  TagOutlined: <TagOutlined />,
  BarChartOutlined: <BarChartOutlined />,
  CustomerServiceOutlined: <CustomerServiceOutlined />,
  BulbOutlined: <BulbOutlined />,
  BookOutlined: <BookOutlined />,
  CreditCardOutlined: <CreditCardOutlined />,
  AuditOutlined: <AuditOutlined />,
  ApiOutlined: <ApiOutlined />,
  ToolOutlined: <ToolOutlined />,
  PictureOutlined: <PictureOutlined />,
  BgColorsOutlined: <BgColorsOutlined />,
  PartitionOutlined: <PartitionOutlined />,
  NotificationOutlined: <NotificationOutlined />,
  SoundOutlined: <SoundOutlined />,
  RocketOutlined: <RocketOutlined />,
  IdcardOutlined: <IdcardOutlined />,
  FundOutlined: <FundOutlined />,
  ShopOutlined: <ShopOutlined />,
  HighlightOutlined: <HighlightOutlined />,
  ScanOutlined: <ScanOutlined />,
  ShareAltOutlined: <ShareAltOutlined />,
  FieldTimeOutlined: <FieldTimeOutlined />,
  FormOutlined: <FormOutlined />,
  ScheduleOutlined: <ScheduleOutlined />,
  InboxOutlined: <InboxOutlined />,
  StopOutlined: <StopOutlined />,
};

const icon = (name: string) => iconMap[name] ?? <SettingOutlined />;

/**
 * 菜单完全由 shared `ADMIN_NAV` 派生（菜单 / 路由 / 角色勾选树三处同源）。
 *
 * 可见性判定只有一条：`canSeeNavPage(page, user)`——持有该页 permission 即可见。
 * 不存在「组权限整组放行」（旧 `menu:<group>` 会让无叶子权限的页面出现在菜单里、
 * 点进去又 403，2026-10-25 已废弃）。
 */
export function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [profileModalVisible, setProfileModalVisible] = useState(false);
  const [passwordModalVisible, setPasswordModalVisible] = useState(false);

  const menuItems = useMemo((): MenuProps['items'] => {
    const buildLeaf = (page: AdminNavEntry & { key: string }) => ({
      key: page.key,
      icon: icon((page as LooseValue).icon),
      label: (page as LooseValue).label,
    });

    return ADMIN_NAV.flatMap((entry): NonNullable<MenuProps['items']> => {
      if (!isNavGroup(entry)) {
        return canSeeNavPage(entry, user) ? [buildLeaf(entry)] : [];
      }

      const visiblePages = entry.pages.filter((page) => canSeeNavPage(page, user));
      if (visiblePages.length === 0) return [];

      // 有 sections 的组用 ItemGroup 二级分区（如「系统设置 → 运维 / 账号与权限」）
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

        // 未声明 section 的页面归入组默认区（放在最前）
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
  }, [user]);

  const menuKeys = useMemo(
    () => ADMIN_NAV.flatMap((e) => (isNavGroup(e) ? e.pages.map((p) => p.key) : [e.key])),
    [],
  );
  const resolvedSelectedKey = resolveNavSelectedKey(location.pathname);
  const defaultOpenKeys = useMemo(() => resolveNavOpenKeys(location.pathname), [location.pathname]);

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

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider
        trigger={null}
        collapsible
        collapsed={collapsed}
        style={{
          overflow: 'auto',
          height: '100vh',
          position: 'fixed',
          left: 0,
          top: 0,
          bottom: 0,
        }}
      >
        <div
          style={{
            height: 64,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: collapsed ? '8px' : '16px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
          }}
        >
          {collapsed ? (
            <LogoMark />
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <LogoMark />
              <div style={{ color: '#fff', fontWeight: 600, fontSize: 16, whiteSpace: 'nowrap' }}>
                商家工作台
              </div>
            </div>
          )}
        </div>

        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[resolvedSelectedKey]}
          defaultOpenKeys={defaultOpenKeys}
          items={menuItems}
          onClick={({ key }) => {
            if (menuKeys.includes(key)) navigate(key);
          }}
        />
      </Sider>
      <Layout style={{ marginLeft: collapsed ? 80 : 200, transition: 'all 0.2s' }}>
        <Header
          style={{
            padding: '0 24px',
            background: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            boxShadow: '0 1px 4px rgba(0,21,41,.08)',
          }}
        >
          <Button
            type="text"
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={() => setCollapsed(!collapsed)}
            style={{ fontSize: 16, width: 64, height: 64 }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Dropdown menu={{ items: userMenuItems }} placement="bottomRight">
              <div style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Avatar size="small" icon={<UserOutlined />} src={user?.avatar} />
                <span style={{ fontSize: 14 }}>{user?.username || '用户'}</span>
              </div>
            </Dropdown>
          </div>
        </Header>
        <Content
          style={{
            margin: '24px 16px',
            padding: 24,
            minHeight: 280,
            background: '#fff',
            borderRadius: 8,
          }}
        >
          <Outlet />
        </Content>
      </Layout>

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
