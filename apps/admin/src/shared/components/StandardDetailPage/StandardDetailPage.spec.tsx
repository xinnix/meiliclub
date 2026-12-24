import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { Tag } from 'antd';
import { renderWithProviders } from '../../../test/render';
import { SourceOriginBadge } from '../SourceOriginBadge';
import { StandardDetailPage } from './StandardDetailPage';

const mockUser = vi.hoisted(() => ({
  current: {
    roles: [{ slug: 'operator' }],
    permissions: ['contact:read', 'order:read'],
  },
}));

vi.mock('../../auth', () => ({
  useAuth: () => ({ user: mockUser.current }),
}));

describe('StandardDetailPage（360 详情页壳层）', () => {
  it('渲染顶部摘要卡片、来源徽标、指标条与权限过滤后的 Tabs', () => {
    renderWithProviders(
      <StandardDetailPage
        title="滨江旗舰店"
        subtitle="杭州市滨江区"
        status={<Tag color="green">营业中</Tag>}
        originBadge={<SourceOriginBadge source="itemcode" />}
        metrics={[
          { key: 'staff', label: '在职美容师', value: '5 / 6', suffix: '人' },
          { key: 'orders', label: '关联订单', value: 128, suffix: '单' },
        ]}
        tabs={[
          { key: 'overview', label: '基础档案', children: <div>概览正文</div> },
          {
            key: 'orders',
            label: '关联订单',
            count: 128,
            permission: 'order:read',
            children: <div>订单正文</div>,
          },
          {
            key: 'secret',
            label: '财务机密',
            permission: 'finance:secret',
            children: <div>无权可见</div>,
          },
        ]}
      />,
      { route: '/stores/s1' },
    );

    expect(screen.getByRole('heading', { name: '滨江旗舰店' })).toBeInTheDocument();
    expect(screen.getByText('杭州市滨江区')).toBeInTheDocument();
    expect(screen.getByText('营业中')).toBeInTheDocument();
    expect(screen.getByText('来源：一物一码中台')).toBeInTheDocument();
    expect(screen.getByText('在职美容师')).toBeInTheDocument();
    expect(screen.getByText('5 / 6')).toBeInTheDocument();
    expect(screen.getByText('概览正文')).toBeInTheDocument();

    // 权限过滤：有 order:read 可见，无 finance:secret 被裁剪
    expect(screen.getByRole('tab', { name: /关联订单/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /财务机密/ })).not.toBeInTheDocument();

    // 切换 Tab 展示对应内容
    fireEvent.click(screen.getByRole('tab', { name: /关联订单/ }));
    expect(screen.getByText('订单正文')).toBeInTheDocument();
  });

  it('URL ?tab= 指向无权或无效 Tab 时自动回退首个可见 Tab', () => {
    renderWithProviders(
      <StandardDetailPage
        title="测试详情"
        tabs={[
          { key: 'overview', label: '概览', children: <div>首个可见内容</div> },
          { key: 'secret', label: '受限', permission: 'admin:only', children: <div>不可见</div> },
        ]}
      />,
      { route: '/customers/c1?tab=secret' },
    );

    expect(screen.getByText('首个可见内容')).toBeInTheDocument();
    expect(screen.queryByText('不可见')).not.toBeInTheDocument();
  });

  it('notFound=true 时展示空态与返回按钮', () => {
    renderWithProviders(
      <StandardDetailPage title="详情" notFound notFoundDescription="客户档案不存在" />,
    );

    expect(screen.getByText('客户档案不存在')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /返回列表/ })).toBeInTheDocument();
  });
});
