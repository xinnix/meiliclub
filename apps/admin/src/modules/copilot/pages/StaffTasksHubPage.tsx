import { useState } from 'react';
import { Segmented, Space, Typography } from 'antd';
import { BulbOutlined, FieldTimeOutlined } from '@ant-design/icons';
import { isSuperAdminUser } from '@meiliclub/shared';
import { StandardTabbedPage } from '../../../shared/components';
import { useAuth } from '../../../shared/auth';
import { CopilotTaskListPage } from '../tasks';
import { StaffTaskRuleListPage } from '../../staff-task-rules';
import { ServiceScenariosPage } from '../../service-scenarios';

function TaskRulesTabContent() {
  const { user } = useAuth();
  const isSuper = isSuperAdminUser(user);
  const owned = user?.permissions ?? [];
  const canTaskRules = isSuper || owned.includes('stafftaskrule:read');
  const canScenarios = isSuper || owned.includes('serviceScenario:read');
  const [subView, setSubView] = useState<'taskRules' | 'scenarios'>(
    canTaskRules ? 'taskRules' : 'scenarios',
  );

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {canTaskRules && canScenarios && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Segmented
            value={subView}
            onChange={(v) => setSubView(v as 'taskRules' | 'scenarios')}
            options={[
              { label: '员工任务规则', value: 'taskRules' },
              { label: '服务场景与提醒文案', value: 'scenarios' },
            ]}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            统一维护自动派单触发规则与到店/回访提醒文案模板
          </Typography.Text>
        </div>
      )}
      {subView === 'taskRules' && canTaskRules ? (
        <StaffTaskRuleListPage />
      ) : (
        <ServiceScenariosPage />
      )}
    </Space>
  );
}

/**
 * 员工跟进任务聚合页（/copilot-tasks）：
 * 聚合任务列表 / 任务与提醒规则 2 个 Tab。
 */
export function StaffTasksHubPage() {
  return (
    <StandardTabbedPage
      title="员工跟进任务"
      subtitle="督办门店与顾问的顾客回访、复购跟进任务，并配置自动派单规则与服务提醒场景"
      tabs={[
        {
          key: 'tasks',
          label: '任务列表',
          icon: <FieldTimeOutlined />,
          permission: 'copilottask:read',
          children: <CopilotTaskListPage />,
        },
        {
          key: 'rules',
          label: '任务与提醒规则',
          icon: <BulbOutlined />,
          permission: ['stafftaskrule:read', 'serviceScenario:read'],
          children: <TaskRulesTabContent />,
        },
      ]}
    />
  );
}
