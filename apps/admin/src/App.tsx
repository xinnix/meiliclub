import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Refine } from '@refinedev/core';
import { ConfigProvider, App as AntApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useState } from 'react';
import { dataProvider } from './shared/dataProvider';
import { authProvider, AuthProvider } from './shared/auth';
import { LoginPage, SessionExpiredPage, NotFoundPage } from './modules/auth';
import { AdminLayout } from './shared/layouts';
import { RequirePermission } from './shared/auth';
import { ADMIN_NAV_PAGES } from '@meiliclub/shared';
import { AdminListPage, AdminDetailPage } from './modules/admin';
import { RoleListPage, RoleDetailPage } from './modules/role';
import { WecomMessageListPage, WecomEventListPage } from './modules/wecom';
import { NotifyRecordListPage } from './modules/notify';
import {
  SettingsLayout,
  OverviewSettingsPage,
  BaseSettingsPage,
  WechatSettingsPage,
  PaymentSettingsPage,
  KfSettingsPage,
  AiSettingsPage,
  BusinessSettingsPage,
  ItemcodeSettingsPage,
} from './modules/settings';
import { SystemHealthPage } from './modules/system';
import { PreferenceQuestionsPage } from './modules/preference-questions';
import { CouponTemplateListPage, CouponRecordListPage } from './modules/coupon';
import { ExternalOrderListPage } from './modules/external-order';
import {
  SessionListPage,
  SessionChatPage,
  KfAccountListPage,
  ContactMemoryListPage,
  EscalationQueuePage,
} from './modules/kf';
import { CustomerListPage } from './modules/customer';
import { SegmentListPage } from './modules/segment';
import { CampaignListPage } from './modules/campaign';
import { MarketingStrategyListPage, MarketingRunListPage } from './modules/marketing';
import { ReferralRelationListPage } from './modules/referral';
import { LlmUsagePage } from './modules/llm-usage/pages/LlmUsagePage';
import { AgentTriggerListPage } from './modules/agent-trigger/pages/AgentTriggerListPage';
import { AgentRunListPage } from './modules/agent-trigger/pages/AgentRunListPage';
import { DashboardPage } from './modules/dashboard';
import { InsightBoardPage } from './modules/insight';
import { OpsBoardPage } from './modules/opsboard';
import { ProductListPage, OrderListPage, OrderDetailPage } from './modules/product';
import { SkinServiceItemListPage, SkinTipListPage } from './modules/skin';
import { ArticleListPage, ArticleCommentListPage } from './modules/article';
import { GiftListPage, MembershipLevelListPage } from './modules/gift';
import { StoreListPage } from './modules/store';
import {
  ChannelBindingListPage,
  BeauticianPairingPage,
  WecomDeptMappingPage,
  StoreVisitListPage,
  GuideStoresPage,
} from './modules/channel';
import { MerchantListPage } from './modules/merchant';
import {
  RuleListPage,
  LedgerListPage,
  StatementListPage,
  ProfitSharingOrderListPage,
  ProfitSharingReturnListPage,
  ProfitSharingBillListPage,
} from './modules/settlement';
import {
  ItemcodeSyncStatusPage,
  ItemcodeDealerListPage,
  ItemcodeStoreListPage,
  ItemcodeExpertListPage,
  ItemcodeProductListPage,
  ItemcodeCategoryListPage,
  ItemcodeClaimListPage,
  ItemcodeInboxListPage,
  ItemcodeEventListPage,
} from './modules/itemcode';
import { PosPage } from './modules/pos';
import { EmployeeListPage } from './modules/employee';
import { CustomerTagsPage } from './modules/customer/tags';
import { MemberPointsPage } from './modules/customer/points';
import { LiveCodesPage } from './modules/growth/live-code';
import { WelcomeSettingsPage } from './modules/growth/welcome-settings';
import { AreaCodeListPage } from './modules/growth/area-code';
import { QrMaterialPage } from './modules/growth/pages/QrMaterialPage';
import { MomentDraftListPage } from './modules/moment';
import { CopilotReportPage } from './modules/copilot';
import { CopilotTaskListPage } from './modules/copilot/tasks';
import { StaffTaskRuleListPage } from './modules/staff-task-rules';
import { KnowledgeListPage } from './modules/knowledge';
import {
  ContentAssetListPage,
  ContentTaskListPage,
  StyleTemplateListPage,
} from './modules/content';
import {
  StyleBatchListPage,
  StyleBatchCreatePage,
  StyleBatchDetailPage,
} from './modules/style-training';
import { AgentProfilePageWithTools } from './modules/agent-profile';
import { LlmConfigListPage } from './modules/llm-config/pages/LlmConfigListPage';
import { AgentChatPage } from './modules/agent-chat';
import { ServiceScenariosPage } from './modules/service-scenarios';
import { useMessageInitializer } from './shared/hooks/useMessageInitializer';

// ============================================
// 路由表：路径 → 页面元素
//
// 菜单结构、可见权限由 shared ADMIN_NAV 定义（单一来源）；
// 本文件只声明「路由路径 → 渲染哪个组件」，路径必须与 ADMIN_NAV 的 key 对齐（启动期由
// admin-nav.spec.ts 与 API 的 AdminNavConsistencyService 双向校验）。
// ============================================
const PAGE_ELEMENTS: Record<string, React.ReactElement> = {
  '/dashboard': <DashboardPage />,
  '/insight': <InsightBoardPage />,
  '/opsboard': <OpsBoardPage />,
  '/agent-chat': <AgentChatPage />,
  '/customers': <CustomerListPage />,
  '/segments': <SegmentListPage />,
  '/customer-tags': <CustomerTagsPage />,
  '/kf/memories': <ContactMemoryListPage />,
  '/orders': <OrderListPage />,
  '/products': <ProductListPage />,
  '/skin-service-items': <SkinServiceItemListPage />,
  '/skin-tips': <SkinTipListPage />,
  '/external-orders': <ExternalOrderListPage />,
  '/stores': <StoreListPage />,
  '/channel-bindings': <ChannelBindingListPage />,
  '/beautician-pairing': <BeauticianPairingPage />,
  '/guide-stores': <GuideStoresPage />,
  '/wecom-dept-mapping': <WecomDeptMappingPage />,
  '/store-visits': <StoreVisitListPage />,
  '/merchants': <MerchantListPage />,
  '/settlement/rules': <RuleListPage />,
  '/settlement/ledgers': <LedgerListPage />,
  '/settlement/statements': <StatementListPage />,
  '/settlement/profit-sharing': <ProfitSharingOrderListPage />,
  '/settlement/profit-sharing/returns': <ProfitSharingReturnListPage />,
  '/settlement/profit-sharing/bills': <ProfitSharingBillListPage />,
  '/itemcode/sync': <ItemcodeSyncStatusPage />,
  '/itemcode/dealers': <ItemcodeDealerListPage />,
  '/itemcode/stores': <ItemcodeStoreListPage />,
  '/itemcode/experts': <ItemcodeExpertListPage />,
  '/itemcode/products': <ItemcodeProductListPage />,
  '/itemcode/categories': <ItemcodeCategoryListPage />,
  '/itemcode/claims': <ItemcodeClaimListPage />,
  '/itemcode/inbox': <ItemcodeInboxListPage />,
  '/itemcode/events': <ItemcodeEventListPage />,
  '/pos': <PosPage />,
  '/points': <MemberPointsPage />,
  '/levels': <MembershipLevelListPage />,
  '/gifts': <GiftListPage />,
  '/coupon-templates': <CouponTemplateListPage />,
  '/coupon-records': <CouponRecordListPage />,
  '/content-assets': <ContentAssetListPage />,
  '/content-tasks': <ContentTaskListPage />,
  '/style-templates': <StyleTemplateListPage />,
  '/moment-drafts': <MomentDraftListPage />,
  '/campaigns': <CampaignListPage />,
  '/marketing-strategies': <MarketingStrategyListPage />,
  '/marketing-runs': <MarketingRunListPage />,
  '/referral-relations': <ReferralRelationListPage />,
  '/articles': <ArticleListPage />,
  '/article-comments': <ArticleCommentListPage />,
  '/live-codes': <LiveCodesPage />,
  '/welcome-settings': <WelcomeSettingsPage />,
  '/area-codes': <AreaCodeListPage />,
  '/qr-material': <QrMaterialPage />,
  '/kf/sessions': <SessionListPage />,
  '/kf/queue': <EscalationQueuePage />,
  '/kf/accounts': <KfAccountListPage />,
  '/copilot-tasks': <CopilotTaskListPage />,
  '/staff-task-rules': <StaffTaskRuleListPage />,
  '/service-scenarios': <ServiceScenariosPage />,
  '/copilot': <CopilotReportPage />,
  '/kf/style': <StyleBatchListPage />,
  '/llm-configs': <LlmConfigListPage />,
  '/agent-profiles': <AgentProfilePageWithTools />,
  '/agent-triggers': <AgentTriggerListPage />,
  '/knowledge': <KnowledgeListPage />,
  '/llm-usage': <LlmUsagePage />,
  '/agent-runs': <AgentRunListPage />,
  '/employees': <EmployeeListPage />,
  '/system': <SystemHealthPage />,
  '/settings': <SettingsLayout />,
  '/preference-questions': <PreferenceQuestionsPage />,
  '/wecom/messages': <WecomMessageListPage />,
  '/wecom/events': <WecomEventListPage />,
  '/notify/records': <NotifyRecordListPage />,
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

// Create QueryClient outside component to prevent re-creation
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 5 * 60 * 1000, // 5 minutes
    },
  },
});

function App() {
  const [isReady] = useState(true);

  if (!isReady) {
    return null;
  }

  return (
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <ConfigProvider locale={zhCN}>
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
          { name: 'wecom.message', list: '/wecom/messages' },
          { name: 'wecom.event', list: '/wecom/events' },
          { name: 'notify', list: '/notify/records' },
          { name: 'customer', list: '/customers' },
          { name: 'segment', list: '/segments' },
          { name: 'campaign', list: '/campaigns' },
          { name: 'marketing.strategy', list: '/marketing-strategies' },
          { name: 'marketing.run', list: '/marketing-runs' },
          { name: 'referral.relation', list: '/referral-relations' },
          { name: 'wechatKf.contactMemory', list: '/kf/memories' },
          { name: 'wechatKf.session', list: '/kf/sessions' },
          { name: 'product', list: '/products' },
          { name: 'skinServiceItem', list: '/skin-service-items' },
          { name: 'skinTip', list: '/skin-tips' },
          { name: 'order', list: '/orders' },
          { name: 'externalOrder', list: '/external-orders' },
          { name: 'store', list: '/stores' },
          { name: 'itemcode', list: '/itemcode/sync' },
          { name: 'article', list: '/articles' },
          { name: 'points.gift', list: '/gifts' },
          { name: 'points.level', list: '/levels' },
          { name: 'employee', list: '/employees' },
          { name: 'liveCode', list: '/live-codes' },
          { name: 'areaCode', list: '/area-codes' },
          { name: 'moment', list: '/moment-drafts' },
          { name: 'contactTag', list: '/customer-tags' },
          { name: 'tagDef', list: '/customer-tags' },
          { name: 'copilotTask', list: '/copilot-tasks' },
          { name: 'staffTaskRule', list: '/staff-task-rules' },
          { name: 'serviceScenario', list: '/service-scenarios' },
          { name: 'settings', list: '/settings' },
          { name: 'system', list: '/system' },
          { name: 'agentProfile', list: '/agent-profiles' },
          { name: 'agentTrigger', list: '/agent-triggers' },
          { name: 'agentRun', list: '/agent-runs' },
          { name: 'llmConfig', list: '/llm-configs' },
          { name: 'contentAsset', list: '/content-assets' },
          { name: 'contentTask', list: '/content-tasks' },
          { name: 'contentStyleTemplate', list: '/style-templates' },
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

            {/*
              非菜单路由：
              - /copilot-analytics、/agent-tools 已分别并入 /copilot、/agent-profiles，
                保留重定向兼容历史书签。
            */}
            {/* 门店活码批量已并入 /live-codes 的第一个 Tab，兼容旧书签 */}
            <Route
              path="live-code-batch"
              element={<Navigate to="/live-codes?tab=store" replace />}
            />
            <Route path="copilot-analytics" element={<Navigate to="/copilot" replace />} />
            <Route path="agent-tools" element={<Navigate to="/agent-profiles" replace />} />
            {/* 客服设置独立页已撤销（2026-11-19 kf 域回归平台参数·微信生态 Tab），兼容历史书签 */}
            <Route path="kf/settings" element={<Navigate to="/settings/kf" replace />} />
            {/* 企微应用配置页已撤销（2026-11-19 凭据收进平台参数、白名单退役），兼容历史书签 */}
            <Route path="wecom" element={<Navigate to="/settings/wechat" replace />} />

            {/* 平台参数子页：配置总览 + 各配置域 Tab（SettingsLayout 内 Tabs 驱动），
                权限按 Tab 的配置域在页内裁剪；旧子页路径由 LEGACY_TAB_REDIRECT 重定向 */}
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
              <Route path="base" element={<BaseSettingsPage />} />
              <Route path="wechat" element={<WechatSettingsPage />} />
              {/* 支付设置独立 Tab（2026-12-20）：微信支付直连 / 服务商 / 进件 / 分账凭据 */}
              <Route path="payment" element={<PaymentSettingsPage />} />
              <Route path="kf" element={<KfSettingsPage />} />
              <Route path="ai" element={<AiSettingsPage />} />
              <Route path="rules" element={<BusinessSettingsPage />} />
              {/* 一物一码中台独立 Tab（2026-11-30 拍板）：非微信生态的外部系统对接 */}
              <Route path="itemcode" element={<ItemcodeSettingsPage />} />
              {/* 系统/业务两大 Tab 试验期路径（2026-11-19 已收回四域分类），历史书签兼容 */}
              <Route path="system" element={<Navigate to="/settings/overview" replace />} />
              <Route path="business" element={<Navigate to="/settings/rules" replace />} />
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
