import { useEffect } from 'react';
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

function Harness({ initialValues }: { initialValues?: Record<string, unknown> }) {
  const [form] = Form.useForm();
  useEffect(() => {
    if (initialValues) form.setFieldsValue(initialValues);
  }, [form, initialValues]);
  return <ProductForm form={form} isEdit />;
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
});
