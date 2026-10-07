import type { Metadata } from 'next';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import CtaSection from '@/components/CtaSection';
import ScenarioExplorer from '@/components/ScenarioExplorer';

export const metadata: Metadata = {
  title: '行业方案 — 如故 Remo',
  description:
    '美妆、母婴、服装、零食四个快消行业的私域典型场景：老私域怎么做 → 新系统怎么做 → 核心差异。老私域在卖货，新系统在做顾问。',
};

export default function SolutionsPage() {
  return (
    <>
      <Header />
      <main className="w-full flex-1">
        {/* 页头 */}
        <section className="bg-grain relative overflow-hidden pb-14 pt-16 lg:pb-20 lg:pt-24">
          <div className="relative z-10 mx-auto max-w-7xl px-6 lg:px-12">
            <a
              href="/"
              className="inline-flex items-center gap-1.5 font-mono text-xs tracking-widest text-ink-muted transition-colors hover:text-accent"
            >
              ← 返回首页
            </a>
            <p className="mt-5 font-mono text-xs font-medium uppercase tracking-widest text-accent">
              行业方案 · 快消私域
            </p>
            <h1 className="mt-3 text-4xl font-semibold leading-[1.25] text-ink sm:text-5xl">
              老私域在卖货，
              <br />
              <span className="text-accent">新系统在做顾问。</span>
            </h1>
            <p className="mt-6 max-w-2xl text-base leading-relaxed text-ink-soft sm:text-lg">
              以下每个行业的 8 个典型场景，均按「老私域怎么做 → 新系统怎么做 → 核心差异」展开。
              选你的行业，看每一个节点上，老私域和新系统的分岔。
            </p>
          </div>
        </section>

        <ScenarioExplorer />
        <CtaSection />
      </main>
      <Footer />
    </>
  );
}
