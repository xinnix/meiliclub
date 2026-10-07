'use client';

import { useState } from 'react';
import { SCENARIO_PACKS } from '@/lib/industry-scenarios';

/**
 * 行业场景浏览器：Tab 切换整套场景集。
 * Tab 行 sticky（header h-20 之下），8 个场景滚多长都能就地换行业。
 */
export default function ScenarioExplorer() {
  const [packKey, setPackKey] = useState(SCENARIO_PACKS[0].key);
  const pack = SCENARIO_PACKS.find((p) => p.key === packKey) ?? SCENARIO_PACKS[0];

  return (
    <>
      {/* 行业 Tab：sticky，长页面就地切换 */}
      <div className="sticky top-20 z-30 border-b border-canvas-border bg-canvas/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-6 py-3 lg:px-12">
          <span className="mr-1 font-mono text-[11px] uppercase tracking-widest text-ink-muted">
            选行业
          </span>
          {SCENARIO_PACKS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={pack.key === p.key}
              onClick={() => setPackKey(p.key)}
              className={`rounded-full border px-4 py-1.5 font-mono text-xs transition-colors ${
                pack.key === p.key
                  ? 'border-accent bg-accent text-canvas'
                  : 'border-canvas-border bg-canvas text-ink-muted hover:border-accent/40 hover:text-ink'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        {/* 行业引言 */}
        <p className="mt-10 max-w-2xl text-base leading-relaxed text-ink-soft sm:text-lg">
          {pack.intro}
        </p>
      </div>

      {/* 场景 */}
      <div className="mx-auto flex max-w-7xl flex-col gap-16 px-6 pb-24 pt-10 lg:px-12">
        {pack.scenarios.map((s) => (
          <section key={s.no} className="border-t border-canvas-border pt-10">
            <div className="mb-8 flex items-baseline gap-4">
              <span className="font-mono text-sm font-semibold text-accent">{s.no}</span>
              <h2 className="text-2xl font-semibold text-ink sm:text-3xl">{s.title}</h2>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {/* 老私域 */}
              <div className="rounded-xl border border-canvas-border bg-canvas-deep p-6">
                <span className="font-mono text-[11px] uppercase tracking-widest text-ink-muted">
                  老私域怎么做
                </span>
                <p className="mt-3 text-sm leading-relaxed text-ink-muted">{s.oldWay}</p>
              </div>

              {/* 新系统 */}
              <div className="shadow-card rounded-xl border border-canvas-border bg-canvas-card p-6">
                <span className="font-mono text-[11px] uppercase tracking-widest text-accent">
                  新系统怎么做
                </span>
                <ul className="mt-3 flex flex-col gap-2.5">
                  {s.newWay.map((step) => (
                    <li key={step} className="flex gap-2.5 text-sm leading-relaxed text-ink-soft">
                      <span
                        aria-hidden
                        className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                      />
                      {step}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <blockquote className="mt-6 border-l-2 border-accent/60 pl-4 text-sm leading-relaxed text-ink-soft sm:text-base">
              <strong className="font-medium text-accent">核心差异：</strong>
              {s.diff}
            </blockquote>
          </section>
        ))}
      </div>

      {/* 共性差异总结 */}
      <section className="bg-canvas-deep/60 py-20">
        <div className="mx-auto max-w-7xl px-6 lg:px-12">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            {pack.label} · 共性差异
          </span>
          <h2 className="mt-2 mb-8 text-3xl font-semibold text-ink">8 个场景，同一件事。</h2>
          <div className="shadow-card overflow-x-auto rounded-xl border border-canvas-border bg-canvas-card">
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead>
                <tr className="border-b border-canvas-border text-xs text-ink-muted">
                  <th className="px-6 py-4 font-medium">维度</th>
                  <th className="px-6 py-4 font-medium">老私域</th>
                  <th className="px-6 py-4 font-medium text-accent">新系统</th>
                </tr>
              </thead>
              <tbody>
                {pack.summary.map((row) => (
                  <tr key={row.dim} className="border-b border-canvas-border/60 last:border-0">
                    <td className="px-6 py-3.5 font-medium text-ink">{row.dim}</td>
                    <td className="px-6 py-3.5 text-ink-muted">{row.old}</td>
                    <td className="px-6 py-3.5 font-medium text-accent">{row.neo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-6 text-sm leading-relaxed text-ink-muted sm:text-base">{pack.closing}</p>
        </div>
      </section>
    </>
  );
}
