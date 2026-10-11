import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * 文章正文渲染：react-markdown + remark-gfm，纯服务端组件。
 * 样式由 globals.css 的 .article-body 提供（不引入 @tailwindcss/typography）。
 */
export default function ArticleBody({ source }: { source: string }) {
  return (
    <div className="article-body">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{source}</ReactMarkdown>
    </div>
  );
}
