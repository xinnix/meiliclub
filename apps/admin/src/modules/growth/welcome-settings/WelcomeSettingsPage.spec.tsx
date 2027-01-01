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
    getWelcomeSceneTemplates: { query: vi.fn() },
    saveWelcomeSceneTemplates: { mutate: vi.fn() },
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
    mockTrpc.liveCode.getWelcomeSceneTemplates.query.mockResolvedValue({ templates: {} });
    mockTrpc.liveCode.saveWelcomeSceneTemplates.mutate.mockResolvedValue({ success: true });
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

describe('WelcomeSettingsPage 场景欢迎语', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTrpc.liveCode.getWelcomeDefault.query.mockResolvedValue({ card: null, skinCoverUrl: null });
    mockTrpc.liveCode.getMany.query.mockResolvedValue({ items: [] });
    mockTrpc.liveCode.saveWelcomeMessage.mutate.mockResolvedValue({ success: true });
    mockTrpc.liveCode.getWelcomeSceneTemplates.query.mockResolvedValue({ templates: {} });
    mockTrpc.liveCode.saveWelcomeSceneTemplates.mutate.mockResolvedValue({ success: true });
  });

  it('渲染线上/线下两张场景卡，读取已存文案并展示预览', async () => {
    mockTrpc.liveCode.getWelcomeMessage.query.mockResolvedValue({
      text: null,
      defaultText: '全局默认文案 {{nickname}}',
    });
    mockTrpc.liveCode.getWelcomeSceneTemplates.query.mockResolvedValue({
      templates: {
        EMPLOYEE_ONLINE: { text: '线上欢迎 {{nickname}}', card: null },
        DIRECT_CARD: { text: '线下欢迎 {{nickname}}', card: null },
      },
    });
    renderPage();

    expect(await screen.findByText('场景欢迎语 · 线上 · 员工个人码')).toBeInTheDocument();
    expect(screen.getByText('场景欢迎语 · 线下 · 员工企微名片')).toBeInTheDocument();
    const onlineTextarea = (await screen.findByDisplayValue(
      '线上欢迎 {{nickname}}',
    )) as HTMLTextAreaElement;
    expect(onlineTextarea).toBeInTheDocument();
    expect(screen.getByText('线上欢迎 小美')).toBeInTheDocument();
    expect(screen.getByText('线下欢迎 小美')).toBeInTheDocument();
  });

  it('留空场景文案预览回落全局默认文案', async () => {
    mockTrpc.liveCode.getWelcomeMessage.query.mockResolvedValue({
      text: null,
      defaultText: '全局默认文案 {{nickname}}',
    });
    renderPage();
    await screen.findByText('场景欢迎语 · 线上 · 员工个人码');
    // 两张场景卡各有一条回落全局默认的预览
    await waitFor(() =>
      expect(screen.getAllByText('跟随全局默认：全局默认文案 小美').length).toBeGreaterThanOrEqual(
        2,
      ),
    );
  });

  it('编辑场景文案并保存，走新接口且保留另一场景配置', async () => {
    mockTrpc.liveCode.getWelcomeMessage.query.mockResolvedValue({
      text: null,
      defaultText: '默认文案',
    });
    mockTrpc.liveCode.getWelcomeSceneTemplates.query.mockResolvedValue({
      templates: {
        DIRECT_CARD: { text: '线下已有文案', card: null },
      },
    });
    renderPage();
    await screen.findByText('场景欢迎语 · 线上 · 员工个人码');
    await waitFor(() => expect(screen.getByDisplayValue('线下已有文案')).toBeInTheDocument());
    const onlineTextarea = screen.getAllByPlaceholderText(
      '留空则使用全局默认：默认文案',
    )[0] as HTMLTextAreaElement;
    fireEvent.change(onlineTextarea, { target: { value: '  线上新文案 {{nickname}}  ' } });
    expect(screen.getByText('线上新文案 小美')).toBeInTheDocument();

    // 保存按钮顺序：全局文案、默认欢迎礼、线上场景、线下场景
    fireEvent.click(screen.getAllByRole('button', { name: /保\s*存/ })[2]);
    await waitFor(() =>
      expect(mockTrpc.liveCode.saveWelcomeSceneTemplates.mutate).toHaveBeenCalledWith({
        templates: {
          EMPLOYEE_ONLINE: { text: '线上新文案 {{nickname}}', card: null },
          DIRECT_CARD: { text: '线下已有文案', card: null },
        },
      }),
    );
  });
});
