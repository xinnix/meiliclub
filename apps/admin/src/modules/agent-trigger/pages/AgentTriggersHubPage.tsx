import { ClockCircleOutlined, FileSearchOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { AgentTriggerListPage } from './AgentTriggerListPage';
import { AgentRunListPage } from './AgentRunListPage';

/**
 * 自动化任务与审计聚合页（/agent-triggers）：
 * 聚合定时触发器 / 执行审计 2 个 Tab。
 */
export function AgentTriggersHubPage() {
  return (
    <StandardTabbedPage
      title="自动化任务与审计"
      subtitle="管理 Agent 定时触发计划，追溯每次自动执行的输入、工具调用与输出审计"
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
      ]}
    />
  );
}
