import { Layout, Menu, Dropdown, Avatar, Button } from 'antd';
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
  RiseOutlined,
  QrcodeOutlined,
  BarChartOutlined,
  CustomerServiceOutlined,
  BulbOutlined,
  BookOutlined,
  CreditCardOutlined,
  AuditOutlined,
  ApiOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import { useState, useMemo } from 'react';
import { useAuth } from '../auth';
import { ProfileModal } from '../components/ProfileModal';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import { LogoMark } from '../components/LogoMark';

const { Header, Sider, Content } = Layout;

const iconMap: Record<string, React.ReactNode> = {
  DashboardOutlined: <DashboardOutlined />,
  ClockCircleOutlined: <ClockCircleOutlined />,
  FileSearchOutlined: <FileSearchOutlined />,
  AppstoreOutlined: <SettingOutlined />,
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
  RiseOutlined: <RiseOutlined />,
  QrcodeOutlined: <QrcodeOutlined />,
  TagOutlined: <TagOutlined />,
  BarChartOutlined: <BarChartOutlined />,
  CustomerServiceOutlined: <CustomerServiceOutlined />,
  BulbOutlined: <BulbOutlined />,
  BookOutlined: <BookOutlined />,
  CreditCardOutlined: <CreditCardOutlined />,
  AuditOutlined: <AuditOutlined />,
  ApiOutlined: <ApiOutlined />,
  ToolOutlined: <ToolOutlined />,
};

// prettier-ignore
const menuConfig = [
  { key: "/dashboard", label: "工作台", icon: "DashboardOutlined", permission: null },
  {
    key: "/agent-chat",
    label: "经营洞察助手",
    icon: "MessageOutlined",
    permission: "menu:agentchat",
  },
  {
    key: "commerce",
    label: "商品订单",
    icon: "ShoppingOutlined",
    permission: null,
    children: [
      { key: "/products", label: "商品管理", icon: "ShoppingOutlined", permission: null },
      { key: "/orders", label: "订单管理", icon: "FileTextOutlined", permission: null },
      { key: "/external-orders", label: "公域订单", icon: "FileTextOutlined", permission: null },
    ],
  },
  {
    key: "content",
    label: "内容运营",
    icon: "FileTextOutlined",
    permission: null,
    children: [
      { key: "/articles", label: "资讯管理", icon: "FileTextOutlined", permission: "menu:articles" },
    ],
  },
  {
    key: "customers",
    label: "客户经营",
    icon: "TeamOutlined",
    permission: null,
    children: [
      { key: "/customers", label: "客户管理", icon: "UserOutlined", permission: null },
      { key: "/customer-tags", label: "客户标签", icon: "TagsOutlined", permission: null },
      { key: "/users", label: "小程序用户", icon: "UserOutlined", permission: null },
    ],
  },
  {
    key: "membership",
    label: "会员与积分",
    icon: "GiftOutlined",
    permission: null,
    children: [
      { key: "/points", label: "会员积分", icon: "GiftOutlined", permission: null },
      { key: "/levels", label: "会员等级", icon: "TeamOutlined", permission: null },
      { key: "/gifts", label: "礼品管理", icon: "GiftOutlined", permission: null },
      { key: "/coupon-templates", label: "兑换卡", icon: "CreditCardOutlined", permission: null },
      { key: "/coupon-records", label: "发卡记录", icon: "AuditOutlined", permission: null },
    ],
  },
  {
    key: "growth",
    label: "获客增长",
    icon: "RiseOutlined",
    permission: null,
    children: [
      { key: "/live-codes", label: "活码管理", icon: "QrcodeOutlined", permission: "menu:livecode" },
      { key: "/qr-material", label: "增长物料", icon: "TagOutlined", permission: "menu:material" },
      { key: "/landing-stats", label: "落地页统计", icon: "BarChartOutlined", permission: null },
    ],
  },
  {
    key: "service",
    label: "客服运营",
    icon: "RobotOutlined",
    permission: null,
    children: [
      { key: "/kf/sessions", label: "客服会话", icon: "MessageOutlined", permission: "menu:kf" },
      { key: "/kf/accounts", label: "客服账号", icon: "CustomerServiceOutlined", permission: "menu:kf" },
      { key: "/copilot", label: "推荐话术", icon: "BulbOutlined", permission: null },
      { key: "/copilot-tasks", label: "销售任务", icon: "ThunderboltOutlined", permission: null },
      { key: "/knowledge", label: "知识库", icon: "BookOutlined", permission: null },
    ],
  },
  {
    key: "ai",
    label: "AI 能力配置",
    icon: "RobotOutlined",
    permission: null,
    children: [
      { key: "/llm-configs", label: "LLM 接入", icon: "ApiOutlined", permission: "menu:llmconfig" },
      { key: "/agent-profiles", label: "Agent 配置", icon: "RobotOutlined", permission: "menu:agentprofile" },
      { key: "/agent-pipelines", label: "接待管线", icon: "ClusterOutlined", permission: "menu:agentpipeline" },
      { key: "/agent-triggers", label: "定时触发器", icon: "ClockCircleOutlined", permission: "menu:agenttrigger" },
      { key: "/agent-runs", label: "执行审计", icon: "FileSearchOutlined", permission: "menu:agenttrigger" },
      { key: "/agent-tools", label: "工具清单", icon: "ToolOutlined", permission: "menu:agentprofile" },
      { key: "/llm-usage", label: "AI 用量", icon: "BarChartOutlined", permission: "menu:llmusage" },
    ],
  },
  {
    key: "wecom",
    label: "企业微信",
    icon: "WechatOutlined",
    permission: null,
    children: [
      { key: "/wecom", label: "应用配置", icon: "SettingOutlined", permission: "menu:wecom" },
      { key: "/employees", label: "员工管理", icon: "TeamOutlined", permission: "menu:wecom" },
      { key: "/wecom/messages", label: "消息记录", icon: "MessageOutlined", permission: "menu:wecom" },
      { key: "/wecom/events", label: "事件记录", icon: "ThunderboltOutlined", permission: "menu:wecom" },
      { key: "/moment-drafts", label: "朋友圈内容", icon: "EditOutlined", permission: "menu:moment" },
    ],
  },
  {
    key: "system",
    label: "系统设置",
    icon: "SettingOutlined",
    permission: null,
    children: [
      { key: "/system", label: "系统体检", icon: "ApiOutlined", permission: "menu:settings" },
      { key: "/settings", label: "平台参数", icon: "SettingOutlined", permission: "menu:settings" },
      { key: "/admins", label: "管理员", icon: "SafetyCertificateOutlined", permission: "menu:admins" },
      { key: "/roles", label: "角色权限", icon: "TeamOutlined", permission: "menu:roles" },
    ],
  },
];

export function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [profileModalVisible, setProfileModalVisible] = useState(false);
  const [passwordModalVisible, setPasswordModalVisible] = useState(false);

  const allMenuItems = menuConfig.map((group) => {
    const base: any = {
      key: group.key,
      icon: iconMap[group.icon] || <SettingOutlined />,
      label: group.label,
    };
    if ('children' in group && group.children) {
      base.children = group.children.map((item: any) => ({
        key: item.key,
        permission: item.permission,
        icon: iconMap[item.icon] || <SettingOutlined />,
        label: item.label,
        onClick: () => navigate(item.key),
      }));
    } else {
      base.permission = group.permission;
      base.onClick = () => navigate(group.key);
    }
    return base;
  });

  const filterMenuByPermission = (items: any[]): any[] => {
    const hasSuperAdminRole = user?.roles?.some((r: any) => r?.slug === 'super_admin') || false;
    if (hasSuperAdminRole) return items;

    return items
      .filter((item) => {
        if (item.children) {
          return filterMenuByPermission(item.children).length > 0;
        }
        if (!item.permission) return true;
        return user?.permissions?.includes(item.permission) || false;
      })
      .map((item) => ({
        ...item,
        ...(item.children ? { children: filterMenuByPermission(item.children) } : {}),
      }));
  };

  const menuItems = useMemo(
    () => filterMenuByPermission(allMenuItems),
    [allMenuItems, filterMenuByPermission],
  );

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

  const getDefaultOpenKeys = () => {
    for (const group of menuConfig) {
      if (group.children && group.children.some((item) => location.pathname.startsWith(item.key))) {
        return [group.key];
      }
    }
    return [];
  };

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
          selectedKeys={[location.pathname]}
          defaultOpenKeys={getDefaultOpenKeys()}
          items={menuItems}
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
