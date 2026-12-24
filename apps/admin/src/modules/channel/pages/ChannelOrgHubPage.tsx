import { useState } from 'react';
import { Segmented, Space, Typography } from 'antd';
import {
  ApartmentOutlined,
  IdcardOutlined,
  PartitionOutlined,
  TeamOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { isSuperAdminUser } from '@meiliclub/shared';
import { StandardTabbedPage } from '../../../shared/components';
import { useAuth } from '../../../shared/auth';
import { EmployeeListPage } from '../../employee';
import { BeauticianPairingPage } from './BeauticianPairingPage';
import { GuideStoresPage } from './GuideStoresPage';
import { WecomDeptMappingPage } from './WecomDeptMappingPage';
import { StaffWalletTabPage } from './StaffWalletTabPage';
import { ItemcodeDealerListPage, ItemcodeExpertListPage } from '../../itemcode';

function BeauticiansTabContent() {
  const { user } = useAuth();
  const isSuper = isSuperAdminUser(user);
  const owned = user?.permissions ?? [];
  const canPairing = isSuper || owned.includes('channel:read');
  const canExperts = isSuper || owned.includes('itemcode:read');
  const [subView, setSubView] = useState<'pairing' | 'dict'>(canPairing ? 'pairing' : 'dict');

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {canPairing && canExperts && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Segmented
            value={subView}
            onChange={(v) => setSubView(v as 'pairing' | 'dict')}
            options={[
              { label: '美容师配对（企微映射）', value: 'pairing' },
              { label: '中台美容师字典（只读）', value: 'dict' },
            ]}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            字典真理源在一物一码中台，配对关系维护在本系统
          </Typography.Text>
        </div>
      )}
      {subView === 'pairing' && canPairing ? <BeauticianPairingPage /> : <ItemcodeExpertListPage />}
    </Space>
  );
}

function DealersGuidesTabContent() {
  const { user } = useAuth();
  const isSuper = isSuperAdminUser(user);
  const owned = user?.permissions ?? [];
  const canGuides = isSuper || owned.includes('channel:read');
  const canDealers = isSuper || owned.includes('itemcode:read');
  const [subView, setSubView] = useState<'guides' | 'dealers'>(canGuides ? 'guides' : 'dealers');

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {canGuides && canDealers && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Segmented
            value={subView}
            onChange={(v) => setSubView(v as 'guides' | 'dealers')}
            options={[
              { label: '美导与下辖门店', value: 'guides' },
              { label: '经销商中台字典（只读）', value: 'dealers' },
            ]}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            美导关系实时透传一物一码开放通道，经销商档案由中台定时同步
          </Typography.Text>
        </div>
      )}
      {subView === 'guides' && canGuides ? <GuideStoresPage /> : <ItemcodeDealerListPage />}
    </Space>
  );
}

/**
 * 渠道组织与人员聚合页（/channel-org）：
 * 聚合企微员工与顾问 / 美容师配对（含中台字典）/ 经销商与美导 / 企微部门映射 / 员工端与积分钱包 5 个 Tab。
 */
export function ChannelOrgHubPage() {
  return (
    <StandardTabbedPage
      title="渠道组织与人员"
      subtitle="统一管理企微通讯录顾问、门店美容师配对、经销商与美导体系、企微部门映射及员工端账号与积分钱包"
      tabs={[
        {
          key: 'employees',
          label: '企微员工与顾问',
          icon: <TeamOutlined />,
          permission: 'employee:read',
          children: <EmployeeListPage />,
        },
        {
          key: 'beauticians',
          label: '美容师配对',
          icon: <IdcardOutlined />,
          permission: ['channel:read', 'itemcode:read'],
          children: <BeauticiansTabContent />,
        },
        {
          key: 'dealers-guides',
          label: '经销商与美导',
          icon: <ApartmentOutlined />,
          permission: ['channel:read', 'itemcode:read'],
          children: <DealersGuidesTabContent />,
        },
        {
          key: 'dept-mapping',
          label: '企微部门映射',
          icon: <PartitionOutlined />,
          permission: 'channel:read',
          children: <WecomDeptMappingPage />,
        },
        {
          key: 'staff-wallet',
          label: '员工端与积分钱包',
          icon: <WalletOutlined />,
          permission: 'employee:read',
          children: <StaffWalletTabPage />,
        },
      ]}
    />
  );
}
