import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import ArticleBody from '@/components/ArticleBody';
import ArticleCta from '@/components/ArticleCta';
import { getAllArticles, getArticle, SITE_URL, formatDate } from '@/lib/articles';

export const dynamic = 'force-static';

export function generateStaticParams() {
  return getAllArticles().map((a) => ({ slug: a.slug }));
}

interface Props {
  params: { slug: string };
}

export function generateMetadata({ params }: Props): Metadata {
  const article = getArticle(params.slug);
  if (!article) return {};
  const url = `${SITE_URL}/articles/${article.slug}`;
  return {
    title: `${article.title} — 如故 Remo`,
    description: article.description || article.tldr,
    keywords: article.keywords,
    alternates: { canonical: url },
    openGraph: {
      type: 'article',
      locale: 'zh_CN',
      siteName: '如故 Remo',
      title: article.title,
      description: article.description || article.tldr,
      url,
      publishedTime: article.date,
    },
    twitter: {
      card: 'summary_large_image',
      title: article.title,
      description: article.description || article.tldr,
    },
  };
}

export default function ArticleDetailPage({ params }: Props) {
  const article = getArticle(params.slug);
  if (!article) notFound();

  const url = `${SITE_URL}/articles/${article.slug}`;
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.description || article.tldr,
    datePublished: article.date,
    inLanguage: 'zh-CN',
    isPartOf: {
      '@type': 'WebSite',
      name: '如故 Remo',
      url: SITE_URL,
    },
    ...(article.faq.length
      ? {
          mainEntity: {
            '@type': 'FAQPage',
            mainEntity: article.faq.map((f) => ({
              '@type': 'Question',
              name: f.q,
              acceptedAnswer: { '@type': 'Answer', text: f.a },
            })),
          },
        }
      : {}),
  };

  return (
    <>
      <Header />
      <main className="w-full flex-1">
        {/* 文章头 */}
        <article className="mx-auto max-w-3xl px-6 pb-24 lg:px-12">
          <div className="pt-14 lg:pt-16">
            <a
              href="/articles"
              className="inline-flex items-center gap-1.5 font-mono text-xs tracking-widest text-ink-muted transition-colors hover:text-accent"
            >
              ← 全部思考
            </a>
            <p className="mt-8 font-mono text-xs font-medium uppercase tracking-widest text-accent">
              {article.series}
            </p>
            <h1 className="mt-3 text-3xl font-semibold leading-[1.3] text-ink sm:text-4xl">
              {article.title}
            </h1>
            <p className="mt-4 font-mono text-xs text-ink-muted">{formatDate(article.date)}</p>
            <blockquote className="mt-8 rounded-r-xl border-l-2 border-accent bg-canvas-tint py-4 pl-5 pr-4 text-sm leading-relaxed text-ink-soft">
              {article.tldr}
            </blockquote>
          </div>

          <div className="mt-10">
            <ArticleBody source={article.body} />
          </div>

          {/* 延伸阅读：frontmatter links 注入，公众号版天然无外链 */}
          {article.links.length > 0 && (
            <nav className="mt-14 rounded-2xl border border-canvas-border bg-canvas-deep p-6 sm:p-8">
              <h2 className="font-mono text-xs font-medium uppercase tracking-widest text-ink-muted">
                延伸阅读
              </h2>
              <ul className="mt-4 space-y-3">
                {article.links.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      className="group flex items-center justify-between gap-4 text-sm text-ink transition-colors hover:text-accent"
                    >
                      <span>{link.label}</span>
                      <span
                        aria-hidden
                        className="font-mono text-ink-muted group-hover:text-accent"
                      >
                        →
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <ArticleCta />
        </article>
      </main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />
      <Footer />
    </>
  );
}
