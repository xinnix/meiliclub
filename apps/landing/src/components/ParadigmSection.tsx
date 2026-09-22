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
    <section id="paradigm" className="border-y border-parchment-border bg-parchment-deep py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <div className="mb-14 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
            01 / 旧私域失效，新范式升起
          </span>
          <h2 className="mt-2 mb-4 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-4xl">
            私域的古老算式，已然新生。
          </h2>
          <p className="text-base leading-relaxed text-espresso-muted">
            不是执行不力，而是底层逻辑到头了——这些场景，你或许每天都在经历。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          {/* 左：痛点列表 */}
          <div className="lg:col-span-5">
            <ul className="flex flex-col gap-3">
              {PAINS.map((p) => (
                <li
                  key={p}
                  className="flex items-start gap-3 font-serif text-sm text-espresso-soft sm:text-base"
                >
                  <span
                    aria-hidden
                    className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-terracotta"
                  />
                  {p}
                </li>
              ))}
            </ul>
            <p className="mt-6 rounded-pebble-sm border border-dashed border-espresso/15 bg-parchment p-5 font-serif text-sm leading-relaxed text-espresso">
              问题是：<strong className="font-medium text-terracotta">关系没有成为资产</strong>
              ——利益一停，关系就断。
            </p>
          </div>

          {/* 右：公式对照 + 三关键词 */}
          <div className="flex flex-col gap-6 lg:col-span-7">
            <div className="relative overflow-hidden rounded-pebble border border-olive/20 bg-parchment-card p-7 shadow-editorial sm:p-8">
              {/* 旧公式 */}
              <div className="flex flex-wrap items-center gap-2 font-serif text-xs text-espresso-muted sm:text-sm">
                <span className="mr-1 rounded-full bg-parchment-deep px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-wider">
                  过去
                </span>
                {['企微好友', '标签', '群发', '优惠券'].map((term, i) => (
                  <span key={term} className="flex items-center gap-1.5">
                    {i > 0 && <span aria-hidden>×</span>}
                    <span className="rounded-lg bg-parchment-deep px-2.5 py-1 line-through decoration-terracotta/70">
                      {term}
                    </span>
                  </span>
                ))}
                <span aria-hidden className="font-mono font-bold">
                  →
                </span>
                <span className="text-espresso-muted">勉强复购</span>
              </div>

              <div aria-hidden className="my-5 flex items-center gap-3">
                <span className="h-px flex-1 bg-parchment-border" />
                <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-espresso-muted">
                  取而代之
                </span>
                <span className="h-px flex-1 bg-parchment-border" />
              </div>

              {/* 新公式 */}
              <div className="flex flex-wrap items-center gap-2 font-serif text-xs text-espresso sm:text-base">
                <span className="mr-1 rounded-full bg-olive px-2.5 py-0.5 font-mono text-[11px] tracking-wider text-parchment">
                  现在
                </span>
                {['授权', '长期记忆', '实时意图', 'Agent 协作', '履约'].map((term) => (
                  <span key={term} className="flex items-center gap-1.5">
                    <span aria-hidden className="text-terracotta">
                      ×
                    </span>
                    <span className="rounded-lg bg-parchment-deep px-3 py-1.5 font-medium">
                      {term}
                    </span>
                  </span>
                ))}
                <span aria-hidden className="font-mono font-bold text-olive">
                  →
                </span>
                <span className="rounded-lg bg-olive px-3.5 py-1.5 font-serif font-medium text-parchment shadow-sm">
                  持续的真挚关系
                </span>
              </div>

              <p className="mt-6 border-t border-parchment-border pt-5 font-serif text-sm leading-relaxed text-espresso-soft">
                「我们不做更高效的骚扰，只做更深沉的陪伴。」
              </p>
            </div>

            {/* 三关键词 */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {KEYWORDS.map((k) => (
                <div
                  key={k.name}
                  className="rounded-pebble-sm border border-parchment-border bg-parchment-card p-5"
                >
                  <h3 className="font-serif text-base font-medium text-espresso">{k.name}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-espresso-muted">{k.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 二级展开：七维对比 */}
        <details className="group mt-10 rounded-pebble-sm border border-parchment-border bg-parchment-card">
          <summary className="flex cursor-pointer list-none items-center justify-between px-6 py-4 font-serif text-sm font-medium text-espresso [&::-webkit-details-marker]:hidden">
            <span>展开：七个维度，看清两种私域</span>
            <span
              aria-hidden
              className="font-mono text-xs text-espresso-muted transition-transform group-open:rotate-45"
            >
              ＋
            </span>
          </summary>
          <div className="border-t border-parchment-border px-2 pb-2 sm:px-4 sm:pb-4">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-parchment-border">
                    <th className="px-4 py-3 font-mono text-xs font-medium uppercase tracking-wider text-espresso-muted">
                      维度
                    </th>
                    <th className="px-4 py-3 font-serif text-sm font-medium text-espresso-muted">
                      旧私域
                    </th>
                    <th className="px-4 py-3 font-serif text-sm font-medium text-olive">
                      AI 原生私域
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((r) => (
                    <tr key={r.dim} className="border-b border-parchment-border/60 last:border-0">
                      <td className="px-4 py-3 font-serif text-sm font-medium text-espresso">
                        {r.dim}
                      </td>
                      <td className="px-4 py-3 font-serif text-sm text-espresso-muted">{r.old}</td>
                      <td className="px-4 py-3 font-serif text-sm font-medium text-espresso">
                        <span className="mr-2 font-mono text-xs text-olive">→</span>
                        {r.now}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      </div>
    </section>
  );
}
