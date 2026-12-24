import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { parseEnabledModules } from '@meiliclub/shared';
import { renderWithProviders } from '../../test/render';
import { CommandPalette } from './CommandPalette';
import { buildCommandPaletteEntries, filterCommandPaletteEntries } from './commandPaletteUtils';

const mockUserRef = vi.hoisted(() => ({
  current: {
    permissions: [] as string[],
    roles: [{ slug: 'super_admin' }] as Array<{ slug: string }>,
  },
}));

vi.mock('../auth', () => ({
  useAuth: () => ({ user: mockUserRef.current }),
}));

function LocationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="current-url">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

describe('CommandPalette 索引构建与过滤', () => {
  it('即使对 super_admin，默认关闭的模块不会进入命令面板；contentStudio 默认启用可见', () => {
    const superAdmin = { permissions: [], roles: [{ slug: 'super_admin' }] };

    const defaultEntries = buildCommandPaletteEntries(superAdmin, parseEnabledModules(''));
    expect(defaultEntries.some((e) => e.path === '/pos')).toBe(false);
    expect(defaultEntries.some((e) => e.path === '/external-orders')).toBe(false);
    expect(defaultEntries.some((e) => e.path === '/content-tasks')).toBe(true);
    expect(defaultEntries.some((e) => e.path === '/content-tasks?tab=tasks')).toBe(true);
    expect(defaultEntries.some((e) => e.path === '/kf/style')).toBe(false);

    const posEnabled = buildCommandPaletteEntries(superAdmin, parseEnabledModules('pos'));
    expect(posEnabled.some((e) => e.path === '/pos')).toBe(true);
    expect(posEnabled.some((e) => e.path === '/external-orders')).toBe(false);
  });

  it('按权限过滤页面与子 Tab（如仅持 gift:read 时可见积分商城礼品，不可见会员等级）', () => {
    const entries = buildCommandPaletteEntries(
      { permissions: ['gift:read'], roles: [] },
      parseEnabledModules(''),
    );
    expect(entries.some((e) => e.path === '/points')).toBe(true);
    expect(entries.some((e) => e.path === '/points?tab=gifts')).toBe(true);
    expect(entries.some((e) => e.path === '/points?tab=levels')).toBe(false);
    expect(entries.some((e) => e.path === '/roles')).toBe(false);
  });

  it('支持按中文菜单名、子 Tab 名、历史别名关键词模糊搜索', () => {
    const entries = buildCommandPaletteEntries(
      { permissions: [], roles: [{ slug: 'super_admin' }] },
      parseEnabledModules(''),
    );

    expect(filterCommandPaletteEntries(entries, '会员等级').map((e) => e.path)).toContain(
      '/points?tab=levels',
    );
    expect(filterCommandPaletteEntries(entries, '分账回退').map((e) => e.path)).toContain(
      '/settlement/profit-sharing?tab=returns',
    );
    expect(filterCommandPaletteEntries(entries, '死信').map((e) => e.path)).toContain(
      '/itemcode/inbox?tab=dead-letter',
    );
    expect(filterCommandPaletteEntries(entries, '系统体检').map((e) => e.path)).toContain(
      '/settings/overview',
    );
    expect(filterCommandPaletteEntries(entries, 'AI 选题').map((e) => e.path)).toContain(
      '/content-tasks?tab=tasks',
    );
    expect(filterCommandPaletteEntries(entries, '推送朋友圈').map((e) => e.path)).toContain(
      '/content-tasks?tab=moments',
    );
  });
});

describe('CommandPalette 交互', () => {
  it('输入关键词后回车直达目标子 Tab 并关闭面板', () => {
    mockUserRef.current = {
      permissions: [],
      roles: [{ slug: 'super_admin' }],
    };
    const onClose = vi.fn();

    renderWithProviders(
      <>
        <CommandPalette open onClose={onClose} enabledModules={parseEnabledModules('')} />
        <LocationProbe />
      </>,
      { route: '/dashboard' },
    );

    const input = screen.getByPlaceholderText(/搜索页面/);
    fireEvent.change(input, { target: { value: '区域码' } });
    expect(screen.getByText(/获客码中心 · 区域码/)).toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('current-url')).toHaveTextContent('/live-codes?tab=area');
  });
});
