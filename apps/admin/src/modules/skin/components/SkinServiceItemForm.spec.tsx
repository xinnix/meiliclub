import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import type { FormInstance } from 'antd/es/form/Form';
import { renderWithAntd } from '../../../test/render';
import {
  buildServiceItemFields,
  fenToYuanInput,
  yuanToFen,
} from '../components/skinServiceItemFields';
import { serviceCategoryColumns } from '../pages/serviceCategoryColumns';

describe('SkinServiceItemForm 字段构建', () => {
  it('含一级/二级分类、原价、多图、适用门店字段', () => {
    const form = {
      setFieldValue: vi.fn(),
      getFieldValue: vi.fn(),
    } as unknown as FormInstance;
    const fields = buildServiceItemFields({
      form,
      parentId: 'p_face',
      parents: [{ id: 'p_face', name: '面部护理', parentId: null }],
      children: [
        { id: 'c_hydrate', name: '补水保湿', parentId: 'p_face' },
        { id: 'c_other', name: '身体护理', parentId: 'p_body' },
      ],
      stores: [{ id: 's1', name: '滨江店', city: '杭州' }],
    });
    const keys = fields.map((f) => f.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        '_parentCategoryId',
        'categoryId',
        'originalPriceFen',
        'images',
        'storeIds',
      ]),
    );
    expect(fields.find((f) => f.key === 'images')).toMatchObject({
      type: 'uploadMultiple',
      maxCount: 9,
    });
  });

  it('元/分转换：原价可清空为 null', () => {
    expect(fenToYuanInput(39800)).toBe(398);
    expect(fenToYuanInput(null)).toBeUndefined();
    expect(yuanToFen(398.5)).toBe(39850);
    expect(yuanToFen(null)).toBeNull();
    expect(yuanToFen('')).toBeNull();
  });
});

describe('ServiceCategoryListPage 列渲染', () => {
  const renderCell = (node: ReactNode) => renderWithAntd(<>{node}</>);

  it('一级/二级层级标签', async () => {
    const level = serviceCategoryColumns.find((c) => c.key === 'level')!;
    renderCell(
      level.render?.(
        '',
        { id: 'p1', name: '面部护理', parentId: null, sort: 0, status: 'ACTIVE' },
        0,
      ) as ReactNode,
    );
    expect(await screen.findByText('一级分类')).toBeInTheDocument();
    renderCell(
      level.render?.(
        '',
        {
          id: 'c1',
          name: '补水保湿',
          parentId: 'p1',
          parent: { id: 'p1', name: '面部护理' },
          sort: 0,
          status: 'ACTIVE',
        },
        0,
      ) as ReactNode,
    );
    expect(await screen.findByText('二级 · 面部护理')).toBeInTheDocument();
  });

  it('服务数列读取 _count.serviceItems', () => {
    const count = serviceCategoryColumns.find((c) => c.key === 'serviceItems')!;
    expect(
      count.render?.(
        undefined,
        { id: 'c1', name: '补水保湿', sort: 0, status: 'ACTIVE', _count: { serviceItems: 3 } },
        0,
      ),
    ).toBe(3);
    expect(
      count.render?.(undefined, { id: 'c2', name: '空分类', sort: 0, status: 'ACTIVE' }, 0),
    ).toBe(0);
  });
});
