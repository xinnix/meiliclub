import { FlowerMark } from '@/components/icons';

const OLD_TERMS = ['企微好友', '冷酷标签', '高频群发', '促销优惠券'];
const NEW_TERMS = ['自主授权', '长期记忆', '实时意图', '顾问协作', '温润履约'];

export default function FormulaSection() {
  return (
    <section
      id="shift"
      className="relative border-y border-parchment-border bg-parchment-deep py-24"
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <div className="mb-16 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
            01 / 范式转移
          </span>
          <h2 className="mt-2 mb-4 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-4xl">
            私域的古老算式，已然新生。
          </h2>
          <p className="text-base leading-relaxed text-espresso-muted">
            从前用疲惫的打扰交换单薄的成单，而今用沉稳的理解孕育恒久的情谊。
          </p>
        </div>

        <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
          {/* 旧私域：枯竭的机械推送 */}
          <div className="flex flex-col justify-between rounded-pebble border border-dashed border-espresso/15 bg-parchment p-8 sm:p-10 lg:col-span-5">
            <div>
              <div className="mb-8 flex items-center justify-between">
                <span className="rounded-full bg-parchment-deep px-3 py-1 font-mono text-xs uppercase tracking-wider text-espresso-muted">
                  过去的私域 · 粗暴粗放
                </span>
                <span className="text-xs text-espresso-muted line-through">消耗关系</span>
              </div>

              <div className="mb-8 flex flex-wrap items-center gap-2 font-serif text-sm text-espresso-muted">
                {OLD_TERMS.map((term, i) => (
                  <span key={term} className="flex items-center gap-2">
                    {i > 0 && <span aria-hidden>×</span>}
                    <span className="rounded-lg bg-white/70 px-3 py-1.5 decoration-terracotta/70 line-through">
                      {term}
                    </span>
                  </span>
                ))}
                <span aria-hidden className="font-mono font-bold">
                  →
                </span>
                <span className="rounded-lg bg-white px-3 py-1.5 text-espresso-muted">
                  勉强复购
                </span>
              </div>
            </div>

            <div className="border-t border-parchment-border pt-6">
              <p className="font-serif text-xs leading-relaxed text-espresso-muted sm:text-sm">
                「用触达次数去换取交易——而这份信任，往往止于下一次无端的群发。」
              </p>
            </div>
          </div>

          {/* 升维转变 */}
          <div className="flex flex-col items-center justify-center py-4 text-center lg:col-span-2 lg:py-0">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-parchment-border bg-parchment text-olive shadow-sm">
              <FlowerMark className="h-5 w-5" />
            </div>
            <span className="mt-2 font-mono text-[11px] uppercase tracking-widest text-espresso-muted">
              升维转变
            </span>
          </div>

          {/* AI 原生私域：有机的关系生态 */}
          <div className="relative flex flex-col justify-between overflow-hidden rounded-pebble border border-olive/20 bg-parchment-card p-8 shadow-editorial sm:p-10 lg:col-span-5">
            <div
              aria-hidden
              className="pointer-events-none absolute -right-16 -top-16 h-36 w-36 rounded-full bg-olive-tint"
            />
            <div className="relative z-10">
              <div className="mb-8 flex items-center justify-between">
                <span className="rounded-full bg-olive px-3.5 py-1 font-serif text-xs tracking-wide text-parchment">
                  千面策 · AI 原生私域
                </span>
                <span className="flex items-center gap-1.5 font-mono text-xs text-olive">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-olive" />
                  长青关系态
                </span>
              </div>

              <div className="relative z-10 mb-8 flex flex-wrap items-center gap-2 font-serif text-xs text-espresso sm:text-sm">
                {NEW_TERMS.map((term) => (
                  <span key={term} className="flex items-center gap-2">
                    <span aria-hidden className="text-terracotta">
                      ×
                    </span>
                    <span className="rounded-lg bg-parchment-deep px-3 py-1.5 font-medium">
                      {term}
                    </span>
                  </span>
                ))}
                <span aria-hidden className="text-base font-bold text-olive">
                  →
                </span>
                <span className="rounded-lg bg-olive px-3.5 py-1.5 font-serif font-medium text-parchment shadow-sm">
                  持续的真挚关系
                </span>
              </div>
            </div>

            <div className="relative z-10 border-t border-parchment-border pt-6">
              <p className="font-serif text-xs leading-relaxed text-espresso-soft sm:text-sm">
                「我们不做更高效的骚扰，只做更深沉的陪伴。理解够深、时机对了，一切水到渠成。」
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
