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
  PictureOutlined,
  BgColorsOutlined,
  PartitionOutlined,
  NotificationOutlined,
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
  PictureOutlined: <PictureOutlined />,
  BgColorsOutlined: <BgColorsOutlined />,
  PartitionOutlined: <PartitionOutlined />,
  NotificationOutlined: <NotificationOutlined />,
};

// prettier-ignore
// 菜单按业务职能分十大组（2026-10-15 重组）。可见性规则：组权限(menu:<group>)
// 整组放行 OR 叶子权限(resource:read / menu:<leaf>)单项放行；permission 为 null
// 表示登录即可见（仅工作台）。权限常量唯一来源：infra/shared PERMISSIONS.MENU。
const menuConfig = [
  { key: "/dashboard", label: "工作台", icon: "DashboardOutlined", permission: null },
  {
    key: "insight",
    label: "经营洞察",
    icon: "RiseOutlined",
    permission: "menu:insight",
    children: [
      { key: "/agent-chat", label: "经营洞察助手", icon: "MessageOutlined", permission: "menu:agentchat" },
      { key: "/llm-usage", label: "AI 用量", icon: "BarChartOutlined", permission: "menu:llmusage" },
      { key: "/copilot-analytics", label: "采纳率报表", icon: "DashboardOutlined", permission: "menu:copilotanalytics" },
      { key: "/agent-runs", label: "执行审计", icon: "FileSearchOutlined", permission: "agentrun:read" },
    ],
  },
  {
    key: "customers",
    label: "客户",
    icon: "TeamOutlined",
    permission: "menu:customer",
    children: [
      { key: "/customers", label: "客户管理", icon: "UserOutlined", permission: "contact:read" },
      { key: "/segments", label: "客户分群", icon: "PartitionOutlined", permission: "segment:read" },
      { key: "/customer-tags", label: "客户标签", icon: "TagsOutlined", permission: "contacttag:read" },
      { key: "/kf/memories", label: "客户记忆", icon: "BulbOutlined", permission: "contact:read" },
    ],
  },
  {
    key: "commerce",
    label: "交易",
    icon: "ShoppingOutlined",
    permission: "menu:commerce",
    children: [
      { key: "/products", label: "商品管理", icon: "ShoppingOutlined", permission: "product:read" },
      { key: "/orders", label: "订单管理", icon: "FileTextOutlined", permission: "order:read" },
      { key: "/external-orders", label: "公域订单", icon: "FileTextOutlined", permission: "externalOrder:read" },
    ],
  },
  {
    key: "membership",
    label: "会员与积分",
    icon: "GiftOutlined",
    permission: "menu:membership",
    children: [
      { key: "/points", label: "会员积分", icon: "GiftOutlined", permission: "points:read" },
      { key: "/levels", label: "会员等级", icon: "TeamOutlined", permission: "level:read" },
      { key: "/gifts", label: "礼品管理", icon: "GiftOutlined", permission: "gift:read" },
      { key: "/coupon-templates", label: "兑换卡", icon: "CreditCardOutlined", permission: "coupon:read" },
      { key: "/coupon-records", label: "发卡记录", icon: "AuditOutlined", permission: "coupon:read" },
    ],
  },
  {
    key: "marketing",
    label: "内容与获客",
    icon: "FileTextOutlined",
    permission: "menu:marketing",
    children: [
      { key: "/articles", label: "资讯管理", icon: "FileTextOutlined", permission: "menu:articles" },
      { key: "/moment-drafts", label: "朋友圈内容", icon: "EditOutlined", permission: "menu:moment" },
      { key: "/campaigns", label: "计划群发", icon: "NotificationOutlined", permission: "campaign:read" },
      { key: "/content-assets", label: "素材库", icon: "PictureOutlined", permission: "content:read" },
      { key: "/content-tasks", label: "内容任务", icon: "BulbOutlined", permission: "content:read" },
      { key: "/style-templates", label: "风格模板", icon: "BgColorsOutlined", permission: "content:read" },
      { key: "/live-codes", label: "活码管理", icon: "QrcodeOutlined", permission: "menu:livecode" },
      { key: "/qr-material", label: "增长物料", icon: "TagOutlined", permission: "menu:material" },
      { key: "/landing-stats", label: "落地页统计", icon: "BarChartOutlined", permission: "menu:landingstats" },
    ],
  },
  {
    key: "service",
    label: "客服与销售",
    icon: "CustomerServiceOutlined",
    permission: "menu:service",
    children: [
      { key: "/kf/sessions", label: "客服会话", icon: "MessageOutlined", permission: "menu:kf" },
      { key: "/kf/accounts", label: "客服账号", icon: "CustomerServiceOutlined", permission: "menu:kf" },
      { key: "/copilot", label: "推荐话术", icon: "BulbOutlined", permission: "menu:copilot" },
      { key: "/copilot-tasks", label: "销售任务", icon: "ThunderboltOutlined", permission: "copilottask:read" },
      { key: "/knowledge", label: "知识库", icon: "BookOutlined", permission: "knowledge:read" },
      { key: "/kf/style", label: "语气风格", icon: "SoundOutlined", permission: "styleTraining:read" },
    ],
  },
  {
    key: "ai",
    label: "AI 中心",
    icon: "RobotOutlined",
    permission: "menu:ai",
    children: [
      { key: "/llm-configs", label: "LLM 接入", icon: "ApiOutlined", permission: "menu:llmconfig" },
      { key: "/agent-profiles", label: "Agent 配置", icon: "RobotOutlined", permission: "menu:agentprofile" },
      { key: "/agent-pipelines", label: "接待管线", icon: "ClusterOutlined", permission: "menu:agentpipeline" },
      { key: "/agent-triggers", label: "定时触发器", icon: "ClockCircleOutlined", permission: "menu:agenttrigger" },
      { key: "/agent-tools", label: "工具清单", icon: "ToolOutlined", permission: "menu:agentprofile" },
    ],
  },
  {
    key: "wecom",
    label: "渠道集成",
    icon: "WechatOutlined",
    permission: "menu:wecom",
    children: [
      { key: "/wecom", label: "应用配置", icon: "SettingOutlined", permission: "menu:wecom" },
      { key: "/employees", label: "员工管理", icon: "TeamOutlined", permission: "menu:employees" },
      { key: "/wecom/messages", label: "消息记录", icon: "MessageOutlined", permission: "menu:wecom" },
      { key: "/wecom/events", label: "事件记录", icon: "ThunderboltOutlined", permission: "menu:wecom" },
    ],
  },
  {
    key: "system",
    label: "系统设置",
    icon: "SettingOutlined",
    permission: "menu:settings",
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

    // permission 为 null 表示登录即可见；否则要求用户拥有该权限字符串
    const hasPerm = (permission?: string | null) =>
      !permission || user?.permissions?.includes(permission) || false;

    return items
      .filter((item) => {
        if (item.children) {
          // 组可见 = 组权限整组放行（叶子全保留），或至少一个叶子可见（细粒度放行）
          if (hasPerm(item.permission)) return true;
          return item.children.some((child: any) => hasPerm(child.permission));
        }
        return hasPerm(item.permission);
      })
      .map((item) => ({
        ...item,
        ...(item.children
          ? {
              children: hasPerm(item.permission)
                ? item.children
                : item.children.filter((child: any) => hasPerm(child.permission)),
            }
          : {}),
      }));
  };

  const menuItems = useMemo(
    () => filterMenuByPermission(allMenuItems),
    [allMenuItems, filterMenuByPermission],
  );

  // 子路径（如 /settings/base）也高亮对应的菜单项
  const menuKeys: string[] = menuItems.flatMap((item: any) =>
    item.children?.length ? item.children.map((c: any) => c.key) : [item.key],
  );
  const resolvedSelectedKey =
    menuKeys.find((key) => location.pathname === key || location.pathname.startsWith(`${key}/`)) ??
    location.pathname;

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
          selectedKeys={[resolvedSelectedKey]}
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
