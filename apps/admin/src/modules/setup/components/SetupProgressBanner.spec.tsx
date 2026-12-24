import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { SetupStatusResult } from '@meiliclub/shared';
import { renderWithProviders } from '../../../test/render';
import { SetupProgressBanner, SETUP_BANNER_DISMISS_KEY } from './SetupProgressBanner';

const authState = vi.hoisted(() => ({
  user: {
    roles: [{ slug: 'super_admin' }],
    permissions: [] as string[],
  } as { roles: Array<{ slug: string }>; permissions: string[] },
}));
const queryMock = vi.hoisted(() => vi.fn());

vi.mock('../../../shared/auth', () => ({ useAuth: () => authState }));
vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => ({ system: { setupStatus: { query: queryMock } } }),
}));

const makeStatus = (overrides: Partial<SetupStatusResult> = {}): SetupStatusResult => ({
  checkedAt: '2026-12-24T02:00:00.000Z',
  settingsVersion: 3,
  stages: [],
  steps: [],
  coreStageTotal: 6,
  coreStageCompleted: 2,
  coreCompleted: false,
  nextStep: {
    key: 'foundation.public_url',
    title: '公网 API 地址',
    stageKey: 'foundation',
    stageTitle: '底座与公网入口',
  },
  completedAt: null,
  completedById: null,
  ...overrides,
});

describe('SetupProgressBanner', () => {
  beforeEach(() => {
    localStorage.clear();
    queryMock.mockReset();
    authState.user = { roles: [{ slug: 'super_admin' }], permissions: [] };
  });

  it('核心阶段未全就绪时显示已完成 x/6 与下一步，收起后写 localStorage 并隐藏', async () => {
    queryMock.mockResolvedValue(makeStatus());
    renderWithProviders(<SetupProgressBanner />);

    expect(await screen.findByText('已完成 2/6 阶段')).toBeInTheDocument();
    expect(screen.getByText('下一步：底座与公网入口 · 公网 API 地址')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '收起' }));
    await waitFor(() => {
      expect(screen.queryByText('已完成 2/6 阶段')).not.toBeInTheDocument();
    });
    expect(localStorage.getItem(SETUP_BANNER_DISMISS_KEY)).toBe('1');
  });

  it('本地已收起时直接不显示且不发请求', () => {
    localStorage.setItem(SETUP_BANNER_DISMISS_KEY, '1');
    queryMock.mockResolvedValue(makeStatus());
    renderWithProviders(<SetupProgressBanner />);
    expect(screen.queryByText(/已完成/)).not.toBeInTheDocument();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('核心阶段全部完成时自动隐藏', async () => {
    queryMock.mockResolvedValue(
      makeStatus({
        coreStageCompleted: 6,
        coreCompleted: true,
        nextStep: null,
      }),
    );
    renderWithProviders(<SetupProgressBanner />);
    await waitFor(() => expect(queryMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/已完成/)).not.toBeInTheDocument();
  });

  it('已完成初始化（completedAt）时自动隐藏', async () => {
    queryMock.mockResolvedValue(
      makeStatus({
        coreStageCompleted: 6,
        coreCompleted: true,
        completedAt: '2026-12-24T03:00:00.000Z',
      }),
    );
    renderWithProviders(<SetupProgressBanner />);
    await waitFor(() => expect(queryMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/已完成/)).not.toBeInTheDocument();
  });

  it('无初始化引导权限的账号静默不显示且不发请求', () => {
    authState.user = { roles: [{ slug: 'operator' }], permissions: [] };
    queryMock.mockResolvedValue(makeStatus());
    renderWithProviders(<SetupProgressBanner />);
    expect(screen.queryByText(/系统初始化引导/)).not.toBeInTheDocument();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('查询失败时静默不显示（不阻塞工作台）', async () => {
    queryMock.mockRejectedValue(new Error('FORBIDDEN'));
    renderWithProviders(<SetupProgressBanner />);
    await waitFor(() => expect(queryMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/系统初始化引导/)).not.toBeInTheDocument();
  });
});
