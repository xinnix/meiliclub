import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { parseEnabledModules } from '@meiliclub/shared';
import { renderWithProviders } from '../../test/render';
import { AdminLayout } from './AdminLayout';

vi.mock('../auth', () => ({
  useAuth: () => ({
    user: {
      username: '测试超管',
      permissions: [],
      roles: [{ slug: 'super_admin' }],
    },
    logout: vi.fn(),
  }),
}));

describe('AdminLayout 壳层升级（Phase 1）', () => {
  it('展示美丽俱乐部品牌名、动态面包屑，且默认隐藏模块开关关闭项（即使 super_admin）', () => {
    renderWithProviders(
      <Routes>
        <Route path="/" element={<AdminLayout enabledModules={parseEnabledModules('')} />}>
          <Route path="orders/:id" element={<div>订单详情内容</div>} />
        </Route>
      </Routes>,
      { route: '/orders/ord_1001' },
    );

    // 品牌名（不再是「商家工作台」）
    expect(screen.getByText('美丽俱乐部')).toBeInTheDocument();
    expect(screen.queryByText('商家工作台')).not.toBeInTheDocument();

    // 动态面包屑：一级域 / 页面 / 详情上下文
    expect(screen.getAllByText('商品与交易').length).toBeGreaterThan(0);
    expect(screen.getAllByText('订单中心').length).toBeGreaterThan(0);
    expect(screen.getByText('订单详情')).toBeInTheDocument();

    // 默认关闭的模块（pos / externalOrder）即使对 super_admin 也不在侧栏出现
    expect(screen.queryByText('门店收银台')).not.toBeInTheDocument();
    expect(screen.queryByText('公域订单')).not.toBeInTheDocument();
  });

  it('开启 VITE_ENABLED_MODULES=pos 时侧栏展示门店收银台', () => {
    renderWithProviders(
      <Routes>
        <Route path="/" element={<AdminLayout enabledModules={parseEnabledModules('pos')} />}>
          <Route path="orders" element={<div>订单列表</div>} />
        </Route>
      </Routes>,
      { route: '/orders' },
    );

    expect(screen.getByText('门店收银台')).toBeInTheDocument();
    expect(screen.queryByText('公域订单')).not.toBeInTheDocument();
  });

  it('点击快速跳转按钮或按 ⌘K 打开命令面板', () => {
    renderWithProviders(
      <Routes>
        <Route path="/" element={<AdminLayout enabledModules={parseEnabledModules('')} />}>
          <Route path="dashboard" element={<div>工作台内容</div>} />
        </Route>
      </Routes>,
      { route: '/dashboard' },
    );

    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByPlaceholderText(/搜索页面/)).toBeInTheDocument();
  });
});
