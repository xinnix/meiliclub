import { AuditOutlined, FileTextOutlined, RollbackOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { OrderListPage } from './OrderListPage';
import { OrderRefundRequestsPage } from './OrderRefundRequestsPage';
import { StoreVisitOrdersTab } from '../../channel/pages/StoreVisitListPage';

/**
 * 订单中心聚合页（/orders）：
 * 聚合商城与全量订单 / 售后申请 / 到店核销单 3 个 Tab。
 */
export function OrdersHubPage() {
  return (
    <StandardTabbedPage
      title="订单中心"
      subtitle="管理小程序、KF 会话、门店收银与兑换卡全量订单、售后退款审核以及到店券 0 元核销单"
      tabs={[
        {
          key: 'all',
          label: '商城与全量订单',
          icon: <FileTextOutlined />,
          permission: 'order:read',
          children: <OrderListPage />,
        },
        {
          key: 'refund-requests',
          label: '售后申请',
          icon: <RollbackOutlined />,
          permission: 'order:read',
          children: <OrderRefundRequestsPage />,
        },
        {
          key: 'store-visits',
          label: '到店核销单',
          icon: <AuditOutlined />,
          permission: 'channel:read',
          children: <StoreVisitOrdersTab />,
        },
      ]}
    />
  );
}
