import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  channel: {
    handover: {
      options: { query: vi.fn() },
      preview: { query: vi.fn() },
      execute: { mutate: vi.fn() },
    },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

// antd Select / Modal 依赖 ResizeObserver（jsdom 未内置）
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { BeauticianHandoverModal } from './BeauticianHandoverModal';

const OPTIONS = {
  storeStaffs: [
    {
      id: 'st_leave',
      externalId: 1001,
      name: '离职美容师',
      phone: '13800000001',
      storeId: 'store_a',
      storeName: '滨江店',
      employeeId: 'emp_leave',
      employee: { id: 'emp_leave', name: '离职成员', wecomUserid: 'wx_leave' },
      wecomPaired: true,
    },
    {
      id: 'st_target',
      externalId: 1002,
      name: '接手美容师',
      phone: '13800000002',
      storeId: 'store_a',
      storeName: '滨江店',
      employeeId: 'emp_target',
      employee: { id: 'emp_target', name: '接手成员', wecomUserid: 'wx_target' },
      wecomPaired: true,
    },
  ],
  employees: [
    { id: 'emp_leave', name: '离职成员', wecomUserid: 'wx_leave', phone: null },
    { id: 'emp_target', name: '接手成员', wecomUserid: 'wx_target', phone: null },
  ],
};

const PREVIEW = {
  warnings: ['未选择接手美容师：渠道绑定的美容师槽位将被清空（保留门店槽位）。'],
  crossStoreRequired: false,
  resolvedTarget: { storeStaffId: null, employeeId: null },
  channelBindings: {
    enabled: true,
    total: 3,
    wecomAdded: 2,
    pendingWecom: 1,
    action: 'CLEAR_STAFF_SLOT',
  },
  contacts: { enabled: true, total: 1, action: 'CLEAR' },
  advisorAssignments: { enabled: true, total: 1, action: 'REVOKE' },
  copilotTasks: { enabled: true, total: 2, action: 'RETURN_TO_POOL' },
  profitSharing: { unsettledCount: 2, unsettledAmountFen: 5000, note: '线下处理' },
  staffPoints: { accountCount: 1, balance: 320 },
};

const RESULT = {
  ok: true,
  steps: [
    { step: 'channelBindings', ok: true, count: 3 },
    { step: 'contacts', ok: true, count: 1 },
    { step: 'deactivate', ok: true, count: 1, detail: { storeStaffDeactivated: true } },
  ],
  summary: {
    channelBindingsMigrated: 3,
    contactsReassigned: 1,
    advisorAssignmentsRevoked: 1,
    advisorAssignmentsCreated: 0,
    copilotTasksMigrated: 2,
    storeStaffDeactivated: true,
    employeeDeactivated: false,
    failedCount: 0,
  },
};

describe('BeauticianHandoverModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTrpc.channel.handover.options.query.mockResolvedValue(OPTIONS);
    mockTrpc.channel.handover.preview.query.mockResolvedValue(PREVIEW);
    mockTrpc.channel.handover.execute.mutate.mockResolvedValue(RESULT);
  });

  it('选择离职对象 → 预览影响面（展示未结分账提示）→ 输入确认词后执行', async () => {
    renderWithAntd(<BeauticianHandoverModal open onClose={vi.fn()} />);

    await waitFor(() => expect(mockTrpc.channel.handover.options.query).toHaveBeenCalled());

    // 选择离职美容师（第一个 combobox）
    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.mouseDown(comboboxes[0]);
    fireEvent.click(await screen.findByText(/离职美容师 · 滨江店/));

    fireEvent.click(screen.getByRole('button', { name: '预览影响面' }));

    await waitFor(() =>
      expect(mockTrpc.channel.handover.preview.query).toHaveBeenCalledWith(
        expect.objectContaining({ storeStaffId: 'st_leave', targetStoreStaffId: null }),
      ),
    );
    expect(await screen.findByText(/2 笔 \/ ¥50\.00，请线下处理/)).toBeInTheDocument();

    // 未输入确认词时执行按钮禁用
    const executeBtn = screen.getByRole('button', { name: '执行交接' });
    expect(executeBtn).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('输入「确认交接」'), {
      target: { value: '确认交接' },
    });
    await waitFor(() => expect(executeBtn).not.toBeDisabled());

    fireEvent.click(executeBtn);
    await waitFor(() =>
      expect(mockTrpc.channel.handover.execute.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          storeStaffId: 'st_leave',
          employeeId: 'emp_leave',
          confirm: true,
        }),
      ),
    );
    expect(await screen.findByText('交接执行完成')).toBeInTheDocument();
  });

  it('候选加载失败展示错误态与重试', async () => {
    mockTrpc.channel.handover.options.query.mockRejectedValueOnce(new Error('网络错误'));
    renderWithAntd(<BeauticianHandoverModal open onClose={vi.fn()} />);
    expect(await screen.findByText('候选数据加载失败')).toBeInTheDocument();
    expect(screen.getByText(/重\s*试/)).toBeInTheDocument();
  });

  it('已停用·待交接身份：展示提示并在离职下拉打标', async () => {
    mockTrpc.channel.handover.options.query.mockResolvedValueOnce({
      ...OPTIONS,
      storeStaffs: [
        ...OPTIONS.storeStaffs,
        {
          id: 'st_off',
          externalId: 1003,
          name: '已停用美容师',
          phone: null,
          storeId: 'store_a',
          storeName: '滨江店',
          employeeId: null,
          employee: null,
          wecomPaired: false,
          isActive: false,
          pendingHandover: true,
          pendingHandoverCounts: { activeBindings: 2, pendingTasks: 1 },
        },
      ],
      employees: [
        ...OPTIONS.employees,
        {
          id: 'emp_off',
          name: '已停用成员',
          wecomUserid: 'wx_off',
          phone: null,
          isActive: false,
          pendingHandover: true,
          pendingHandoverCounts: { ownedContacts: 1, activeAssignments: 0, pendingTasks: 0 },
        },
      ],
    });
    renderWithAntd(<BeauticianHandoverModal open onClose={vi.fn()} />);

    expect(await screen.findByText('已停用·待交接')).toBeInTheDocument();
    expect(screen.getByText(/已停用美容师（美容师）、已停用成员（企微成员）/)).toBeInTheDocument();

    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.mouseDown(comboboxes[0]);
    expect(await screen.findByText(/已停用美容师 · 滨江店.*已停用·待交接/)).toBeInTheDocument();
  });
});
