const OLD_METRICS = ['加粉率', '群发打开率', '核销率', 'GMV'];

const NEW_METRICS = [
  { name: '记忆完整度', gloss: '对顾客的了解，是否随时间变厚' },
  { name: '意图识别准确率', gloss: '是否在对的时机，听懂对的事' },
  { name: '主动服务采纳率', gloss: '给出的方案，顾客是否真的接受' },
  { name: '信任 NPS', gloss: '关系在变深，还是在被消耗' },
  { name: 'LTV / CAC', gloss: '这段关系在财务上，是否成立' },
];

export default function MetricsSection() {
  return (
    <section id="metrics" className="bg-white py-24 md:py-28">
      <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
        <p className="font-mono text-xs tracking-[0.2em] text-gray-500">04 / 指标</p>
        <h2 className="mt-4 text-3xl font-semibold tracking-tight text-gray-950 md:text-4xl">
          换一把尺子。
        </h2>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-gray-600">
          旧指标衡量触达的次数，新指标衡量关系的质量。
        </p>

        {/* 旧指标：退役的尺子 */}
        <div className="mt-12 inline-flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-gray-200 bg-gray-50 px-5 py-4">
          <span className="text-xs text-gray-500">旧指标</span>
          {OLD_METRICS.map((m) => (
            <span key={m} className="text-sm text-gray-400">
              {m}
            </span>
          ))}
        </div>

        {/* 新指标 */}
        <ol className="mt-10 divide-y divide-gray-200 border-y border-gray-200">
          {NEW_METRICS.map((m, i) => (
            <li
              key={m.name}
              className="grid gap-1 py-5 md:grid-cols-[3rem_14rem_1fr] md:items-baseline md:gap-6"
            >
              <span className="font-mono text-sm text-brand-600">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span className="text-lg font-semibold text-gray-950">{m.name}</span>
              <span className="text-sm leading-relaxed text-gray-600">{m.gloss}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
