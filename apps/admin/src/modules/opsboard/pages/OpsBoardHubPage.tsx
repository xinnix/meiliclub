import { BarChartOutlined, DashboardOutlined, MessageOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import OpsBoardPage from './OpsBoardPage';
import { CopilotReportPage } from '../../copilot';
import { LlmUsagePage } from '../../llm-usage/pages/LlmUsagePage';

/**
 * AI 效率与 Copilot 聚合页（/opsboard）：
 * 聚合 AI 效率总览 / Copilot 话术报表 / AI 用量与成本 三个 Tab，按子 Tab 权限裁剪。
 */
export function OpsBoardHubPage() {
  return (
    <StandardTabbedPage
      title="AI 效率与 Copilot"
      subtitle="统一查看 AI 自动接待效率、企微侧边栏 Copilot 话术采用与大模型 Token 用量成本"
      tabs={[
        {
          key: 'overview',
          label: 'AI 效率总览',
          icon: <DashboardOutlined />,
          permission: 'opsboard:read',
          children: <OpsBoardPage />,
        },
        {
          key: 'copilot',
          label: 'Copilot 话术报表',
          icon: <MessageOutlined />,
          permission: 'copilot:read',
          children: <CopilotReportPage />,
        },
        {
          key: 'usage',
          label: 'AI 用量与成本',
          icon: <BarChartOutlined />,
          permission: 'llmusage:read',
          children: <LlmUsagePage />,
        },
      ]}
    />
  );
}
