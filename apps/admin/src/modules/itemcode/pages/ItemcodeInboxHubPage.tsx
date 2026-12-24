import { InboxOutlined, StopOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { ItemcodeInboxListPage } from './ItemcodeInboxListPage';
import { ItemcodeEventListPage } from './ItemcodeEventListPage';

/**
 * 集成事件与排查聚合页（/itemcode/inbox）：
 * 聚合入站事件收件箱 / 入站死信与重放 2 个 Tab。
 */
export function ItemcodeInboxHubPage() {
  return (
    <StandardTabbedPage
      title="集成事件与排查"
      subtitle="监控一物一码中台入站事件收件箱，排查异常拦截事件并执行人工重放"
      tabs={[
        {
          key: 'inbox',
          label: '入站事件收件箱',
          icon: <InboxOutlined />,
          permission: 'itemcode:read',
          children: <ItemcodeInboxListPage />,
        },
        {
          key: 'dead-letter',
          label: '异常事件与重放',
          icon: <StopOutlined />,
          permission: 'itemcode:read',
          children: <ItemcodeEventListPage />,
        },
      ]}
    />
  );
}
