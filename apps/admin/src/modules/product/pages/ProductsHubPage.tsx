import { useState } from 'react';
import { Segmented, Space, Typography } from 'antd';
import {
  HighlightOutlined,
  QrcodeOutlined,
  ShoppingOutlined,
  DatabaseOutlined,
} from '@ant-design/icons';
import { isSuperAdminUser } from '@meiliclub/shared';
import { StandardTabbedPage } from '../../../shared/components';
import { useAuth } from '../../../shared/auth';
import { ProductListPage } from './ProductListPage';
import { ProductCategoryListPage } from './ProductCategoryListPage';
import { InventoryListPage } from './InventoryListPage';
import { SkinServiceItemListPage, ServiceCategoryListPage } from '../../skin';
import { ItemcodeCategoryListPage, ItemcodeProductListPage } from '../../itemcode';

function MallProductTabContent() {
  const { user } = useAuth();
  const canReadCategories =
    isSuperAdminUser(user) || (user?.permissions ?? []).includes('productCategory:read');
  const [subView, setSubView] = useState<'products' | 'categories'>('products');
  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Segmented
        value={subView}
        onChange={(v) => setSubView(v as 'products' | 'categories')}
        options={[
          { label: '商品列表', value: 'products' },
          ...(canReadCategories ? [{ label: '分类管理', value: 'categories' }] : []),
        ]}
      />
      {subView === 'categories' && canReadCategories ? (
        <ProductCategoryListPage />
      ) : (
        <ProductListPage />
      )}
    </Space>
  );
}

function SkinServiceTabContent() {
  const [subView, setSubView] = useState<'items' | 'categories'>('items');
  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Segmented
        value={subView}
        onChange={(v) => setSubView(v as 'items' | 'categories')}
        options={[
          { label: '服务项目', value: 'items' },
          { label: '分类管理', value: 'categories' },
        ]}
      />
      {subView === 'items' ? <SkinServiceItemListPage /> : <ServiceCategoryListPage />}
    </Space>
  );
}

function ItemcodeCatalogTabContent() {
  const [subView, setSubView] = useState<'products' | 'categories'>('products');
  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Segmented
          value={subView}
          onChange={(v) => setSubView(v as 'products' | 'categories')}
          options={[
            { label: '一物一码正品字典（只读）', value: 'products' },
            { label: '产品类别与扫码积分倍率', value: 'categories' },
          ]}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          扫码积分 = 售价 × 对应产品类别倍率；正品字典由一物一码中台同步
        </Typography.Text>
      </div>
      {subView === 'products' ? <ItemcodeProductListPage /> : <ItemcodeCategoryListPage />}
    </Space>
  );
}

/**
 * 商品与服务聚合页（/products）：
 * 聚合商城商品 / 护肤服务 / 一物一码正品与倍率 / 库存管理 4 个 Tab。
 */
export function ProductsHubPage() {
  return (
    <StandardTabbedPage
      title="商品与服务"
      subtitle="统一维护小程序商城商品、测肤到店护肤服务项目及一物一码正品字典与积分倍率"
      tabs={[
        {
          key: 'products',
          label: '商城商品',
          icon: <ShoppingOutlined />,
          permission: 'product:read',
          children: <MallProductTabContent />,
        },
        {
          key: 'services',
          label: '护肤服务',
          icon: <HighlightOutlined />,
          permission: 'skinServiceItem:read',
          children: <SkinServiceTabContent />,
        },
        {
          key: 'itemcode',
          label: '一物一码正品与倍率',
          icon: <QrcodeOutlined />,
          permission: 'itemcode:read',
          children: <ItemcodeCatalogTabContent />,
        },
        {
          key: 'inventory',
          label: '库存管理',
          icon: <DatabaseOutlined />,
          permission: 'inventory:read',
          children: <InventoryListPage />,
        },
      ]}
    />
  );
}
