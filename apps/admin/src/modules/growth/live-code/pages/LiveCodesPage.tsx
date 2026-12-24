import {
  EnvironmentOutlined,
  MessageOutlined,
  QrcodeOutlined,
  ShopOutlined,
  TagOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { StandardTabbedPage } from '../../../../shared/components';
import { LiveCodeListPage } from '../LiveCodeListPage';
import { StoreLiveCodeBatchPage } from './StoreLiveCodeBatchPage';
import { AreaCodeListPage } from '../../area-code';
import { StoreGroupCodeListPage } from '../../group-code';
import { WelcomeSettingsPage } from '../../welcome-settings';
import { QrMaterialPage } from '../../pages/QrMaterialPage';

/**
 * 获客码中心（/live-codes）：6 Tab 聚合
 * - store：门店活码（批量预检/生成/重试）
 * - wecom：企微活码（手工联系我活码 CRUD）
 * - area：区域码（扫码就近匹配门店）
 * - group：门店群（门店客户群群活码 / 满员自动建群）
 * - welcome：加好友欢迎语
 * - material：小程序物料码
 */
export function LiveCodesPage() {
  return (
    <StandardTabbedPage
      title="获客码中心"
      subtitle="统一管理门店活码、企微活码、区域码、门店群、加好友欢迎语与小程序推广物料码"
      tabs={[
        {
          key: 'store',
          label: '门店活码',
          icon: <ShopOutlined />,
          permission: 'livecode:read',
          children: <StoreLiveCodeBatchPage />,
        },
        {
          key: 'wecom',
          label: '企微活码',
          icon: <QrcodeOutlined />,
          permission: 'livecode:read',
          children: <LiveCodeListPage />,
        },
        {
          key: 'area',
          label: '区域码',
          icon: <EnvironmentOutlined />,
          permission: 'areacode:read',
          children: <AreaCodeListPage />,
        },
        {
          key: 'group',
          label: '门店群',
          icon: <TeamOutlined />,
          permission: 'groupcode:read',
          children: <StoreGroupCodeListPage />,
        },
        {
          key: 'welcome',
          label: '加好友欢迎语',
          icon: <MessageOutlined />,
          permission: 'livecode:read',
          children: <WelcomeSettingsPage />,
        },
        {
          key: 'material',
          label: '小程序物料码',
          icon: <TagOutlined />,
          permission: 'material:read',
          children: <QrMaterialPage />,
        },
      ]}
    />
  );
}
