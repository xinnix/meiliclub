import { FileTextOutlined, MessageOutlined, ReadOutlined, StarOutlined } from '@ant-design/icons';
import { StandardTabbedPage } from '../../../shared/components';
import { ArticleListPage } from './ArticleListPage';
import { ArticleCommentListPage } from './ArticleCommentListPage';
import { StaffArticleReceiptsPage } from './StaffArticleReceiptsPage';
import { SkinTipListPage } from '../../skin';

/**
 * 资讯与护肤内容聚合页（/articles）：
 * 聚合资讯文章 / 评论审核 / 护肤 Tips / 员工阅读与回执 4 个 Tab。
 */
export function ArticlesHubPage() {
  return (
    <StandardTabbedPage
      title="资讯与护肤内容"
      subtitle="发布面向顾客与员工的品牌资讯文章、审核互动评论、维护护肤 Tips 内容库并追踪员工阅读与转发回执"
      tabs={[
        {
          key: 'articles',
          label: '资讯文章',
          icon: <FileTextOutlined />,
          permission: 'article:read',
          children: <ArticleListPage />,
        },
        {
          key: 'comments',
          label: '评论审核',
          icon: <MessageOutlined />,
          permission: 'article:read',
          children: <ArticleCommentListPage />,
        },
        {
          key: 'skin-tips',
          label: '护肤 Tips',
          icon: <StarOutlined />,
          permission: 'skinTip:read',
          children: <SkinTipListPage />,
        },
        {
          key: 'staff-receipts',
          label: '员工阅读与回执',
          icon: <ReadOutlined />,
          permission: 'article:read',
          children: <StaffArticleReceiptsPage />,
        },
      ]}
    />
  );
}
