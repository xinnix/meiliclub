import { ClockCircleOutlined, MessageOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { EscalationQueuePage } from './EscalationQueuePage';
import { SessionListPage } from './SessionListPage';

/**
 * 客服工作台聚合页（/kf/sessions）：
 * 「待接入队列」置首位，便于客服值守优先响应人工接管请求；次 Tab 为全部会话历史。
 */
export function KfWorkbenchHubPage() {
  return (
    <StandardTabbedPage
      title="客服工作台"
      subtitle="优先处理待接入人工转接队列，检索并回看微信客服全量 AI / 人工会话"
      defaultTab="queue"
      tabs={[
        {
          key: 'queue',
          label: '待接入队列',
          icon: <ClockCircleOutlined />,
          permission: 'kf:read',
          children: <EscalationQueuePage />,
        },
        {
          key: 'all',
          label: '全部会话',
          icon: <MessageOutlined />,
          permission: 'kf:read',
          children: <SessionListPage />,
        },
      ]}
    />
  );
}
