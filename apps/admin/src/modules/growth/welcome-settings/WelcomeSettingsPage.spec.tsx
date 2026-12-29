import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderWithAntd } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  liveCode: {
    getWelcomeMessage: { query: vi.fn() },
    saveWelcomeMessage: { mutate: vi.fn() },
    getWelcomeDefault: { query: vi.fn() },
    saveWelcomeDefault: { mutate: vi.fn() },
    getMany: { query: vi.fn() },
    update: { mutate: vi.fn() },
  },
  welcomeGift: {
    list: { query: vi.fn().mockResolvedValue({ items: [] }) },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

vi.mock('@refinedev/core', () => ({
  useList: () => ({ result: { data: [] } }),
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { WelcomeSettingsPage } from './WelcomeSettingsPage';

function renderPage() {
  renderWithAntd(
    <MemoryRouter>
      <WelcomeSettingsPage />
    </MemoryRouter>,
  );
}

describe('WelcomeSettingsPage 固定文案编辑', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTrpc.liveCode.getWelcomeDefault.query.mockResolvedValue({ card: null, skinCoverUrl: null });
    mockTrpc.liveCode.getMany.query.mockResolvedValue({ items: [] });
    mockTrpc.liveCode.saveWelcomeMessage.mutate.mockResolvedValue({ success: true });
  });

  it('读取已存文案并展示变量渲染预览', async () => {
    mockTrpc.liveCode.getWelcomeMessage.query.mockResolvedValue({
      text: '你好 {{nickname}}，购买过 {{skuNames}}',
      defaultText: '默认文案',
    });
    renderPage();

    const textarea = (await screen.findByPlaceholderText('默认文案')) as HTMLTextAreaElement;
    await waitFor(() => expect(textarea.value).toBe('你好 {{nickname}}，购买过 {{skuNames}}'));
    expect(screen.getByText('你好 小美，购买过 修护精华、安瓶面霜')).toBeInTheDocument();
  });

  it('编辑文案实时预览并保存', async () => {
    mockTrpc.liveCode.getWelcomeMessage.query.mockResolvedValue({
      text: null,
      defaultText: '默认文案',
    });
    renderPage();
    const textarea = (await screen.findByPlaceholderText('默认文案')) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '  {{nickname}}您好～  ' } });
    expect(screen.getByText('小美您好～')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /保\s*存/ })[0]);
    await waitFor(() =>
      expect(mockTrpc.liveCode.saveWelcomeMessage.mutate).toHaveBeenCalledWith({
        text: '{{nickname}}您好～',
      }),
    );
  });

  it('清空文案保存为 null（恢复默认模板）', async () => {
    mockTrpc.liveCode.getWelcomeMessage.query.mockResolvedValue({
      text: '旧文案',
      defaultText: '默认文案',
    });
    renderPage();
    const textarea = (await screen.findByPlaceholderText('默认文案')) as HTMLTextAreaElement;
    await waitFor(() => expect(textarea.value).toBe('旧文案'));
    fireEvent.change(textarea, { target: { value: '   ' } });
    fireEvent.click(screen.getAllByRole('button', { name: /保\s*存/ })[0]);
    await waitFor(() =>
      expect(mockTrpc.liveCode.saveWelcomeMessage.mutate).toHaveBeenCalledWith({ text: null }),
    );
  });
});
