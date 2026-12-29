import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Form } from 'antd';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithAntd } from '../../../test/render';

const mocks = vi.hoisted(() => ({
  productCategory: {
    list: { query: vi.fn() },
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

import { ProductForm } from './ProductForm';
import { stripProductSubmitValues } from './productSubmit';

function Harness({
  initialValues,
  isEdit = true,
  onForm,
}: {
  initialValues?: Record<string, unknown>;
  isEdit?: boolean;
  onForm?: (form: ReturnType<typeof Form.useForm>[0]) => void;
}) {
  const [form] = Form.useForm();
  // 模拟 StandardListPage：先 setFieldsValue 回填，再挂载表单（抽屉 destroyOnClose）
  useState(() => {
    if (initialValues) form.setFieldsValue(initialValues);
    onForm?.(form);
    return true;
  });
  return <ProductForm form={form} isEdit={isEdit} />;
}

describe('ProductForm 分类 Select', () => {
  it('加载分类选项：停用分类标注已停用且不可选；旧文本无对应行时展示历史文本兜底', async () => {
    mocks.productCategory.list.query.mockResolvedValue([
      { id: 'pc_1', name: '精华', status: 'ACTIVE' },
      { id: 'pc_2', name: '停用类目', status: 'ARCHIVED' },
    ]);
    renderWithAntd(<Harness initialValues={{ name: '旧商品', category: '历史类目' }} />);
    await waitFor(() =>
      expect(mocks.productCategory.list.query).toHaveBeenCalledWith({ includeArchived: true }),
    );
    // 历史文本兜底作为当前选中值展示
    expect(await screen.findByText('历史类目（历史文本分类）')).toBeInTheDocument();

    const select = document.querySelector('.ant-select-selector')!;
    fireEvent.mouseDown(select);
    expect(await screen.findByTitle('精华')).toBeInTheDocument();
    const archived = await screen.findByTitle('停用类目（已停用）');
    expect(archived.closest('.ant-select-item')).toHaveClass('ant-select-item-option-disabled');
  });

  it('接口异常时分类下拉不阻塞表单渲染', async () => {
    mocks.productCategory.list.query.mockRejectedValue(new Error('forbidden'));
    renderWithAntd(<Harness initialValues={{ name: '旧商品' }} />);
    expect(screen.getByDisplayValue('旧商品')).toBeInTheDocument();
    expect(await screen.findByText('未分类（可清空）')).toBeInTheDocument();
  });

  it('选择仅展示不售卖分类时展示提示（不可加购/下单）', async () => {
    mocks.productCategory.list.query.mockResolvedValue([
      { id: 'pc_store', name: '门店产品', status: 'ACTIVE', displayOnly: true },
      { id: 'pc_1', name: '精华', status: 'ACTIVE', displayOnly: false },
    ]);
    renderWithAntd(<Harness initialValues={{ name: '门店面霜', categoryId: 'pc_store' }} />);
    expect(
      await screen.findByText('该分类商品仅展示不售卖，用户端不可加购/下单'),
    ).toBeInTheDocument();
  });

  it('普通分类不展示仅展示提示', async () => {
    mocks.productCategory.list.query.mockResolvedValue([
      { id: 'pc_store', name: '门店产品', status: 'ACTIVE', displayOnly: true },
      { id: 'pc_1', name: '精华', status: 'ACTIVE', displayOnly: false },
    ]);
    renderWithAntd(<Harness initialValues={{ name: '精华液', categoryId: 'pc_1' }} />);
    await waitFor(() =>
      expect(mocks.productCategory.list.query).toHaveBeenCalledWith({ includeArchived: true }),
    );
    expect(
      screen.queryByText('该分类商品仅展示不售卖，用户端不可加购/下单'),
    ).not.toBeInTheDocument();
  });
});

describe('ProductForm 库存字段', () => {
  it('编辑态：只读展示当前库存并提示到库存管理调整，提交 payload 不含 stock（阈值仍可改）', async () => {
    mocks.productCategory.list.query.mockResolvedValue([]);
    let formInstance: ReturnType<typeof Form.useForm>[0] | undefined;
    renderWithAntd(
      <Harness
        isEdit
        initialValues={{
          name: '旧商品',
          slug: 'old-product',
          priceFen: 1000,
          stock: 8,
          lowStockThreshold: 3,
        }}
        onForm={(f) => {
          formInstance = f;
        }}
      />,
    );

    expect(await screen.findByText('当前库存')).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();
    expect(screen.getByText('库存请到 库存管理 中调整')).toBeInTheDocument();
    expect(screen.queryByText('初始库存')).not.toBeInTheDocument();

    const values = (await formInstance!.validateFields()) as Record<string, unknown>;
    const payload = stripProductSubmitValues(values, true);
    expect(payload).not.toHaveProperty('stock');
    expect(payload).toHaveProperty('lowStockThreshold', 3);
    expect(payload).toHaveProperty('name', '旧商品');
  });

  it('新建态：提供初始库存与低库存预警阈值输入，提交值原样保留 stock', async () => {
    mocks.productCategory.list.query.mockResolvedValue([]);
    let formInstance: ReturnType<typeof Form.useForm>[0] | undefined;
    renderWithAntd(
      <Harness
        isEdit={false}
        onForm={(f) => {
          formInstance = f;
        }}
      />,
    );

    expect(screen.getByText('初始库存')).toBeInTheDocument();
    expect(screen.getByText('低库存预警阈值')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('留空 = 不限库存')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('留空 = 使用全局默认阈值')).toBeInTheDocument();

    formInstance!.setFieldsValue({
      name: '新品',
      slug: 'new-product',
      priceFen: 1000,
      stock: 20,
      lowStockThreshold: 3,
    });
    const values = (await formInstance!.validateFields()) as Record<string, unknown>;
    expect(values).toMatchObject({ name: '新品', stock: 20, lowStockThreshold: 3 });
    const payload = stripProductSubmitValues(values, false);
    expect(payload).toHaveProperty('stock', 20);
  });

  it('stripProductSubmitValues 编辑态剔除 stock，新建态保留', () => {
    expect(stripProductSubmitValues({ name: 'a', stock: 5 }, true)).toEqual({ name: 'a' });
    expect(stripProductSubmitValues({ name: 'a', stock: 5 }, false)).toEqual({
      name: 'a',
      stock: 5,
    });
  });
});
