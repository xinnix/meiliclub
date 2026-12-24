import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  agentRun: {
    staff: {
      list: { query: vi.fn() },
      getOne: { query: vi.fn() },
    },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { StaffAgentRunListPage } from './StaffAgentRunListPage';

beforeEach(() => {
  vi.clearAllMocks();
  mockTrpc.agentRun.staff.list.query.mockResolvedValue({
    items: [
      {
        id: 'sar_1',
        staffAccountId: 'sa_1',
        staffExtId: 1001,
        staffAccount: {
          id: 'sa_1',
          name: '王店长',
          scope: 'STORE',
          dealerName: '滨江旗舰店',
          brandName: '罗丽芬',
          staffExtId: 1001,
        },
        sceneKey: 'staff_chat',
        status: 'SUCCESS',
        toolNames: ['query_store_health', 'create_tasks'],
        actionCount: 2,
        inputTokens: 900,
        outputTokens: 320,
        latencyMs: 1450,
        resultSummary: '已整理门店近 7 天核销概况并起草回访任务',
        error: null,
        refType: null,
        refId: null,
        createdAt: '2026-12-22T10:00:00.000Z',
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
  });

  mockTrpc.agentRun.staff.getOne.query.mockResolvedValue({
    id: 'sar_1',
    staffAccountId: 'sa_1',
    staffExtId: 1001,
    staffAccount: {
      id: 'sa_1',
      name: '王店长',
      scope: 'STORE',
      dealerName: '滨江旗舰店',
      brandName: '罗丽芬',
      staffExtId: 1001,
    },
    sceneKey: 'staff_chat',
    status: 'SUCCESS',
    toolNames: ['create_tasks'],
    actionCount: 1,
    inputTokens: 900,
    outputTokens: 320,
    latencyMs: 1450,
    resultSummary: '已整理门店近 7 天核销概况并起草回访任务',
    error: null,
    refType: null,
    refId: null,
    createdAt: '2026-12-22T10:00:00.000Z',
    actions: [
      {
        id: 'saa_1',
        runId: 'sar_1',
        toolName: 'create_tasks',
        args: { title: '回访林小美' },
        status: 'CONFIRMED',
        result: '已创建 1 条跟进任务',
        error: null,
        confirmedAt: '2026-12-22T10:01:00.000Z',
        createdAt: '2026-12-22T10:00:30.000Z',
      },
    ],
  });
});

describe('StaffAgentRunListPage（员工端小芬审计）', () => {
  it('展示员工端小芬运行记录，点击动作链抽屉展示完整 StaffAgentAction 步骤', async () => {
    renderWithProviders(<StaffAgentRunListPage />);

    expect(await screen.findByText('王店长')).toBeInTheDocument();
    expect(screen.getByText('小芬对话')).toBeInTheDocument();
    expect(screen.getByText('2 步')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '动作链' }));
    expect(await screen.findByText(/#1 create_tasks/)).toBeInTheDocument();
    expect(screen.getByText('已创建 1 条跟进任务')).toBeInTheDocument();
    expect(screen.getByText('已确认执行')).toBeInTheDocument();
  });
});
