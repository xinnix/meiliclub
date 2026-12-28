import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mocks = vi.hoisted(() => ({
  inventory: {
    adjust: { mutate: vi.fn() },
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

import { StockAdjustDrawer } from './StockAdjustDrawer';
import { computeAfterStock } from './stockAdjustLogic';

function selectReason(label: string) {
  const selector = document.querySelector('.ant-select-selector')!;
  fireEvent.mouseDown(selector);
  fireEvent.click(screen.getByTitle(label));
}

describe('computeAfterStock', () => {
  it('SET 直接取数量，DELTA 在当前库存上增减，不限库存 DELTA 返回 null', () => {
    expect(computeAfterStock(10, 'SET', 3)).toBe(3);
    expect(computeAfterStock(10, 'DELTA', -4)).toBe(6);
    expect(computeAfterStock(null, 'SET', 0)).toBe(0);
    expect(computeAfterStock(null, 'DELTA', 5)).toBeNull();
  });
});

describe('StockAdjustDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.inventory.adjust.mutate.mockResolvedValue({
      beforeStock: 10,
      stock: 5,
    });
  });

  it('盘点设置（SET）：未选原因禁用提交；选原因后提交参数正确并提示 X → Y', async () => {
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    renderWithAntd(
      <StockAdjustDrawer
        open
        product={{ id: 'p1', name: '神经酰胺精华', stock: 10 }}
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );

    expect(screen.getAllByText('神经酰胺精华').length).toBeGreaterThan(0);
    const submit = screen.getByRole('button', { name: '确认调整' });
    fireEvent.change(screen.getByPlaceholderText('请输入盘点后的库存数量（≥0）'), {
      target: { value: '5' },
    });
    // 已填数量但必填原因未选 → 禁用
    expect(submit).toBeDisabled();

    selectReason('采购入库');
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);

    await waitFor(() =>
      expect(mocks.inventory.adjust.mutate).toHaveBeenCalledWith({
        productId: 'p1',
        mode: 'SET',
        quantity: 5,
        reason: '采购入库',
      }),
    );
    expect(await screen.findByText('库存已调整：10 → 5')).toBeInTheDocument();
    expect(onSuccess).toHaveBeenCalledWith(10, 5);
    expect(onClose).toHaveBeenCalled();
  });

  it('出入库增减（DELTA）：预览变负数时禁用提交并提示；非负时提交 DELTA', async () => {
    mocks.inventory.adjust.mutate.mockResolvedValue({ beforeStock: 10, stock: 15 });
    const onClose = vi.fn();
    renderWithAntd(
      <StockAdjustDrawer open product={{ id: 'p1', name: '精华', stock: 10 }} onClose={onClose} />,
    );

    fireEvent.click(screen.getByText('出入库增减（+ 或 −）'));
    fireEvent.change(screen.getByPlaceholderText('例如 10 入库 / -2 出库'), {
      target: { value: '-20' },
    });
    selectReason('损耗');

    expect(screen.getByText('库存不足，调整后不能为负数')).toBeInTheDocument();
    expect(screen.getByText(/-10（库存不足）/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认调整' })).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('例如 10 入库 / -2 出库'), {
      target: { value: '5' },
    });
    expect(screen.getByText('15')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: '确认调整' });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);

    await waitFor(() =>
      expect(mocks.inventory.adjust.mutate).toHaveBeenCalledWith({
        productId: 'p1',
        mode: 'DELTA',
        quantity: 5,
        reason: '损耗',
      }),
    );
  });

  it('DELTA 且当前库存不限：提示先盘点设置并禁用提交', () => {
    renderWithAntd(
      <StockAdjustDrawer
        open
        product={{ id: 'p2', name: '不限库存商品', stock: null }}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('出入库增减（+ 或 −）'));
    fireEvent.change(screen.getByPlaceholderText('例如 10 入库 / -2 出库'), {
      target: { value: '5' },
    });
    selectReason('采购入库');

    expect(screen.getByText('未设置库存的商品请先用盘点设置')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认调整' })).toBeDisabled();
  });

  it('后端报错时展示后端中文 message 且不关闭抽屉', async () => {
    mocks.inventory.adjust.mutate.mockRejectedValue(new Error('库存不足，调整后不能为负数'));
    const onClose = vi.fn();
    renderWithAntd(
      <StockAdjustDrawer open product={{ id: 'p1', name: '精华', stock: 2 }} onClose={onClose} />,
    );

    fireEvent.change(screen.getByPlaceholderText('请输入盘点后的库存数量（≥0）'), {
      target: { value: '1' },
    });
    selectReason('盘亏');
    fireEvent.click(screen.getByRole('button', { name: '确认调整' }));

    expect(await screen.findByText('库存不足，调整后不能为负数')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('带备注时随 payload 提交', async () => {
    mocks.inventory.adjust.mutate.mockResolvedValue({ beforeStock: 10, stock: 10 });
    renderWithAntd(
      <StockAdjustDrawer open product={{ id: 'p1', name: '精华', stock: 10 }} onClose={vi.fn()} />,
    );

    fireEvent.change(screen.getByPlaceholderText('请输入盘点后的库存数量（≥0）'), {
      target: { value: '10' },
    });
    selectReason('其他');
    fireEvent.change(screen.getByPlaceholderText('可选，补充说明本次调整'), {
      target: { value: '盘点校正' },
    });
    fireEvent.click(screen.getByRole('button', { name: '确认调整' }));

    await waitFor(() =>
      expect(mocks.inventory.adjust.mutate).toHaveBeenCalledWith({
        productId: 'p1',
        mode: 'SET',
        quantity: 10,
        reason: '其他',
        note: '盘点校正',
      }),
    );
  });
});
