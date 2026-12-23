import { RobotOutlined, ToolOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { AgentProfileListPage } from './AgentProfileListPage';
import { AgentToolListPage } from '../../agent-tools/pages/AgentToolListPage';

/**
 * Agent 场景与工具聚合页（/agent-profiles）：
 * 场景配置 + 工具清单 2 Tab，与 URL `?tab=profiles|tools` 双向同步。
 */
export function AgentProfilePageWithTools() {
  return (
    <StandardTabbedPage
      title="Agent 场景与工具"
      subtitle="配置各 AI Agent 业务场景的提示词、模型与工具白名单，并查阅可用工具清单"
      tabs={[
        {
          key: 'profiles',
          label: '场景配置',
          icon: <RobotOutlined />,
          permission: 'agentprofile:read',
          children: <AgentProfileListPage />,
        },
        {
          key: 'tools',
          label: '工具清单',
          icon: <ToolOutlined />,
          permission: 'agentprofile:read',
          children: <AgentToolListPage />,
        },
      ]}
    />
  );
}
