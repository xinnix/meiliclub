import { AuditOutlined, CreditCardOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { CouponTemplateListPage } from './CouponTemplateListPage';
import { CouponRecordListPage } from './CouponRecordListPage';

/**
 * 卡券中心聚合页（/coupon-templates）：
 * 聚合券模板管理（兑换卡 / 到店券）与发券/核销记录。
 */
export function CouponsHubPage() {
  return (
    <StandardTabbedPage
      title="卡券中心"
      subtitle="统一管理兑换卡与到店券模板配置，追踪发放、领取与核销流水"
      tabs={[
        {
          key: 'templates',
          label: '券模板管理',
          icon: <CreditCardOutlined />,
          permission: 'coupon:read',
          children: <CouponTemplateListPage />,
        },
        {
          key: 'records',
          label: '发券与核销记录',
          icon: <AuditOutlined />,
          permission: 'coupon:read',
          children: <CouponRecordListPage />,
        },
      ]}
    />
  );
}
