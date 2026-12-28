import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mocks = vi.hoisted(() => ({
  inventory: {
    logs: { query: vi.fn() },
  },
  product: {
    getMany: { query: vi.fn() },
  },
}));

vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => mocks,
}));

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverMock;
}

import { StockLogDrawer } from './StockLogDrawer';
import { formatLogDelta } from './stockLogLogic';

const LOG_ROWS = [
  {
    id: 'log_1',
    productId: 'p1',
    productName: '神经酰胺精华',
    type: 'RESERVE',
    delta: -1,
    beforeStock: 10,
    afterStock: 9,
    orderId: 'ord_1',
    orderNo: 'ORD202612270001',
    reason: '下单预扣',
    note: null,
    operatorId: null,
    operatorName: null,
    createdAt: '2026-12-27T02:30:00.000Z',
  },
  {
    id: 'log_2',
    productId: 'p1',
    productName: '神经酰胺精华',
    type: 'ADJUST_SET',
    delta: 5,
    beforeStock: 9,
    afterStock: 14,
    orderId: null,
    orderNo: null,
    reason: '采购入库',
    note: '到货补录',
    operatorId: 'admin_1',
    operatorName: '管理员甲',
    createdAt: '2026-12-26T08:00:00.000Z',
  },
];

describe('formatLogDelta', () => {
  it('正数带 + 号，负数保留负号', () => {
    expect(formatLogDelta(5)).toBe('+5');
    expect(formatLogDelta(-3)).toBe('-3');
    expect(formatLogDelta(0)).toBe('0');
  });
});

describe('StockLogDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.inventory.logs.query.mockResolvedValue({
      list: LOG_ROWS,
      total: 2,
      page: 1,
      pageSize: 10,
    });
    mocks.product.getMany.query.mockResolvedValue({ items: [{ id: 'p1', name: '神经酰胺精华' }] });
  });

  it('从行带入 productId 查询并渲染流水列（类型 Tag / 变动符号 / 前→后 / 订单号 / 操作人）', async () => {
    renderWithAntd(
      <StockLogDrawer open productId="p1" productName="神经酰胺精华" onClose={vi.fn()} />,
    );

    await waitFor(() =>
      expect(mocks.inventory.logs.query).toHaveBeenCalledWith({
        productId: 'p1',
        page: 1,
        pageSize: 10,
      }),
    );

    expect((await screen.findAllByText('下单预扣')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('盘点设置')).toBeInTheDocument();
    expect(screen.getByText('-1')).toBeInTheDocument();
    expect(screen.getByText('+5')).toBeInTheDocument();
    expect(screen.getByText('10 → 9')).toBeInTheDocument();
    expect(screen.getByText('9 → 14')).toBeInTheDocument();
    expect(screen.getByText('ORD202612270001')).toBeInTheDocument();
    expect(screen.getByText('采购入库 / 到货补录')).toBeInTheDocument();
    expect(screen.getByText('管理员甲')).toBeInTheDocument();
    expect(screen.getByText('系统')).toBeInTheDocument();
  });

  it('按类型筛选时把 type 传给 inventory.logs 并重置分页', async () => {
    renderWithAntd(<StockLogDrawer open onClose={vi.fn()} />);

    await waitFor(() =>
      expect(mocks.inventory.logs.query).toHaveBeenCalledWith({ page: 1, pageSize: 10 }),
    );
    expect(mocks.inventory.logs.query.mock.calls[0][0]).not.toHaveProperty('productId');

    const typeSelect = document.querySelectorAll('.ant-select-selector')[1];
    fireEvent.mouseDown(typeSelect);
    fireEvent.click(screen.getByTitle('盘点设置'));

    await waitFor(() =>
      expect(mocks.inventory.logs.query).toHaveBeenCalledWith({
        type: 'ADJUST_SET',
        page: 1,
        pageSize: 10,
      }),
    );
  });

  it('商品搜索触发 product.getMany 关键词查询', async () => {
    renderWithAntd(<StockLogDrawer open onClose={vi.fn()} />);
    await waitFor(() => expect(mocks.product.getMany.query).toHaveBeenCalled());

    const productSelectInput = document.querySelectorAll(
      '.ant-select-selector input',
    )[0] as HTMLInputElement;
    fireEvent.change(productSelectInput, { target: { value: '精华' } });
    await waitFor(() =>
      expect(mocks.product.getMany.query).toHaveBeenCalledWith(
        expect.objectContaining({ search: '精华' }),
      ),
    );
  });

  it('接口异常展示错误态并可重试', async () => {
    mocks.inventory.logs.query.mockRejectedValueOnce(new Error('加载失败'));
    renderWithAntd(<StockLogDrawer open onClose={vi.fn()} />);

    expect(await screen.findByText('加载失败')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /重\s*试/ })).toBeInTheDocument();
  });
});
