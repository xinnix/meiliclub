import { useState } from 'react';
import { Tabs } from 'antd';
import { RobotOutlined, ToolOutlined } from '@ant-design/icons';
import { AgentProfileListPage } from './AgentProfileListPage';
import { AgentToolListPage } from '../../agent-tools/pages/AgentToolListPage';

/**
 * Agent 配置页（P2 合并）：场景配置 + 工具清单两个 Tab。
 *
 * 原来「工具清单」是 AI 分组里的独立菜单项，但它只是同一批 Agent 的只读内省视图，
 * 与场景配置强耦合（改工具白名单要对照工具清单看参数），拆成两个菜单项反而要来回切。
 * 合并后共用 agentprofile:read 权限，「工具清单」不再单独占用菜单位。
 */
export function AgentProfilePageWithTools() {
  const [tab, setTab] = useState('profiles');

  return (
    <Tabs
      activeKey={tab}
      onChange={setTab}
      items={[
        {
          key: 'profiles',
          label: (
            <span>
              <RobotOutlined style={{ marginRight: 6 }} />
              场景配置
            </span>
          ),
          children: <AgentProfileListPage />,
        },
        {
          key: 'tools',
          label: (
            <span>
              <ToolOutlined style={{ marginRight: 6 }} />
              工具清单
            </span>
          ),
          children: <AgentToolListPage />,
        },
      ]}
    />
  );
}
