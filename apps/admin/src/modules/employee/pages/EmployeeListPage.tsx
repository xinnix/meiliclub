import { Avatar, Image, Tag } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { EmployeeForm } from '../components/EmployeeForm';

interface EmployeeRecord {
  id: string;
  name: string;
  title?: string;
  bio?: string;
  avatar?: string;
  wecomUserid: string;
  qrUrl?: string;
  sort: number;
  isActive: boolean;
  [key: string]: unknown;
}

const columns: ColumnType<EmployeeRecord>[] = [
  {
    title: '头像',
    dataIndex: 'avatar',
    key: 'avatar',
    width: 70,
    render: (val: string, record) => (
      <Avatar src={val} size={40}>
        {record.name?.charAt(0)}
      </Avatar>
    ),
  },
  {
    title: '姓名',
    dataIndex: 'name',
    key: 'name',
    width: 100,
  },
  {
    title: '职务',
    dataIndex: 'title',
    key: 'title',
    width: 130,
    render: (val: string) => val || '-',
  },
  {
    title: '企微 userid',
    dataIndex: 'wecomUserid',
    key: 'wecomUserid',
    width: 140,
    render: (val: string) => <code>{val}</code>,
  },
  {
    title: '活码二维码',
    dataIndex: 'qrUrl',
    key: 'qrUrl',
    width: 110,
    render: (val: string) =>
      val ? <Image width={40} src={val} alt="企微二维码" /> : <Tag>未生成</Tag>,
  },
  { title: '排序', dataIndex: 'sort', key: 'sort', width: 70 },
  {
    title: '状态',
    dataIndex: 'isActive',
    key: 'isActive',
    width: 80,
    render: (val: boolean) =>
      val ? <Tag color="success">启用</Tag> : <Tag color="default">停用</Tag>,
  },
];

export function EmployeeListPage() {
  return (
    <StandardListPage<EmployeeRecord>
      resource="employee"
      title="员工管理"
      columns={columns}
      formComponent={EmployeeForm}
      formWidth={640}
      showDefaultRowActions
      searchFields={[{ field: 'search', placeholder: '搜索姓名/职务' }]}
      permissions={{
        create: 'employee:create',
        update: 'employee:update',
        delete: 'employee:delete',
      }}
    />
  );
}
