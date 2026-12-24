import { useEffect, useMemo } from 'react';
import { Form } from 'antd';
import { useList } from '@refinedev/core';
import { StandardForm } from '../../../shared/components/StandardForm';
import type { FormProps } from '../../../shared/components/StandardListPage/types';
import {
  buildServiceItemFields,
  type CategoryOption,
  type StoreOption,
} from './skinServiceItemFields';

export function SkinServiceItemForm({ form, isEdit }: FormProps) {
  const { result: categoryResult } = useList({
    resource: 'serviceCategory',
    pagination: { pageSize: 200 },
  });
  const { result: storeResult } = useList({
    resource: 'store',
    pagination: { pageSize: 500 },
  });

  const categories = useMemo(
    () => (categoryResult?.data ?? []) as unknown as CategoryOption[],
    [categoryResult?.data],
  );
  const parents = categories.filter((c) => !c.parentId);
  const children = categories.filter((c) => c.parentId);
  const stores = (storeResult?.data ?? []) as unknown as StoreOption[];

  const parentId = Form.useWatch('_parentCategoryId', form);

  // 编辑回填：已选二级分类但一级分类筛选为空时，按二级分类反推一级分类
  useEffect(() => {
    if (parentId) return;
    const categoryId = form.getFieldValue('categoryId');
    if (!categoryId || categories.length === 0) return;
    const current = categories.find((c) => c.id === categoryId);
    if (current?.parentId) {
      form.setFieldValue('_parentCategoryId', current.parentId);
    }
  }, [categories, parentId, form]);

  const fields = buildServiceItemFields({ form, parentId, parents, children, stores });

  return <StandardForm form={form} isEdit={isEdit} fields={fields} />;
}
