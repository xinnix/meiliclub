import Reveal from '@/components/Reveal';

const PAINS = [
  '加了好友，只会群发优惠券',
  '标签打了很多，还是记不住人',
  '优惠券一停，复购就停',
  '群发越多，用户越沉默',
  '数据散在平台、企微、订单里，不在自己手里',
  '销售被 GMV 追着跑，做不了顾问',
];

const KEYWORDS = [
  {
    name: '被授权',
    desc: '用户愿意让你记住他——每一次记忆，都始于一次明确的许可。',
  },
  {
    name: '被记住',
    desc: '偏好、禁忌、预算、周期、承诺——是可调用的上下文，不是静态标签。',
  },
  {
    name: '被服务',
    desc: '在合适的时机、用合适的方式出现——该出现时恰好出现，不该打扰时保持静默。',
  },
];

const COMPARE_ROWS = [
  { dim: '私域本体', old: '好友数、群数', now: '可调用的用户上下文' },
  { dim: '触达逻辑', old: '群发促销', now: '事件驱动服务' },
  { dim: '运营对象', old: '静态标签', now: '动态意图流' },
  { dim: '内容', old: '固定物料', now: '实时生成方案' },
  { dim: '组织', old: '运营 SOP', now: '多 Agent 协同' },
  { dim: '关系', old: '企业单方 CRM', now: '双向代理' },
  { dim: '核心货币', old: '优惠券', now: '信任、记忆、时机' },
];

export default function ParadigmSection() {
  return (
    <section id="paradigm" className="border-y border-canvas-border bg-canvas-deep py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-14 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            01 / 旧私域失效，新范式升起
          </span>
          <h2 className="mt-2 mb-4 text-3xl font-semibold text-ink sm:text-4xl">
            私域的古老算式，已然新生。
          </h2>
          <p className="text-base leading-relaxed text-ink-muted">
            不是执行不力，而是底层逻辑到头了——这些场景，你或许每天都在经历。
          </p>
        </Reveal>

        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          {/* 左：痛点列表 */}
          <Reveal className="lg:col-span-5">
            <ul className="flex flex-col gap-3">
              {PAINS.map((p) => (
                <li key={p} className="flex items-start gap-3 text-sm text-ink-soft sm:text-base">
                  <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                  {p}
                </li>
              ))}
            </ul>
            <p className="mt-6 rounded-xl border border-dashed border-ink/15 bg-canvas p-5 text-sm leading-relaxed text-ink">
              问题是：<strong className="font-medium text-accent">关系没有成为资产</strong>
              ——利益一停，关系就断。
            </p>
          </Reveal>

          {/* 右：公式对照 + 三关键词 */}
          <div className="flex flex-col gap-6 lg:col-span-7">
            <Reveal className="relative overflow-hidden rounded-2xl border border-accent/20 bg-canvas-card p-7 shadow-card sm:p-8">
              {/* 旧公式 */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted sm:text-sm">
                <span className="mr-1 rounded-full bg-canvas-deep px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-wider">
                  过去
                </span>
                {['企微好友', '标签', '群发', '优惠券'].map((term, i) => (
                  <span key={term} className="flex items-center gap-1.5">
                    {i > 0 && <span aria-hidden>×</span>}
                    <span className="rounded-lg bg-canvas-deep px-2.5 py-1 line-through decoration-ink-muted/50">
                      {term}
                    </span>
                  </span>
                ))}
                <span aria-hidden className="font-mono font-bold">
                  →
                </span>
                <span className="text-ink-muted">勉强复购</span>
              </div>

              <div aria-hidden className="my-5 flex items-center gap-3">
                <span className="h-px flex-1 bg-canvas-border" />
                <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-ink-muted">
                  取而代之
                </span>
                <span className="h-px flex-1 bg-canvas-border" />
              </div>

              {/* 新公式 */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink sm:text-base">
                <span className="mr-1 rounded-full bg-accent px-2.5 py-0.5 font-mono text-[11px] tracking-wider text-canvas">
                  现在
                </span>
                {['授权', '长期记忆', '实时意图', 'Agent 协作', '履约'].map((term, i) => (
                  <span key={term} className="flex items-center gap-1.5">
                    {i > 0 && (
                      <span aria-hidden className="text-accent">
                        +
                      </span>
                    )}
                    <span className="rounded-lg bg-canvas-deep px-3 py-1.5 font-medium">
                      {term}
                    </span>
                  </span>
                ))}
                <span aria-hidden className="font-mono font-bold text-accent">
                  →
                </span>
                <span className="rounded-lg bg-accent px-3.5 py-1.5 font-medium text-canvas shadow-sm">
                  持续的真挚关系
                </span>
              </div>

              <p className="mt-6 border-t border-canvas-border pt-5 text-sm leading-relaxed text-ink-soft">
                「我们不做更高效的骚扰，只做更深沉的陪伴。」
              </p>
            </Reveal>

            {/* 三关键词 */}
            <Reveal stagger className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {KEYWORDS.map((k) => (
                <div
                  key={k.name}
                  className="rounded-xl border border-canvas-border bg-canvas-card p-5"
                >
                  <h3 className="text-base font-medium text-ink">{k.name}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-ink-muted">{k.desc}</p>
                </div>
              ))}
            </Reveal>
          </div>
        </div>

        {/* 二级展开：七维对比 */}
        <Reveal>
          <details className="group mt-10 rounded-xl border border-canvas-border bg-canvas-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-5 transition-colors hover:bg-canvas-deep/60 [&::-webkit-details-marker]:hidden">
              <span className="flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-accent-tint px-3 py-1 text-xs font-medium text-accent">
                  7 个维度
                </span>
                <span className="text-sm font-medium text-ink">看清两种私域的完整对照</span>
              </span>
              <span
                aria-hidden
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-canvas-border text-sm text-ink-muted transition-all group-open:rotate-45 group-open:border-accent group-open:text-accent"
              >
                ＋
              </span>
            </summary>
            <div className="border-t border-canvas-border px-2 pb-2 sm:px-4 sm:pb-4">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-canvas-border">
                      <th className="px-4 py-3 font-mono text-xs font-medium uppercase tracking-wider text-ink-muted">
                        维度
                      </th>
                      <th className="px-4 py-3 text-sm font-medium text-ink-muted">旧私域</th>
                      <th className="px-4 py-3 text-sm font-medium text-accent">AI 原生私域</th>
                    </tr>
                  </thead>
                  <tbody>
                    {COMPARE_ROWS.map((r) => (
                      <tr key={r.dim} className="border-b border-canvas-border/60 last:border-0">
                        <td className="px-4 py-3 text-sm font-medium text-ink">{r.dim}</td>
                        <td className="px-4 py-3 text-sm text-ink-muted">{r.old}</td>
                        <td className="px-4 py-3 text-sm font-medium text-ink">
                          <span className="mr-2 font-mono text-xs text-accent">→</span>
                          {r.now}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </details>
        </Reveal>
      </div>
    </section>
  );
}
