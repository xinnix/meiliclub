const OLD_METRICS = ['加粉率', '群发打开率', '优惠券核销率', '单次粗暴 GMV'];

const NEW_METRICS = [
  { name: '记忆完整度', gloss: '对顾客的了解，是否随时间愈发丰厚' },
  { name: '意图识别准确率', gloss: '是否在对的时机，听懂那句未尽之言' },
  { name: '主动服务采纳率', gloss: '给出的方案，顾客是否真心感到抚慰' },
  { name: '信任 NPS 净推荐', gloss: '这份关系是在日渐深厚，还是在被暗中消耗' },
  { name: '健康 LTV / CAC', gloss: '这段长相厮守的情分，在商业上是否良性长存' },
];

export default function MetricsSection() {
  return (
    <section id="metrics" className="mx-auto max-w-7xl px-6 py-28 lg:px-12">
      <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
        <div className="flex flex-col lg:col-span-5">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
            04 / 衡量之尺
          </span>
          <h2 className="mt-2 mb-4 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-4xl">
            换一把沉静的尺子。
          </h2>
          <p className="mb-8 font-serif text-base leading-relaxed text-espresso-muted">
            旧的标尺只贪恋打扰的频次，新的度量只关切关系的质量与长久的敬意。
          </p>

          <div className="rounded-pebble border border-parchment-border bg-parchment-deep p-6">
            <span className="mb-3 block font-mono text-xs uppercase tracking-wider text-espresso-muted">
              渐行渐远的传统量化指标
            </span>
            <div className="flex flex-wrap gap-2 font-serif text-xs text-espresso-muted">
              {OLD_METRICS.map((m) => (
                <span key={m} className="rounded bg-white px-2.5 py-1 line-through">
                  {m}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* 五把新尺 */}
        <div className="flex flex-col gap-3 lg:col-span-7">
          {NEW_METRICS.map((m, i) => (
            <div
              key={m.name}
              className="flex items-center justify-between gap-4 rounded-pebble border border-parchment-border bg-parchment-card p-5 shadow-sm transition-all hover:border-olive/40"
            >
              <div className="flex items-center gap-4">
                <span className="font-mono text-sm font-semibold text-olive">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="font-serif text-base font-medium text-espresso">{m.name}</span>
              </div>
              <span className="text-right font-serif text-xs text-espresso-muted sm:text-sm">
                {m.gloss}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
