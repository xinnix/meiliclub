import { PartitionOutlined, TagsOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { CustomerTagsPage } from '../tags';
import { SegmentListPage } from '../../segment';

/**
 * 标签与分群聚合页（/customer-tags）：
 * 标签词表是动态分群的条件输入，同屏收纳便于运营配置闭环。
 */
export function CustomerTagsHubPage() {
  return (
    <StandardTabbedPage
      title="标签与分群"
      subtitle="管理受控客户标签词表、审批 AI 建议标签，并基于标签与行为条件构建动态分群"
      tabs={[
        {
          key: 'tags',
          label: '客户标签',
          icon: <TagsOutlined />,
          permission: 'contacttag:read',
          children: <CustomerTagsPage />,
        },
        {
          key: 'segments',
          label: '动态分群',
          icon: <PartitionOutlined />,
          permission: 'segment:read',
          children: <SegmentListPage />,
        },
      ]}
    />
  );
}
