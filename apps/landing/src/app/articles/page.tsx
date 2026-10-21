import type { Metadata } from 'next';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Reveal from '@/components/Reveal';
import { getArticleSeries, getArticleSeriesStats, formatDateShort } from '@/lib/articles';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'AI 原生私域 · 思考 — 如故 Remo',
  description:
    '把私域怎么做想清楚的系列短文：旧私域公式为什么失效、AI 原生私域是什么、产品逻辑为什么这么设计。一篇一个概念，讲给商家老板听。',
};

export default function ArticlesIndexPage() {
  const series = getArticleSeries();
  const { count, seriesCount } = getArticleSeriesStats();
  // 置顶一篇「最近更新」：按发布日期（同日按 order）取最新，其余文章按系列收进列表
  const featured = series
    .flatMap((s) => s.articles)
    .sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order)[0];

  return (
    <>
      <Header />
      <main className="w-full flex-1">
        {/* 页头 */}
        <section className="bg-grain relative overflow-hidden border-b border-canvas-border pb-14 pt-16 lg:pb-20 lg:pt-24">
          <div className="relative z-10 mx-auto max-w-4xl px-6 lg:px-12">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 font-mono text-xs tracking-widest text-ink-muted transition-colors hover:text-accent"
            >
              ← 返回首页
            </a>
            <p className="mt-6 font-mono text-xs font-medium uppercase tracking-widest text-accent">
              如故 Remo · 思考
            </p>
            <h1 className="mt-3 text-4xl font-semibold leading-[1.25] text-ink sm:text-5xl">
              私域怎么做，
              <br />
              <span className="text-accent">一篇想清楚一个。</span>
            </h1>
            <p className="mt-6 max-w-2xl text-base leading-relaxed text-ink-soft sm:text-lg">
              不讲功能清单，不堆名词。每一篇只回答商家老板的一个问题：从旧私域为什么失灵，到 AI
              原生私域是什么，再到产品为什么这么设计。
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 font-mono text-xs text-ink-muted">
              <span>{count} 篇短文</span>
              <span aria-hidden className="h-3 w-px bg-canvas-border" />
              <span>{seriesCount} 个系列</span>
              <span aria-hidden className="h-3 w-px bg-canvas-border" />
              <span>持续更新</span>
            </div>
          </div>
        </section>

        {/* 置顶文章 */}
        {featured && (
          <section className="mx-auto mt-14 max-w-4xl px-6 lg:px-12">
            <Reveal>
              <a
                href={`/articles/${featured.slug}`}
                className="group block rounded-3xl border border-canvas-border bg-canvas-card p-7 shadow-card transition-all hover:border-accent/40 hover:shadow-card-lg sm:p-9"
              >
                <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
                  <span className="rounded-full bg-accent-tint px-2.5 py-1 font-medium text-accent">
                    最近更新
                  </span>
                  <span className="text-ink-muted">{featured.series}</span>
                  <time dateTime={featured.date} className="ml-auto text-ink-muted">
                    {formatDateShort(featured.date)}
                  </time>
                </div>
                <h2 className="mt-4 text-2xl font-semibold leading-snug text-ink transition-colors group-hover:text-accent sm:text-3xl">
                  {featured.title}
                </h2>
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-muted sm:text-base">
                  {featured.tldr}
                </p>
                <span className="mt-6 inline-flex items-center gap-2 font-mono text-sm text-accent">
                  阅读全文
                  <span aria-hidden className="transition-transform group-hover:translate-x-1">
                    →
                  </span>
                </span>
              </a>
            </Reveal>
          </section>
        )}

        {/* 系列列表 */}
        <div className="mx-auto max-w-4xl px-6 pb-28 lg:px-12">
          {series.map((s, seriesIndex) => {
            const articles = s.articles.filter((a) => a.slug !== featured?.slug);
            if (!articles.length) return null;
            return (
              <section key={s.name} className="mt-16 first:mt-14">
                <Reveal>
                  <header className="flex items-baseline justify-between border-b border-canvas-border pb-3">
                    <div className="flex items-baseline gap-3">
                      <span className="font-mono text-sm font-semibold text-accent">
                        {String(seriesIndex + 1).padStart(2, '0')}
                      </span>
                      <h2 className="font-mono text-xs font-medium uppercase tracking-widest text-ink-muted">
                        {s.name}
                      </h2>
                    </div>
                    <span className="font-mono text-xs text-ink-muted">{articles.length} 篇</span>
                  </header>

                  <ol>
                    {articles.map((a) => (
                      <li key={a.slug} className="border-b border-canvas-border/60 last:border-0">
                        <a
                          href={`/articles/${a.slug}`}
                          className="group grid gap-1 px-3 py-5 transition-colors hover:bg-canvas-deep sm:grid-cols-[2.5rem_1fr_auto] sm:items-baseline sm:gap-6 sm:px-5 sm:py-6"
                        >
                          <span className="hidden font-mono text-sm text-ink-muted sm:block">
                            {String(a.order).padStart(2, '0')}
                          </span>
                          <div className="min-w-0">
                            <h3 className="text-lg font-medium leading-snug text-ink transition-colors group-hover:text-accent sm:text-xl">
                              {a.title}
                            </h3>
                            <p className="mt-1.5 text-sm leading-relaxed text-ink-muted line-clamp-2">
                              {a.tldr}
                            </p>
                          </div>
                          <div className="mt-2 flex items-center gap-3 sm:mt-0 sm:flex-col sm:items-end sm:gap-1">
                            <time
                              dateTime={a.date}
                              className="whitespace-nowrap font-mono text-xs text-ink-muted"
                            >
                              {formatDateShort(a.date)}
                            </time>
                            <span
                              aria-hidden
                              className="font-mono text-sm text-accent opacity-0 transition-opacity group-hover:opacity-100"
                            >
                              →
                            </span>
                          </div>
                        </a>
                      </li>
                    ))}
                  </ol>
                </Reveal>
              </section>
            );
          })}

          {/* 落款 */}
          <Reveal className="mt-16 flex items-center justify-center gap-4 font-mono text-xs text-ink-muted">
            <span aria-hidden className="h-px w-10 bg-canvas-border" />
            概念在更新 · 关系在生长
            <span aria-hidden className="h-px w-10 bg-canvas-border" />
          </Reveal>
        </div>
      </main>
      <Footer />
    </>
  );
}
