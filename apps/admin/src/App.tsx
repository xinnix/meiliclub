import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Refine } from '@refinedev/core';
import { ConfigProvider, App as AntApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useState } from 'react';
import { ADMIN_NAV_PAGES } from '@meiliclub/shared';
import { dataProvider, queryClient } from './shared/dataProvider';
import { authProvider, AuthProvider, RequirePermission } from './shared/auth';
import { adminTheme } from './shared/theme/adminTheme';
import { LoginPage, SessionExpiredPage, NotFoundPage } from './modules/auth';
import { AdminLayout } from './shared/layouts';
import { AdminListPage, AdminDetailPage } from './modules/admin';
import { RoleListPage, RoleDetailPage } from './modules/role';
import { NotifyLogsHubPage } from './modules/notify';
import {
  SettingsLayout,
  OverviewSettingsPage,
  BaseSettingsPage,
  MasterdataSettingsPage,
  WechatSettingsPage,
  PaymentSettingsPage,
  AiSettingsPage,
  ItemcodeSettingsPage,
  DataResetPage,
} from './modules/settings';
import { CouponsHubPage } from './modules/coupon';
import { ExternalOrderListPage } from './modules/external-order';
import { SessionChatPage, KfAccountListPage, KfWorkbenchHubPage } from './modules/kf';
import {
  CustomerListPage,
  CustomerDetailPage,
  CustomerTagsHubPage,
  CustomerMemoriesHubPage,
  PointsHubPage,
} from './modules/customer';
import { CampaignListPage } from './modules/campaign';
import { MarketingAutomationHubPage, WelcomeGiftListPage } from './modules/marketing';
import { AgentTriggersHubPage } from './modules/agent-trigger/pages/AgentTriggersHubPage';
import { DashboardPage } from './modules/dashboard';
import { SetupPage } from './modules/setup';
import { InsightBoardPage, StoreHealthPage } from './modules/insight';
import { OpsBoardHubPage } from './modules/opsboard';
import { OrderDetailPage, ProductsHubPage, OrdersHubPage } from './modules/product';
import { SkinReportListPage } from './modules/skin';
import { ArticlesHubPage } from './modules/article';
import { StoreListPage, StoreDetailPage } from './modules/store';
import { ChannelBindingListPage, ChannelOrgHubPage } from './modules/channel';
import { MerchantListPage } from './modules/merchant';
import { RuleListPage, LedgersHubPage, ProfitSharingHubPage } from './modules/settlement';
import { ItemcodeClaimListPage, ItemcodeInboxHubPage } from './modules/itemcode';
import { PosPage } from './modules/pos';
import { LiveCodesPage } from './modules/growth/live-code';
import { AcquisitionLinkListPage } from './modules/growth/acquisition-link';
import { StaffTasksHubPage } from './modules/copilot';
import { KnowledgeListPage } from './modules/knowledge';
import { ContentStudioHubPage } from './modules/content';
import {
  StyleBatchListPage,
  StyleBatchCreatePage,
  StyleBatchDetailPage,
} from './modules/style-training';
import { AgentProfilePageWithTools } from './modules/agent-profile';
import { AgentChatPage } from './modules/agent-chat';
import { useMessageInitializer } from './shared/hooks/useMessageInitializer';

// ============================================
// 路由表：路径 → 页面元素
//
// 菜单结构、模块开关与可见权限由 shared ADMIN_NAV 定义（单一来源）；
// 本文件只声明「路由路径 → 渲染哪个组件」，路径必须与 ADMIN_NAV 的 key 对齐（由
// admin-routes.spec.ts 与 API 的 AdminNavConsistencyService 双向校验）。
// ============================================
const PAGE_ELEMENTS: Record<string, React.ReactElement> = {
  '/dashboard': <DashboardPage />,
  // 经营分析
  '/insight': <InsightBoardPage />,
  '/opsboard': <OpsBoardHubPage />,
  '/agent-chat': <AgentChatPage />,
  // 客户与会员
  '/customers': <CustomerListPage />,
  '/customer-tags': <CustomerTagsHubPage />,
  '/customer-memories': <CustomerMemoriesHubPage />,
  '/points': <PointsHubPage />,
  '/skin-reports': <SkinReportListPage />,
  // 门店与渠道
  '/stores': <StoreListPage />,
  '/store-health': <StoreHealthPage />,
  '/channel-org': <ChannelOrgHubPage />,
  '/channel-bindings': <ChannelBindingListPage />,
  '/live-codes': <LiveCodesPage />,
  '/acquisition-links': <AcquisitionLinkListPage />,
  // 商品与交易
  '/products': <ProductsHubPage />,
  '/orders': <OrdersHubPage />,
  '/itemcode/claims': <ItemcodeClaimListPage />,
  '/pos': <PosPage />,
  '/external-orders': <ExternalOrderListPage />,
  // 资金与分账
  '/merchants': <MerchantListPage />,
  '/settlement/rules': <RuleListPage />,
  '/settlement/ledgers': <LedgersHubPage />,
  '/settlement/profit-sharing': <ProfitSharingHubPage />,
  // 营销与内容
  '/welcome-gifts': <WelcomeGiftListPage />,
  '/coupon-templates': <CouponsHubPage />,
  '/marketing-strategies': <MarketingAutomationHubPage />,
  '/campaigns': <CampaignListPage />,
  '/articles': <ArticlesHubPage />,
  '/content-tasks': <ContentStudioHubPage />,
  // 协同与客服
  '/kf/sessions': <KfWorkbenchHubPage />,
  '/copilot-tasks': <StaffTasksHubPage />,
  '/kf/accounts': <KfAccountListPage />,
  '/kf/style': <StyleBatchListPage />,
  // AI 与自动化
  '/agent-profiles': <AgentProfilePageWithTools />,
  '/knowledge': <KnowledgeListPage />,
  '/agent-triggers': <AgentTriggersHubPage />,
  // 系统与集成（'/settings' 由下方显式嵌套路由块统一挂载）
  '/setup': <SetupPage />,
  '/itemcode/inbox': <ItemcodeInboxHubPage />,
  '/notify/records': <NotifyLogsHubPage />,
  '/admins': <AdminListPage />,
  '/roles': <RoleListPage />,
};

/** 路径 → ADMIN_NAV 页面定义（用于路由守卫的权限判定） */
const NAV_PAGE = Object.fromEntries(ADMIN_NAV_PAGES.map((p) => [p.key, p]));

/** ADMIN_NAV 驱动的路由（顺序即菜单顺序） */
const ADMIN_ROUTES = ADMIN_NAV_PAGES.filter((page) => PAGE_ELEMENTS[page.key]).map((page) => ({
  path: page.key,
  page,
  element: PAGE_ELEMENTS[page.key],
}));

/** Phase 1 合并/更名的旧路由 → 新聚合路由重定向清单（保留历史书签与外链兼容） */
const LEGACY_REDIRECTS: ReadonlyArray<{ from: string; to: string }> = [
  // 经营分析
  { from: 'copilot', to: '/opsboard?tab=copilot' },
  { from: 'copilot-analytics', to: '/opsboard?tab=copilot' },
  { from: 'llm-usage', to: '/opsboard?tab=usage' },
  // 客户与会员
  { from: 'segments', to: '/customer-tags?tab=segments' },
  { from: 'kf/memories', to: '/customer-memories?tab=memories' },
  { from: 'preference-questions', to: '/customer-memories?tab=preferences' },
  { from: 'levels', to: '/points?tab=levels' },
  { from: 'gifts', to: '/points?tab=gifts' },
  // 门店与渠道
  { from: 'itemcode/stores', to: '/stores' },
  { from: 'employees', to: '/channel-org?tab=employees' },
  { from: 'beautician-pairing', to: '/channel-org?tab=beauticians' },
  { from: 'itemcode/experts', to: '/channel-org?tab=beauticians' },
  { from: 'guide-stores', to: '/channel-org?tab=dealers-guides' },
  { from: 'itemcode/dealers', to: '/channel-org?tab=dealers-guides' },
  { from: 'wecom-dept-mapping', to: '/channel-org?tab=dept-mapping' },
  { from: 'live-code-batch', to: '/live-codes?tab=store' },
  { from: 'area-codes', to: '/live-codes?tab=area' },
  { from: 'welcome-settings', to: '/live-codes?tab=welcome' },
  { from: 'qr-material', to: '/live-codes?tab=material' },
  // 商品与交易
  { from: 'skin-service-items', to: '/products?tab=services' },
  { from: 'itemcode/products', to: '/products?tab=itemcode' },
  { from: 'itemcode/categories', to: '/products?tab=itemcode' },
  { from: 'store-visits', to: '/orders?tab=store-visits' },
  // 资金与分账
  { from: 'settlement/statements', to: '/settlement/ledgers?tab=statements' },
  { from: 'settlement/profit-sharing/returns', to: '/settlement/profit-sharing?tab=returns' },
  { from: 'settlement/profit-sharing/bills', to: '/settlement/profit-sharing?tab=bills' },
  // 营销与内容
  { from: 'coupon-records', to: '/coupon-templates?tab=records' },
  { from: 'marketing-runs', to: '/marketing-strategies?tab=runs' },
  { from: 'referral-relations', to: '/marketing-strategies?tab=referrals' },
  { from: 'article-comments', to: '/articles?tab=comments' },
  { from: 'skin-tips', to: '/articles?tab=skin-tips' },
  { from: 'moment-drafts', to: '/content-tasks?tab=moments' },
  { from: 'content-assets', to: '/content-tasks?tab=assets' },
  { from: 'style-templates', to: '/content-tasks?tab=templates' },
  // 协同与客服
  { from: 'kf/queue', to: '/kf/sessions?tab=queue' },
  { from: 'staff-task-rules', to: '/copilot-tasks?tab=rules' },
  { from: 'service-scenarios', to: '/copilot-tasks?tab=rules' },
  // AI 与自动化
  { from: 'agent-tools', to: '/agent-profiles?tab=tools' },
  { from: 'agent-runs', to: '/agent-triggers?tab=runs' },
  // 系统与集成
  { from: 'system', to: '/settings/overview' },
  { from: 'kf/settings', to: '/settings/wechat' },
  { from: 'wecom', to: '/settings/wechat' },
  { from: 'llm-configs', to: '/settings/ai' },
  { from: 'itemcode/sync', to: '/settings/itemcode' },
  { from: 'itemcode/events', to: '/itemcode/inbox?tab=dead-letter' },
  { from: 'wecom/events', to: '/notify/records?tab=events' },
  { from: 'wecom/messages', to: '/notify/records?tab=messages' },
];

function App() {
  const [isReady] = useState(true);

  if (!isReady) {
    return null;
  }

  return (
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <ConfigProvider locale={zhCN} theme={adminTheme}>
          <AntApp>
            <AppContent />
          </AntApp>
        </ConfigProvider>
      </QueryClientProvider>
    </BrowserRouter>
  );
}

function AppContent() {
  const { message: messageApi } = AntApp.useApp();

  useMessageInitializer();

  return (
    <AuthProvider>
      <Refine
        dataProvider={dataProvider}
        authProvider={authProvider}
        notificationProvider={{
          open: (params) => {
            if (params.type === 'success') {
              messageApi.success(params.message);
            } else if (params.type === 'error') {
              messageApi.error(params.message);
            }
          },
          close: () => {},
        }}
        options={{
          reactQuery: {
            clientConfig: queryClient,
          },
        }}
        resources={[
          { name: 'admin', list: '/admins' },
          { name: 'role', list: '/roles' },
          { name: 'wecom.message', list: '/notify/records' },
          { name: 'wecom.event', list: '/notify/records' },
          { name: 'notify', list: '/notify/records' },
          { name: 'customer', list: '/customers' },
          { name: 'segment', list: '/customer-tags' },
          { name: 'campaign', list: '/campaigns' },
          { name: 'marketing.strategy', list: '/marketing-strategies' },
          { name: 'marketing.run', list: '/marketing-strategies' },
          { name: 'referral.relation', list: '/marketing-strategies' },
          { name: 'wechatKf.contactMemory', list: '/customer-memories' },
          { name: 'wechatKf.session', list: '/kf/sessions' },
          { name: 'product', list: '/products' },
          { name: 'productCategory', list: '/products' },
          { name: 'skinServiceItem', list: '/products' },
          { name: 'serviceCategory', list: '/products' },
          { name: 'skinTip', list: '/articles' },
          { name: 'skinReport', list: '/skin-reports' },
          { name: 'order', list: '/orders' },
          { name: 'externalOrder', list: '/external-orders' },
          { name: 'store', list: '/stores' },
          { name: 'itemcode', list: '/settings/itemcode' },
          { name: 'article', list: '/articles' },
          { name: 'points.gift', list: '/points' },
          { name: 'points.level', list: '/points' },
          { name: 'employee', list: '/channel-org' },
          { name: 'liveCode', list: '/live-codes' },
          { name: 'areaCode', list: '/live-codes' },
          { name: 'storeGroupCode', list: '/live-codes' },
          { name: 'acquisitionLink', list: '/acquisition-links' },
          { name: 'moment', list: '/content-tasks' },
          { name: 'contactTag', list: '/customer-tags' },
          { name: 'tagDef', list: '/customer-tags' },
          { name: 'copilotTask', list: '/copilot-tasks' },
          { name: 'staffTaskRule', list: '/copilot-tasks' },
          { name: 'serviceScenario', list: '/copilot-tasks' },
          { name: 'settings', list: '/settings' },
          { name: 'system', list: '/settings/overview' },
          { name: 'agentProfile', list: '/agent-profiles' },
          { name: 'agentTrigger', list: '/agent-triggers' },
          { name: 'agentRun', list: '/agent-triggers' },
          { name: 'llmConfig', list: '/settings/ai' },
          { name: 'contentAsset', list: '/content-tasks' },
          { name: 'contentTask', list: '/content-tasks' },
          { name: 'contentStyleTemplate', list: '/content-tasks' },
        ]}
      >
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/unauthorized" element={<SessionExpiredPage />} />
          <Route path="/" element={<AdminLayout />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            {ADMIN_ROUTES.map(({ path, page, element }) => (
              <Route
                key={path}
                path={path.replace(/^\//, '')}
                element={<RequirePermission page={page}>{element}</RequirePermission>}
              />
            ))}

            {/* —— 以下为 ADMIN_NAV 之外的子页面：详情/创建页与其所属列表页同权 —— */}
            <Route
              path="customers/:id"
              element={
                <RequirePermission page={NAV_PAGE['/customers']}>
                  <CustomerDetailPage />
                </RequirePermission>
              }
            />
            <Route
              path="stores/:id"
              element={
                <RequirePermission page={NAV_PAGE['/stores']}>
                  <StoreDetailPage />
                </RequirePermission>
              }
            />
            <Route
              path="kf/sessions/:id"
              element={
                <RequirePermission page={NAV_PAGE['/kf/sessions']}>
                  <SessionChatPage />
                </RequirePermission>
              }
            />
            <Route
              path="kf/style/new"
              element={
                <RequirePermission page={NAV_PAGE['/kf/style']}>
                  <StyleBatchCreatePage />
                </RequirePermission>
              }
            />
            <Route
              path="kf/style/:id"
              element={
                <RequirePermission page={NAV_PAGE['/kf/style']}>
                  <StyleBatchDetailPage />
                </RequirePermission>
              }
            />
            <Route
              path="orders/:id"
              element={
                <RequirePermission page={NAV_PAGE['/orders']}>
                  <OrderDetailPage />
                </RequirePermission>
              }
            />
            <Route
              path="admins/:id"
              element={
                <RequirePermission page={NAV_PAGE['/admins']}>
                  <AdminDetailPage />
                </RequirePermission>
              }
            />
            <Route
              path="roles/:id"
              element={
                <RequirePermission page={NAV_PAGE['/roles']}>
                  <RoleDetailPage />
                </RequirePermission>
              }
            />

            {/* —— 旧路由重定向兼容层（所有合并/改名的旧路由均保留 replace 跳转） —— */}
            {LEGACY_REDIRECTS.map(({ from, to }) => (
              <Route key={from} path={from} element={<Navigate to={to} replace />} />
            ))}

            {/* —— 系统设置 7 Tab 嵌套路由 —— */}
            <Route
              path="settings"
              element={
                <RequirePermission page={NAV_PAGE['/settings']}>
                  <SettingsLayout />
                </RequirePermission>
              }
            >
              <Route index element={<Navigate to="/settings/overview" replace />} />
              <Route path="overview" element={<OverviewSettingsPage />} />
              <Route path="wechat" element={<WechatSettingsPage />} />
              <Route path="payment" element={<PaymentSettingsPage />} />
              <Route path="ai" element={<AiSettingsPage />} />
              <Route path="itemcode" element={<ItemcodeSettingsPage />} />
              <Route path="base" element={<BaseSettingsPage />} />
              <Route path="masterdata" element={<MasterdataSettingsPage />} />
              <Route path="reset-data" element={<DataResetPage />} />
              {/* 旧设置子路径重定向 */}
              <Route path="kf" element={<Navigate to="/settings/wechat" replace />} />
              <Route path="rules" element={<Navigate to="/settings/base" replace />} />
              <Route path="business" element={<Navigate to="/settings/base" replace />} />
              <Route path="system" element={<Navigate to="/settings/overview" replace />} />
              <Route path="*" element={<Navigate to="/settings/overview" replace />} />
            </Route>
          </Route>
          <Route path="/404" element={<NotFoundPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Refine>
    </AuthProvider>
  );
}

export default App;
