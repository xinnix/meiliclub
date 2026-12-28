import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { DataResetResult, DataResetStatusResult } from '@meiliclub/shared';
import { renderWithProviders } from '../../../test/render';
import { DataResetPage } from './DataResetPage';

const authState = vi.hoisted(() => ({
  user: {
    roles: [{ slug: 'super_admin' }],
    permissions: [] as string[],
  } as { roles: Array<{ slug: string }>; permissions: string[] },
}));

const api = vi.hoisted(() => ({
  list: vi.fn(),
  reset: vi.fn(),
}));

vi.mock('../../../shared/auth', () => ({ useAuth: () => authState }));
vi.mock('../../../shared/trpc/trpcClient', () => ({
  getTrpcClient: () => ({
    dataReset: {
      list: { query: api.list },
      reset: { mutate: api.reset },
    },
  }),
}));

const statusData: DataResetStatusResult = {
  enabled: true,
  confirmText: '重置',
  presetTestTables: ['orders', 'order_items'],
  groups: [
    {
      key: 'test',
      name: '测试业务数据',
      desc: '测试数据描述',
      tables: [
        { name: 'orders', comment: '订单', rows: 2 },
        { name: 'order_items', comment: '订单商品明细', rows: 3 },
      ],
    },
    {
      key: 'basic',
      name: '基础 / 参考数据',
      desc: '基础数据描述',
      tables: [{ name: 'products', comment: '商城商品', rows: 5 }],
    },
  ],
};

const okResult: DataResetResult = {
  ok: true,
  rolledBack: false,
  tables: [
    { name: 'orders', comment: '订单', rows: 2, status: 'cleared' },
    { name: 'order_items', comment: '订单商品明细', rows: 3, status: 'cleared' },
  ],
};

describe('DataResetPage', () => {
  beforeEach(() => {
    authState.user = { roles: [{ slug: 'super_admin' }], permissions: [] };
    api.list.mockReset().mockResolvedValue(statusData);
    api.reset.mockReset().mockResolvedValue(okResult);
  });

  it('非超管展示 403 提示且不查询表清单', async () => {
    authState.user = { roles: [{ slug: 'admin' }], permissions: ['system:reset'] };
    renderWithProviders(<DataResetPage />);
    expect(screen.getByText('仅超级管理员可使用数据重置')).toBeInTheDocument();
    expect(api.list).not.toHaveBeenCalled();
  });

  it('开关未开启时展示提示而不是可操作清单', async () => {
    api.list.mockResolvedValue({
      enabled: false,
      groups: [],
      presetTestTables: [],
      confirmText: '重置',
    } satisfies DataResetStatusResult);
    renderWithProviders(<DataResetPage />);
    expect(await screen.findByText('数据重置功能未开启')).toBeInTheDocument();
    expect(screen.getByText(/DATA_RESET_ENABLED=true/)).toBeInTheDocument();
    expect(screen.queryByTestId('open-confirm')).not.toBeInTheDocument();
    expect(screen.queryByText('orders')).not.toBeInTheDocument();
  });

  it('加载分组表清单并默认勾选测试业务数据预设', async () => {
    renderWithProviders(<DataResetPage />);
    expect(await screen.findByText('测试业务数据')).toBeInTheDocument();
    expect(screen.getByText('基础 / 参考数据')).toBeInTheDocument();
    expect(screen.getByText('已选 2 张表，共约 5 条数据')).toBeInTheDocument();
    expect(screen.getByLabelText('勾选 orders')).toBeChecked();
    expect(screen.getByLabelText('勾选 order_items')).toBeChecked();
    expect(screen.getByLabelText('勾选 products')).not.toBeChecked();
  });

  it('支持预设按钮、全选 / 全不选与逐表 / 整组勾选微调', async () => {
    renderWithProviders(<DataResetPage />);
    await screen.findByText('测试业务数据');

    fireEvent.click(screen.getByTestId('select-none'));
    expect(screen.getByText('已选 0 张表，共约 0 条数据')).toBeInTheDocument();
    expect(screen.getByTestId('open-confirm')).toBeDisabled();

    fireEvent.click(screen.getByTestId('preset-test'));
    expect(screen.getByText('已选 2 张表，共约 5 条数据')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('select-all'));
    expect(screen.getByText('已选 3 张表，共约 10 条数据')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('preset-all'));
    expect(screen.getByText('已选 3 张表，共约 10 条数据')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('select-none'));
    fireEvent.click(screen.getByLabelText('整组勾选 基础 / 参考数据'));
    expect(screen.getByText('已选 1 张表，共约 5 条数据')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('勾选 products'));
    expect(screen.getByText('已选 0 张表，共约 0 条数据')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('勾选 orders'));
    expect(screen.getByText('已选 1 张表，共约 2 条数据')).toBeInTheDocument();
  });

  it('二次确认弹窗必须输入确认词「重置」，执行后回显每表行数并刷新行数', async () => {
    renderWithProviders(<DataResetPage />);
    await screen.findByText('测试业务数据');

    fireEvent.click(screen.getByTestId('open-confirm'));
    expect(await screen.findByText('确认执行数据重置')).toBeInTheDocument();
    expect(screen.getByTestId('confirm-table-list')).toHaveTextContent('orders');
    expect(screen.getByTestId('confirm-table-list')).toHaveTextContent('order_items');
    expect(screen.getByTestId('confirm-table-list')).toHaveTextContent('3 行');

    const okButton = screen.getByRole('button', { name: /确认重置/ });
    expect(okButton).toBeDisabled();

    const input = screen.getByLabelText('确认词');
    fireEvent.change(input, { target: { value: '确认重置' } });
    expect(okButton).toBeDisabled();

    fireEvent.change(input, { target: { value: '重置' } });
    expect(okButton).not.toBeDisabled();

    fireEvent.click(okButton);
    await waitFor(() =>
      expect(api.reset).toHaveBeenCalledWith({
        tables: ['orders', 'order_items'],
        confirmText: '重置',
      }),
    );
    // 回显每张表的清空行数
    expect(await screen.findByText(/上次重置成功：已清空 2 张表/)).toBeInTheDocument();
    expect(screen.getByText(/已清空 2 行/)).toBeInTheDocument();
    expect(screen.getByText(/已清空 3 行/)).toBeInTheDocument();
    // 成功后刷新行数
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  });

  it('执行失败（整批回滚）时在弹窗内展示失败原因，不刷新行数', async () => {
    api.reset.mockResolvedValue({
      ok: false,
      rolledBack: true,
      tables: [
        {
          name: 'orders',
          comment: '订单',
          rows: 0,
          status: 'failed',
          message: '重置执行失败，整批事务已回滚、未清空任何数据：lock timeout',
        },
        {
          name: 'order_items',
          comment: '订单商品明细',
          rows: 0,
          status: 'failed',
          message: '重置执行失败，整批事务已回滚、未清空任何数据：lock timeout',
        },
      ],
    } satisfies DataResetResult);

    renderWithProviders(<DataResetPage />);
    await screen.findByText('测试业务数据');
    fireEvent.click(screen.getByTestId('open-confirm'));
    fireEvent.change(await screen.findByLabelText('确认词'), { target: { value: '重置' } });
    fireEvent.click(screen.getByRole('button', { name: /确认重置/ }));

    expect(await screen.findByTestId('modal-error')).toHaveTextContent('整批事务已回滚');
    expect(screen.getByTestId('modal-error')).toHaveTextContent('lock timeout');
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('后端拒绝（闭包缺表 / 确认词 / 开关）时在弹窗内展示错误信息', async () => {
    api.reset.mockRejectedValue(
      new Error('以下表通过外键引用了已选表，必须一并勾选后才能清空：order_items（订单商品明细）'),
    );
    renderWithProviders(<DataResetPage />);
    await screen.findByText('测试业务数据');
    fireEvent.click(screen.getByTestId('open-confirm'));
    fireEvent.change(await screen.findByLabelText('确认词'), { target: { value: '重置' } });
    fireEvent.click(screen.getByRole('button', { name: /确认重置/ }));

    expect(await screen.findByTestId('modal-error')).toHaveTextContent(
      'order_items（订单商品明细）',
    );
  });
});
