import { Button, Tag, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { ColumnType } from 'antd/es/table';
import { useNavigate } from 'react-router-dom';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import {
  STYLE_BATCH_STATUS_META,
  STYLE_SOURCE_TYPE_LABEL,
  type StyleBatchRecord,
} from '../constants';

const columns: ColumnType<StyleBatchRecord>[] = [
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (val: string) => {
      const meta = STYLE_BATCH_STATUS_META[val];
      return <Tag color={meta?.color}>{meta?.label ?? val}</Tag>;
    },
  },
  {
    title: '来源',
    dataIndex: 'sourceType',
    key: 'sourceType',
    width: 120,
    render: (val: string, record) =>
      `${STYLE_SOURCE_TYPE_LABEL[val] ?? val}${record.fileName ? ` · ${record.fileName}` : ''}`,
  },
  {
    title: '对话对数',
    key: 'pairCount',
    width: 100,
    render: (_: unknown, record) => record.stats?.pairCount ?? '—',
  },
  {
    title: '生效时间',
    dataIndex: 'appliedAt',
    key: 'appliedAt',
    width: 170,
    render: (val?: string | null) => (val ? new Date(val).toLocaleString() : '—'),
  },
  {
    title: '备注',
    dataIndex: 'analysisError',
    key: 'analysisError',
    ellipsis: true,
    render: (val?: string | null) =>
      val ? <Typography.Text type="danger">{val}</Typography.Text> : '—',
  },
  {
    title: '创建时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 170,
    render: (val: string) => new Date(val).toLocaleString(),
  },
];

export function StyleBatchListPage() {
  const navigate = useNavigate();

  return (
    <StandardListPage<StyleBatchRecord>
      resource="styleTraining"
      title="语气风格"
      columns={columns}
      meta={{ method: 'getMany' }}
      // 工具型模块：不用默认弹窗表单，创建走导入向导、编辑走详情页
      hideCreateButton
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: Object.entries(STYLE_BATCH_STATUS_META).map(([value, m]) => ({
            value,
            label: m.label,
          })),
        },
      ]}
      renderRowActions={(record) => (
        <Button size="small" type="link" onClick={() => navigate(`/kf/style/${record.id}`)}>
          详情
        </Button>
      )}
      permissions={{
        create: 'styleTraining:create',
        update: 'styleTraining:update',
        delete: 'styleTraining:delete',
      }}
      specialActions={
        <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/kf/style/new')}>
          导入聊天记录
        </Button>
      }
    />
  );
}
