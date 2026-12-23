import { BulbOutlined, FormOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { ContactMemoryListPage } from '../../kf';
import { PreferenceQuestionsPage } from '../../preference-questions';

/**
 * 画像与记忆聚合页（/customer-memories）：
 * 聚合客户长期记忆条目与小程序偏好引导题目配置。
 */
export function CustomerMemoriesHubPage() {
  return (
    <StandardTabbedPage
      title="画像与记忆"
      subtitle="查看并审核 AI 抽取的客户记忆条目，配置小程序端客户偏好引导题面"
      tabs={[
        {
          key: 'memories',
          label: '客户记忆',
          icon: <BulbOutlined />,
          permission: 'contact:read',
          children: <ContactMemoryListPage />,
        },
        {
          key: 'preferences',
          label: '偏好引导题目',
          icon: <FormOutlined />,
          permission: 'setting:rules:read',
          children: <PreferenceQuestionsPage />,
        },
      ]}
    />
  );
}
