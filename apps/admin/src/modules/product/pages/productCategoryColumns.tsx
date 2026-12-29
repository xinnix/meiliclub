import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';

export interface ProductCategoryRecord {
  id: string;
  name: string;
  sort: number;
  status: string;
  displayOnly?: boolean;
  productCount?: number;
  _count?: { products?: number };
  [key: string]: unknown;
}

export const productCategoryColumns: ColumnType<ProductCategoryRecord>[] = [
  { title: '分类名称', dataIndex: 'name', key: 'name', width: 220 },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 90 },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 100,
    render: (val: string) => (val === 'ACTIVE' ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
  },
  {
    title: '仅展示',
    dataIndex: 'displayOnly',
    key: 'displayOnly',
    width: 100,
    render: (val: boolean | undefined) =>
      val ? <Tag color="orange">仅展示不售卖</Tag> : <span style={{ color: '#999' }}>-</span>,
  },
  {
    title: '关联商品数',
    key: 'productCount',
    width: 120,
    render: (_, record) => record.productCount ?? record._count?.products ?? 0,
  },
];
