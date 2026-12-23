import { MessageOutlined, SoundOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { NotifyRecordListPage } from './NotifyRecordListPage';
import { WecomEventListPage, WecomMessageListPage } from '../../wecom';

/**
 * 消息与通知日志聚合页（/notify/records）：
 * 聚合企微应用推送记录 / 企微回调事件 / 企微原始消息 3 个 Tab。
 */
export function NotifyLogsHubPage() {
  return (
    <StandardTabbedPage
      title="消息与通知日志"
      subtitle="统一查询员工企微应用推送记录、企业微信回调事件与原始收发消息日志"
      tabs={[
        {
          key: 'notify',
          label: '企微应用推送记录',
          icon: <SoundOutlined />,
          permission: 'notify:read',
          children: <NotifyRecordListPage />,
        },
        {
          key: 'events',
          label: '企微回调事件',
          icon: <ThunderboltOutlined />,
          permission: 'event:read',
          children: <WecomEventListPage />,
        },
        {
          key: 'messages',
          label: '企微原始消息',
          icon: <MessageOutlined />,
          permission: 'event:read',
          children: <WecomMessageListPage />,
        },
      ]}
    />
  );
}
