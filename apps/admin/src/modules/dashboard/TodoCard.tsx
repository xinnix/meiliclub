import { Card, Typography } from 'antd';
import {
  RightOutlined,
  RocketOutlined,
  PayCircleOutlined,
  CustomerServiceOutlined,
  BellOutlined,
  ClockCircleOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';

const { Text } = Typography;

/**
 * 今日待办卡（共享组件）：工作台 /dashboard 与运营看板 /opsboard 复用。
 * 数据来自 dashboard.getOverview / dashboard.getOpsBoard 的 todos 字段（后端 computeTodos 单源）。
 */
export interface TodosShape {
  toShip: number;
  pendingPayment: number;
  escalatedRecent: number;
  tasksDueToday: number;
  tasksExpired: number;
}

export function TodoCard({
  todos,
  canOrder,
  canKf,
  canCopilotTask = true,
}: {
  todos: TodosShape;
  canOrder: boolean;
  canKf: boolean;
  canCopilotTask?: boolean;
}) {
  const navigate = useNavigate();

  const rows = [
    ...(canOrder
      ? [
          {
            key: 'toShip',
            icon: <RocketOutlined />,
            label: '待发货订单',
            count: todos.toShip,
            to: '/orders?status=PAID',
          },
          {
            key: 'pendingPayment',
            icon: <PayCircleOutlined />,
            label: '待支付订单',
            count: todos.pendingPayment,
            to: '/orders?status=PENDING',
          },
        ]
      : []),
    ...(canKf
      ? [
          {
            key: 'escalated',
            icon: <CustomerServiceOutlined />,
            label: '转人工会话',
            hint: '近 48 小时',
            count: todos.escalatedRecent,
            to: '/kf/sessions?state=ESCALATED',
          },
        ]
      : []),
    {
      key: 'tasksDue',
      icon: <BellOutlined />,
      label: '今日到期跟进',
      hint: '在企微侧边栏处理',
      count: todos.tasksDueToday,
      to: canCopilotTask ? '/copilot-tasks?status=PENDING' : undefined,
    },
    ...(todos.tasksExpired > 0
      ? [
          {
            key: 'tasksExpired',
            icon: <ClockCircleOutlined />,
            label: '已过期跟进任务',
            hint: '超过 30 天未处理',
            count: todos.tasksExpired,
            to: canCopilotTask ? '/copilot-tasks?status=EXPIRED' : undefined,
          },
        ]
      : []),
  ];

  return (
    <Card title="今日待办" bordered={false}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {rows.map((row) => (
          <div
            key={row.key}
            onClick={row.to ? () => navigate(row.to!) : undefined}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '12px 8px',
              borderRadius: 8,
              cursor: row.to ? 'pointer' : 'default',
              borderBottom: '1px solid #f5f5f5',
            }}
            onMouseEnter={(e) => {
              if (row.to) e.currentTarget.style.background = '#fafafa';
            }}
            onMouseLeave={(e) => {
              if (row.to) e.currentTarget.style.background = 'transparent';
            }}
          >
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: '#f5f5f5',
                color: '#595959',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 15,
                flexShrink: 0,
              }}
            >
              {row.icon}
            </span>
            <span style={{ fontSize: 14 }}>{row.label}</span>
            {row.hint && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                {row.hint}
              </Text>
            )}
            <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  fontSize: 16,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  color: row.count > 0 ? '#262626' : '#bfbfbf',
                }}
              >
                {row.count}
              </span>
              {row.to && <RightOutlined style={{ color: '#bfbfbf', fontSize: 11 }} />}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}
