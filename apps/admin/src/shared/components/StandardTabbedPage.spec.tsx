import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { renderWithProviders } from '../../test/render';
import { StandardTabbedPage } from './StandardTabbedPage';

const mockUserRef = vi.hoisted(() => ({
  current: {
    permissions: [] as string[],
    roles: [] as Array<{ slug: string }>,
  },
}));

vi.mock('../auth', () => ({
  useAuth: () => ({ user: mockUserRef.current }),
}));

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-search">{loc.search}</div>;
}

const SAMPLE_TABS = [
  { key: 'overview', label: '总览', permission: 'opsboard:read', children: <div>总览内容</div> },
  { key: 'copilot', label: '话术报表', permission: 'copilot:read', children: <div>话术内容</div> },
  { key: 'usage', label: '用量成本', permission: 'llmusage:read', children: <div>用量内容</div> },
] as const;

describe('StandardTabbedPage', () => {
  it('按用户权限裁剪子 Tab，且点击切换同步更新 URL ?tab=', () => {
    mockUserRef.current = {
      permissions: ['opsboard:read', 'llmusage:read'],
      roles: [],
    };

    renderWithProviders(
      <>
        <StandardTabbedPage title="AI 效率与 Copilot" tabs={SAMPLE_TABS} />
        <LocationProbe />
      </>,
      { route: '/opsboard' },
    );

    expect(screen.getByText('AI 效率与 Copilot')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '总览' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '话术报表' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '用量成本' })).toBeInTheDocument();
    expect(screen.getByText('总览内容')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '用量成本' }));
    expect(screen.getByText('用量内容')).toBeInTheDocument();
    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=usage');
  });

  it('URL ?tab= 指向无权或无效 Tab 时自动回退首个可见 Tab 并修正 URL', async () => {
    mockUserRef.current = {
      permissions: ['llmusage:read'],
      roles: [],
    };

    renderWithProviders(
      <>
        <StandardTabbedPage title="AI 效率与 Copilot" tabs={SAMPLE_TABS} />
        <LocationProbe />
      </>,
      { route: '/opsboard?tab=copilot' },
    );

    expect(screen.getByText('用量内容')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=usage');
    });
  });

  it('super_admin 可见全部子 Tab 并支持 URL 直达指定 Tab', () => {
    mockUserRef.current = {
      permissions: [],
      roles: [{ slug: 'super_admin' }],
    };

    renderWithProviders(<StandardTabbedPage title="AI 效率与 Copilot" tabs={SAMPLE_TABS} />, {
      route: '/opsboard?tab=copilot',
    });

    expect(screen.getByRole('tab', { name: '总览' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '话术报表' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '用量成本' })).toBeInTheDocument();
    expect(screen.getByText('话术内容')).toBeInTheDocument();
  });

  it('所有子 Tab 均无权限时展示友好提示', () => {
    mockUserRef.current = {
      permissions: ['order:read'],
      roles: [],
    };

    renderWithProviders(<StandardTabbedPage title="AI 效率与 Copilot" tabs={SAMPLE_TABS} />, {
      route: '/opsboard',
    });

    expect(screen.getByText('当前账号暂无可用子页面权限')).toBeInTheDocument();
  });
});
