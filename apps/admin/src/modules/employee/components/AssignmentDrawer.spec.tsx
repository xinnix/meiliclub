import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mockTrpc = vi.hoisted(() => ({
  employee: {
    listAssignments: { query: vi.fn() },
    advisorCustomers: { query: vi.fn() },
    getMany: { query: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mockTrpc,
}));

// antd Table 依赖 ResizeObserver（jsdom 未内置）
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { AssignmentDrawer } from './AssignmentDrawer';

describe('AssignmentDrawer 专属顾问（已加企微）名单展示', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTrpc.employee.listAssignments.query.mockResolvedValue({ items: [] });
    mockTrpc.employee.getMany.query.mockResolvedValue({ items: [] });
  });

  it('Contact 昵称/手机号回退；wx_ 占位 username 不直接露出，显示「微信顾客 · 短编号」', async () => {
    mockTrpc.employee.advisorCustomers.query.mockResolvedValue({
      staff: {
        storeStaffId: 'st1',
        staffName: '美容师甲',
        storeName: '滨江店',
        employee: { id: 'e1', name: '甲', wecomUserid: 'wx_jia' },
        wecomPaired: true,
      },
      items: [
        {
          bindingId: 'b1',
          userId: 'u_contact',
          nickname: null,
          username: 'wx_oIyFf7abcdef',
          phone: null,
          contactNickname: '企微小美',
          contactPhone: '13912345678',
          boundAt: '2026-12-01T00:00:00.000Z',
          store: { id: 's1', name: '滨江店' },
          source: 'WECOM_ADD',
          ownerEmployeeId: 'e1',
          ownerName: '甲',
          ownerConsistent: true,
          ownerMismatch: false,
          lastActiveAt: null,
        },
        {
          bindingId: 'b2',
          userId: 'user_abcdef123456',
          nickname: null,
          username: 'wx_oIyFf7abcdef',
          phone: null,
          contactNickname: null,
          contactPhone: null,
          boundAt: '2026-12-02T00:00:00.000Z',
          store: { id: 's1', name: '滨江店' },
          source: 'WECOM_ADD',
          ownerEmployeeId: 'e1',
          ownerName: '甲',
          ownerConsistent: true,
          ownerMismatch: false,
          lastActiveAt: null,
        },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    });

    renderWithAntd(<AssignmentDrawer open employeeId="e1" employeeName="甲" onClose={vi.fn()} />);

    fireEvent.click(screen.getByText('专属顾问（已加企微）'));

    await waitFor(() =>
      expect(mockTrpc.employee.advisorCustomers.query).toHaveBeenCalledWith(
        expect.objectContaining({ employeeId: 'e1' }),
      ),
    );
    expect(await screen.findByText('企微小美')).toBeInTheDocument();
    expect(screen.getByText('13912345678')).toBeInTheDocument();
    expect(screen.getByText('微信顾客 · 123456')).toBeInTheDocument();
    expect(screen.queryByText('wx_oIyFf7abcdef')).not.toBeInTheDocument();
  });

  it('区分「已加企微」与「待加企微」（商品分享继承）Tag', async () => {
    mockTrpc.employee.advisorCustomers.query.mockResolvedValue({
      staff: {
        storeStaffId: 'st1',
        staffName: '美容师甲',
        storeName: '滨江店',
        employee: { id: 'e1', name: '甲', wecomUserid: 'wx_jia' },
        wecomPaired: true,
      },
      items: [
        {
          bindingId: 'b-added',
          userId: 'u_added',
          nickname: '已加客户',
          username: null,
          phone: '13811112222',
          boundAt: '2026-12-01T00:00:00.000Z',
          store: { id: 's1', name: '滨江店' },
          source: 'WECOM_ADD',
          staffWecomAdded: true,
          staffWecomAddedAt: '2026-12-01T00:00:00.000Z',
          ownerEmployeeId: 'e1',
          ownerName: '甲',
          ownerConsistent: true,
          ownerMismatch: false,
          lastActiveAt: null,
        },
        {
          bindingId: 'b-pending',
          userId: 'u_pending',
          nickname: '分享继承客户',
          username: null,
          phone: '13833334444',
          boundAt: '2026-12-29T00:00:00.000Z',
          store: { id: 's1', name: '滨江店' },
          source: 'REFERRAL_SHARE',
          staffWecomAdded: false,
          staffWecomAddedAt: null,
          ownerEmployeeId: null,
          ownerName: null,
          ownerConsistent: false,
          ownerMismatch: false,
          lastActiveAt: null,
        },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    });

    renderWithAntd(<AssignmentDrawer open employeeId="e1" employeeName="甲" onClose={vi.fn()} />);

    fireEvent.click(screen.getByText('专属顾问（已加企微）'));

    expect(await screen.findByText('分享继承客户')).toBeInTheDocument();
    expect(screen.getByText('商品分享继承')).toBeInTheDocument();
    expect(screen.getByText('待加企微')).toBeInTheDocument();
    expect(screen.getByText('已加企微')).toBeInTheDocument();
  });
});
