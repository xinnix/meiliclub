import { getAllArticles, getArticle, toMarkdown } from '@/lib/articles';

export const dynamic = 'force-static';

export function generateStaticParams() {
  return getAllArticles().map((a) => ({ slug: a.slug }));
}

/**
 * /articles/:slug/raw — 干净的机读 Markdown（H1 + 摘要 + 正文，无 frontmatter）。
 * 给 AI 检索层与人工投喂用：内容自包含、低 token 噪音。
 */
export function GET(_: Request, { params }: { params: { slug: string } }) {
  const article = getArticle(params.slug);
  if (!article) {
    return new Response('Not Found', { status: 404 });
  }
  return new Response(toMarkdown(article), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
