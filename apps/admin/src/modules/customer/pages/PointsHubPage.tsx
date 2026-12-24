import { CrownOutlined, GiftOutlined, WalletOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { MemberPointsPage } from '../points';
import { GiftListPage, MembershipLevelListPage } from '../../gift';

/**
 * 积分与等级聚合页（/points）：
 * 收口会员积分账本、会员等级规则与积分商城礼品目录。
 */
export function PointsHubPage() {
  return (
    <StandardTabbedPage
      title="积分与等级"
      subtitle="管理会员积分收支流水与手动调分、成长值等级梯度与积分商城兑换礼品"
      tabs={[
        {
          key: 'ledger',
          label: '积分账本',
          icon: <WalletOutlined />,
          permission: 'points:read',
          children: <MemberPointsPage />,
        },
        {
          key: 'levels',
          label: '会员等级',
          icon: <CrownOutlined />,
          permission: 'level:read',
          children: <MembershipLevelListPage />,
        },
        {
          key: 'gifts',
          label: '积分商城礼品',
          icon: <GiftOutlined />,
          permission: 'gift:read',
          children: <GiftListPage />,
        },
      ]}
    />
  );
}
