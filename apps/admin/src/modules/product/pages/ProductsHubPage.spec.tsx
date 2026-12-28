import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const authState = vi.hoisted(() => ({
  user: { roles: [] as { slug: string }[], permissions: [] as string[] },
}));

vi.mock('../../../shared/auth', () => ({
  useAuth: () => ({ user: authState.user }),
}));

vi.mock('./ProductListPage', () => ({
  ProductListPage: () => <div>商品列表内容</div>,
}));
vi.mock('./ProductCategoryListPage', () => ({
  ProductCategoryListPage: () => <div>分类管理内容</div>,
}));
vi.mock('./InventoryListPage', () => ({
  InventoryListPage: () => <div>库存管理内容</div>,
}));
vi.mock('../../skin', () => ({
  SkinServiceItemListPage: () => <div>服务项目内容</div>,
  ServiceCategoryListPage: () => <div>服务分类内容</div>,
}));
vi.mock('../../itemcode', () => ({
  ItemcodeCategoryListPage: () => <div>字典分类内容</div>,
  ItemcodeProductListPage: () => <div>字典内容</div>,
}));

import { ProductsHubPage } from './ProductsHubPage';

describe('ProductsHubPage 库存管理 Tab', () => {
  it('无 inventory:read 权限时不显示库存管理 Tab', () => {
    authState.user = { roles: [], permissions: ['product:read'] };
    renderWithProviders(<ProductsHubPage />, { route: '/products' });

    expect(screen.getByRole('tab', { name: /商城商品/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /库存管理/ })).not.toBeInTheDocument();
    expect(screen.getByText('商品列表内容')).toBeInTheDocument();
  });

  it('有 inventory:read 权限可见并可经 URL ?tab=inventory 直达库存管理', () => {
    authState.user = { roles: [], permissions: ['inventory:read'] };
    renderWithProviders(<ProductsHubPage />, { route: '/products?tab=inventory' });

    expect(screen.getByRole('tab', { name: /库存管理/ })).toBeInTheDocument();
    expect(screen.getByText('库存管理内容')).toBeInTheDocument();
  });

  it('super_admin 可见全部 4 个 Tab', () => {
    authState.user = { roles: [{ slug: 'super_admin' }], permissions: [] };
    renderWithProviders(<ProductsHubPage />, { route: '/products' });

    for (const name of ['商城商品', '护肤服务', '一物一码正品与倍率', '库存管理']) {
      expect(screen.getByRole('tab', { name: new RegExp(name) })).toBeInTheDocument();
    }
  });
});
