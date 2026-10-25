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
import { AdminListPage, AdminDetailPage } from './modules/admin';
import { RoleListPage, RoleDetailPage } from './modules/role';
import { WecomConfigListPage, WecomMessageListPage, WecomEventListPage } from './modules/wecom';
import {
  SettingsLayout,
  OverviewSettingsPage,
  BaseSettingsPage,
  WechatSettingsPage,
  KfSettingsPage,
  AiSettingsPage,
  BusinessSettingsPage,
} from './modules/settings';
import { SystemHealthPage } from './modules/system';
import { CouponTemplateListPage, CouponRecordListPage } from './modules/coupon';
import { ExternalOrderListPage } from './modules/external-order';
import {
  SessionListPage,
  SessionChatPage,
  KfAccountListPage,
  ContactMemoryListPage,
} from './modules/kf';
import { CustomerListPage } from './modules/customer';
import { SegmentListPage } from './modules/segment';
import { CampaignListPage } from './modules/campaign';
import { LandingStatsPage } from './modules/landing-stats';
import { LlmUsagePage } from './modules/llm-usage/pages/LlmUsagePage';
import { CopilotAnalyticsPage } from './modules/copilot/analytics/CopilotAnalyticsPage';
import { AgentTriggerListPage } from './modules/agent-trigger/pages/AgentTriggerListPage';
import { AgentRunListPage } from './modules/agent-trigger/pages/AgentRunListPage';
import { DashboardPage } from './modules/dashboard';
import { ProductListPage, OrderListPage, OrderDetailPage } from './modules/product';
import { ArticleListPage } from './modules/article';
import { GiftListPage, MembershipLevelListPage } from './modules/gift';
import { EmployeeListPage } from './modules/employee';
import { CustomerTagsPage } from './modules/customer/tags';
import { MemberPointsPage } from './modules/customer/points';
import { LiveCodeListPage } from './modules/growth/live-code';
import { QrMaterialPage } from './modules/growth/pages/QrMaterialPage';
import { MomentDraftListPage } from './modules/moment';
import { CopilotPage } from './modules/copilot/suggestions';
import { CopilotTaskListPage } from './modules/copilot/tasks';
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
import { AgentProfileListPage } from './modules/agent-profile';
import { AgentPipelineListPage } from './modules/agent-pipeline';
import { LlmConfigListPage } from './modules/llm-config/pages/LlmConfigListPage';
import { AgentChatPage } from './modules/agent-chat';
import { AgentToolListPage } from './modules/agent-tools';
import { useMessageInitializer } from './shared/hooks/useMessageInitializer';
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
          { name: 'wecom.config', list: '/wecom' },
          { name: 'wecom.message', list: '/wecom/messages' },
          { name: 'wecom.event', list: '/wecom/events' },
          { name: 'customer', list: '/customers' },
          { name: 'segment', list: '/segments' },
          { name: 'campaign', list: '/campaigns' },
          { name: 'wechatKf.contactMemory', list: '/kf/memories' },
          { name: 'wechatKf.session', list: '/kf/sessions' },
          { name: 'product', list: '/products' },
          { name: 'order', list: '/orders' },
          { name: 'externalOrder', list: '/external-orders' },
          { name: 'article', list: '/articles' },
          { name: 'points.gift', list: '/gifts' },
          { name: 'points.level', list: '/levels' },
          { name: 'employee', list: '/employees' },
          { name: 'liveCode', list: '/live-codes' },
          { name: 'moment', list: '/moment-drafts' },
          { name: 'contactTag', list: '/customer-tags' },
          { name: 'copilotTask', list: '/copilot-tasks' },
          { name: 'settings', list: '/settings' },
          { name: 'system', list: '/system' },
          { name: 'agentProfile', list: '/agent-profiles' },
          { name: 'agentPipeline', list: '/agent-pipelines' },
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
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="agent-chat" element={<AgentChatPage />} />
            <Route path="agent-tools" element={<AgentToolListPage />} />
            <Route path="roles" element={<RoleListPage />} />
            <Route path="roles/:id" element={<RoleDetailPage />} />
            <Route path="admins" element={<AdminListPage />} />
            <Route path="admins/:id" element={<AdminDetailPage />} />
            <Route path="wecom" element={<WecomConfigListPage />} />
            <Route path="wecom/messages" element={<WecomMessageListPage />} />
            <Route path="wecom/events" element={<WecomEventListPage />} />
            <Route path="customers" element={<CustomerListPage />} />
            <Route path="segments" element={<SegmentListPage />} />
            <Route path="campaigns" element={<CampaignListPage />} />
            <Route path="customer-tags" element={<CustomerTagsPage />} />
            <Route path="kf/memories" element={<ContactMemoryListPage />} />
            <Route path="points" element={<MemberPointsPage />} />
            <Route path="live-codes" element={<LiveCodeListPage />} />
            <Route path="qr-material" element={<QrMaterialPage />} />
            <Route path="moment-drafts" element={<MomentDraftListPage />} />
            <Route path="copilot" element={<CopilotPage />} />
            <Route path="copilot-tasks" element={<CopilotTaskListPage />} />
            <Route path="knowledge" element={<KnowledgeListPage />} />
            <Route path="content-assets" element={<ContentAssetListPage />} />
            <Route path="content-tasks" element={<ContentTaskListPage />} />
            <Route path="style-templates" element={<StyleTemplateListPage />} />
            <Route path="agent-profiles" element={<AgentProfileListPage />} />
            <Route path="agent-pipelines" element={<AgentPipelineListPage />} />
            <Route path="agent-triggers" element={<AgentTriggerListPage />} />
            <Route path="agent-runs" element={<AgentRunListPage />} />
            <Route path="llm-configs" element={<LlmConfigListPage />} />
            <Route path="coupon-templates" element={<CouponTemplateListPage />} />
            <Route path="coupon-records" element={<CouponRecordListPage />} />
            <Route path="kf/sessions" element={<SessionListPage />} />
            <Route path="kf/sessions/:id" element={<SessionChatPage />} />
            <Route path="kf/accounts" element={<KfAccountListPage />} />
            <Route path="kf/style" element={<StyleBatchListPage />} />
            <Route path="kf/style/new" element={<StyleBatchCreatePage />} />
            <Route path="kf/style/:id" element={<StyleBatchDetailPage />} />
            <Route path="landing-stats" element={<LandingStatsPage />} />
            <Route path="llm-usage" element={<LlmUsagePage />} />
            <Route path="copilot-analytics" element={<CopilotAnalyticsPage />} />
            <Route path="products" element={<ProductListPage />} />
            <Route path="gifts" element={<GiftListPage />} />
            <Route path="levels" element={<MembershipLevelListPage />} />
            <Route path="employees" element={<EmployeeListPage />} />
            <Route path="orders" element={<OrderListPage />} />
            <Route path="external-orders" element={<ExternalOrderListPage />} />
            <Route path="orders/:id" element={<OrderDetailPage />} />
            <Route path="articles" element={<ArticleListPage />} />
            <Route path="settings" element={<SettingsLayout />}>
              <Route index element={<Navigate to="overview" replace />} />
              <Route path="overview" element={<OverviewSettingsPage />} />
              <Route path="base" element={<BaseSettingsPage />} />
              <Route path="wechat" element={<WechatSettingsPage />} />
              <Route path="kf" element={<KfSettingsPage />} />
              <Route path="ai" element={<AiSettingsPage />} />
              <Route path="business" element={<BusinessSettingsPage />} />
            </Route>
            <Route path="system" element={<SystemHealthPage />} />
          </Route>
          <Route path="/404" element={<NotFoundPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Refine>
    </AuthProvider>
  );
}

export default App;
