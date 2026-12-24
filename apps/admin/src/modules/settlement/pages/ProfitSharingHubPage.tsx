import { FileSearchOutlined, RollbackOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { ProfitSharingOrderListPage } from './ProfitSharingOrderListPage';
import { ProfitSharingReturnListPage } from './ProfitSharingReturnListPage';
import { ProfitSharingBillListPage } from './ProfitSharingBillListPage';

/**
 * 微信分账执行聚合页（/settlement/profit-sharing）：
 * 聚合分账执行单 / 分账回退 / 微信分账账单 3 个 Tab。
 */
export function ProfitSharingHubPage() {
  return (
    <StandardTabbedPage
      title="微信分账执行"
      subtitle="跟踪微信支付服务商实时分账执行单、退款分账回退与官方分账账单核对（含美容师份额的订单走线下结算，不自动发起）"
      tabs={[
        {
          key: 'orders',
          label: '分账执行单',
          icon: <ThunderboltOutlined />,
          permission: 'settlement:read',
          children: <ProfitSharingOrderListPage />,
        },
        {
          key: 'returns',
          label: '分账回退',
          icon: <RollbackOutlined />,
          permission: 'settlement:read',
          children: <ProfitSharingReturnListPage />,
        },
        {
          key: 'bills',
          label: '微信分账账单',
          icon: <FileSearchOutlined />,
          permission: 'settlement:read',
          children: <ProfitSharingBillListPage />,
        },
      ]}
    />
  );
}
