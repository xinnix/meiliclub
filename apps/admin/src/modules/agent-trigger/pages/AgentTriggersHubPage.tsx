import { ClockCircleOutlined, FileSearchOutlined, RobotOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { AgentTriggerListPage } from './AgentTriggerListPage';
import { AgentRunListPage } from './AgentRunListPage';
import { StaffAgentRunListPage } from './StaffAgentRunListPage';

/**
 * 自动化任务与审计聚合页（/agent-triggers）：
 * 聚合定时触发器 / 执行审计 / 员工端小芬审计 3 个 Tab。
 */
export function AgentTriggersHubPage() {
  return (
    <StandardTabbedPage
      title="自动化任务与审计"
      subtitle="管理 Agent 定时触发计划，追溯系统自动执行与员工端「小芬」AI 的调用审计和动作链"
      tabs={[
        {
          key: 'triggers',
          label: '定时触发器',
          icon: <ClockCircleOutlined />,
          permission: 'agenttrigger:read',
          children: <AgentTriggerListPage />,
        },
        {
          key: 'runs',
          label: '执行审计',
          icon: <FileSearchOutlined />,
          permission: 'agentrun:read',
          children: <AgentRunListPage />,
        },
        {
          key: 'staff-runs',
          label: '员工端小芬审计',
          icon: <RobotOutlined />,
          permission: 'agentrun:read',
          children: <StaffAgentRunListPage />,
        },
      ]}
    />
  );
}
