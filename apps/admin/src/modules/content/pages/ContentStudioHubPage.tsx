import { BgColorsOutlined, BulbOutlined, EditOutlined, PictureOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { ContentTaskListPage } from './ContentTaskListPage';
import { ContentAssetListPage } from './ContentAssetListPage';
import { StyleTemplateListPage } from './StyleTemplateListPage';
import { MomentDraftListPage } from '../../moment';

/**
 * AI 内容工坊聚合页（/content-tasks，模块开关 contentStudio 控制侧栏可见）：
 * 聚合内容任务 / 朋友圈草稿 / 素材库 / 风格模板 4 个 Tab。
 */
export function ContentStudioHubPage() {
  return (
    <StandardTabbedPage
      title="AI 内容工坊"
      subtitle="管理 AI 内容生成与派发任务、企微朋友圈草稿、品牌素材库与写作风格模板"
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
