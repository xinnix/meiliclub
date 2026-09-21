import { Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { LevelForm } from '../components/LevelForm';

interface LevelRecord {
  id: string;
  name: string;
  minPaidAmountFen: number;
  icon?: string;
  benefits: string[];
  sort: number;
  isActive: boolean;
  [key: string]: unknown;
}

const columns: ColumnType<LevelRecord>[] = [
  { title: '等级名称', dataIndex: 'name', key: 'name', width: 140 },
  {
    title: '消费门槛',
    dataIndex: 'minPaidAmountFen',
    key: 'minPaidAmountFen',
    width: 120,
    render: (val: number) => `¥${(val / 100).toFixed(2)}`,
  },
  {
    title: '权益',
    dataIndex: 'benefits',
    key: 'benefits',
    width: 300,
    render: (val: string[]) =>
      Array.isArray(val) && val.length ? (
        <span>
          {val.slice(0, 3).map((b) => (
            <Tag key={b}>{b}</Tag>
          ))}
          {val.length > 3 ? <span>+{val.length - 3}</span> : null}
        </span>
      ) : (
        '-'
      ),
  },
  {
    title: '启用',
    dataIndex: 'isActive',
    key: 'isActive',
    width: 80,
    render: (val: boolean) =>
      val ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 60 },
];

export function MembershipLevelListPage() {
  return (
    <StandardListPage<LevelRecord>
      resource="points.level"
      title="会员等级"
      columns={columns}
      formComponent={LevelForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索等级名称' }]}
      permissions={{
        create: 'level:create',
        update: 'level:update',
        delete: 'level:delete',
      }}
    />
  );
}
