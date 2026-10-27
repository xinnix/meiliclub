import { useState } from 'react';
import { Tabs } from 'antd';
import { BarChartOutlined, DashboardOutlined } from '@ant-design/icons';
import { CopilotPage } from '../suggestions/CopilotPage';
import { CopilotAnalyticsPage } from '../analytics/CopilotAnalyticsPage';

/**
 * Copilot 报表页（P2 合并）：策略效果 + 采纳率报表两个 Tab。
 *
 * 原来 `/copilot`（策略效果）与 `/copilot-analytics`（采纳率趋势）是两个菜单项，
 * 但数据源同属 dashboard 的 SendEvent 聚合，一个看「哪个策略有效」、
 * 一个看「趋势和按销售细分」，是同一件事的两个切面。合并后统一挂 copilot:read。
 */
export function CopilotReportPage() {
  const [tab, setTab] = useState('effects');

  return (
    <Tabs
      activeKey={tab}
      onChange={setTab}
      items={[
        {
          key: 'effects',
          label: (
            <span>
              <BarChartOutlined style={{ marginRight: 6 }} />
              策略效果
            </span>
          ),
          children: <CopilotPage />,
        },
        {
          key: 'analytics',
          label: (
            <span>
              <DashboardOutlined style={{ marginRight: 6 }} />
              采纳率趋势
            </span>
          ),
          children: <CopilotAnalyticsPage />,
        },
      ]}
    />
  );
}
