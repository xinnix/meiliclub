import { BgColorsOutlined, BulbOutlined, EditOutlined, PictureOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { ContentTaskListPage } from './ContentTaskListPage';
import { ContentAssetListPage } from './ContentAssetListPage';
import { StyleTemplateListPage } from './StyleTemplateListPage';
import { MomentDraftListPage } from '../../moment';

/**
 * AI 内容工坊聚合页（/content-tasks，contentStudio 默认启用）：
 * 聚合内容任务 / 朋友圈草稿 / 素材库 / 风格模板 4 个 Tab。
 * 主流程：内容任务页「AI 选题」→ 从选题创建草稿 → 生成内容 → 产物转朋友圈草稿 → 朋友圈草稿 Tab 下发。
 */
export function ContentStudioHubPage() {
  return (
    <StandardTabbedPage
      title="AI 内容工坊"
      subtitle="流程：AI 选题 → 生成内容 → 转朋友圈草稿并下发成员｜同时管理品牌素材库与写作风格模板"
      tabs={[
        {
          key: 'tasks',
          label: '内容任务',
          icon: <BulbOutlined />,
          permission: 'content:read',
          children: <ContentTaskListPage />,
        },
        {
          key: 'moments',
          label: '朋友圈草稿',
          icon: <EditOutlined />,
          permission: 'moment:read',
          children: <MomentDraftListPage />,
        },
        {
          key: 'assets',
          label: '素材库',
          icon: <PictureOutlined />,
          permission: 'content:read',
          children: <ContentAssetListPage />,
        },
        {
          key: 'templates',
          label: '风格模板',
          icon: <BgColorsOutlined />,
          permission: 'content:read',
          children: <StyleTemplateListPage />,
        },
      ]}
    />
  );
}
