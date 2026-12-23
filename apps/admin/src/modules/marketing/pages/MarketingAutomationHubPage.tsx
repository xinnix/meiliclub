import { FieldTimeOutlined, ShareAltOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { MarketingStrategyListPage } from './MarketingStrategyListPage';
import { MarketingRunListPage } from './MarketingRunListPage';
import { ReferralRelationListPage } from '../../referral';

/**
 * 营销自动化聚合页（/marketing-strategies）：
 * 聚合营销策略 / 触发记录 / 裂变推荐关系 3 个 Tab。
 */
export function MarketingAutomationHubPage() {
  return (
    <StandardTabbedPage
      title="营销自动化"
      subtitle="配置事件驱动营销策略，查看策略触发执行记录与裂变推荐归因关系"
      tabs={[
        {
          key: 'strategies',
          label: '营销策略',
          icon: <ThunderboltOutlined />,
          permission: 'marketingStrategy:read',
          children: <MarketingStrategyListPage />,
        },
        {
          key: 'runs',
          label: '触发记录',
          icon: <FieldTimeOutlined />,
          permission: 'marketingRun:read',
          children: <MarketingRunListPage />,
        },
        {
          key: 'referrals',
          label: '裂变推荐关系',
          icon: <ShareAltOutlined />,
          permission: 'referral:read',
          children: <ReferralRelationListPage />,
        },
      ]}
    />
  );
}
