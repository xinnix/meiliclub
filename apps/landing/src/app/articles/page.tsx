import type { Metadata } from 'next';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import ArticleCta from '@/components/ArticleCta';
import { getArticleSeries, formatDate } from '@/lib/articles';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'AI 原生私域 · 思考 — 如故 Remo',
  description:
    '把私域怎么做想清楚的系列短文：旧私域公式为什么失效、AI 原生私域是什么、产品逻辑为什么这么设计。一篇一个概念，讲给商家老板听。',
};

export default function ArticlesIndexPage() {
  const series = getArticleSeries();

  return (
    <>
      <Header />
      <main className="w-full flex-1">
        {/* 页头 */}
        <section className="bg-grain relative overflow-hidden pb-14 pt-16 lg:pb-20 lg:pt-24">
          <div className="relative z-10 mx-auto max-w-4xl px-6 lg:px-12">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 font-mono text-xs tracking-widest text-ink-muted transition-colors hover:text-accent"
            >
              ← 返回首页
            </a>
            <p className="mt-5 font-mono text-xs font-medium uppercase tracking-widest text-accent">
              思考 · 系列短文
            </p>
            <h1 className="mt-3 text-4xl font-semibold leading-[1.25] text-ink sm:text-5xl">
              私域怎么做，
              <br />
              <span className="text-accent">一篇想清楚一个。</span>
            </h1>
            <p className="mt-6 max-w-2xl text-base leading-relaxed text-ink-soft sm:text-lg">
              不讲功能清单，不堆名词。每一篇只回答商家老板的一个问题： 从旧私域为什么失灵，到 AI
              原生私域是什么，再到产品为什么这么设计。
            </p>
          </div>
        </section>

        {/* 系列列表 */}
        <div className="mx-auto max-w-4xl px-6 pb-24 lg:px-12">
          {series.map((s) => (
            <section key={s.name} className="mt-14 first:mt-8">
              <h2 className="font-mono text-xs font-medium uppercase tracking-widest text-ink-muted">
                {s.name}
              </h2>
              <ol className="mt-5 space-y-3">
                {s.articles.map((a) => (
                  <li key={a.slug}>
                    <a
                      href={`/articles/${a.slug}`}
                      className="group block rounded-2xl border border-canvas-border bg-canvas-card p-6 transition-all hover:border-accent/40 hover:shadow-card"
                    >
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-baseline justify-between gap-4">
                          <h3 className="text-lg font-medium text-ink transition-colors group-hover:text-accent sm:text-xl">
                            {a.title}
                          </h3>
                          <span className="shrink-0 font-mono text-xs text-ink-muted">
                            {formatDate(a.date)}
                          </span>
                        </div>
                        <p className="text-sm leading-relaxed text-ink-muted">{a.tldr}</p>
                      </div>
                    </a>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>

        <ArticleCta />
      </main>
      <Footer />
    </>
  );
}
