import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { ItemcodeCategoryForm } from '../components/ItemcodeCategoryForm';

interface CategoryRecord {
  id: string;
  name: string;
  buyMultiplier: number | string;
  saleMultiplier: number | string;
  isActive: boolean;
  remark: string | null;
  updatedAt: string;
  [key: string]: unknown;
}

/** 产品类别（商城自建）：配积分倍率，同步产品归类后按 售价 × 倍率 算扫码积分 */
export function ItemcodeCategoryListPage() {
  const columns: ColumnType<CategoryRecord>[] = [
    { title: '类别名称', dataIndex: 'name', key: 'name', width: 180 },
    {
      title: '购买积分倍率',
      dataIndex: 'buyMultiplier',
      key: 'buyMultiplier',
      width: 120,
      render: (v) => Number(v),
    },
    {
      title: '销售积分倍率',
      dataIndex: 'saleMultiplier',
      key: 'saleMultiplier',
      width: 120,
      render: (v) => Number(v),
    },
    {
      title: '状态',
      dataIndex: 'isActive',
      key: 'isActive',
      width: 80,
      render: (v: boolean) =>
        v ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
    },
    {
      title: '备注',
      dataIndex: 'remark',
      key: 'remark',
      ellipsis: true,
      render: (v: string | null) => v || '-',
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      key: 'updatedAt',
      width: 150,
      render: (v: string) => new Date(v).toLocaleString('zh-CN'),
    },
  ];

  return (
    <StandardListPage<CategoryRecord>
      resource="itemcodeCategory"
      title="产品类别"
      columns={columns}
      formComponent={ItemcodeCategoryForm}
      formWidth={520}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索类别名称' }]}
      permissions={{
        create: 'itemcode:update',
        update: 'itemcode:update',
        delete: 'itemcode:update',
      }}
    />
  );
}
