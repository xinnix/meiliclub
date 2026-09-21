type TermProps = {
  children: string;
  variant: 'old' | 'new';
};

/** 公式词条：旧公式灰暗收敛，新公式墨色笃定 */
function Term({ children, variant }: TermProps) {
  const styles =
    variant === 'old'
      ? 'border-gray-200 bg-gray-50 text-gray-500'
      : 'border-gray-900/15 bg-white text-gray-950 shadow-sm';
  const size =
    variant === 'old' ? 'px-3 py-1.5 text-base md:text-lg' : 'px-3.5 py-2 text-lg md:text-2xl';
  return (
    <span className={`inline-block rounded-lg border font-medium ${styles} ${size}`}>
      {children}
    </span>
  );
}

function Op({ variant }: { variant: 'old' | 'new' }) {
  return (
    <span
      aria-hidden
      className={`font-mono ${variant === 'old' ? 'text-gray-300' : 'text-brand-600'}`}
    >
      ×
    </span>
  );
}

const OLD_TERMS = ['企微好友', '标签', '群发', '优惠券'];
const NEW_TERMS = ['授权', '长期记忆', '实时意图', 'Agent 协作', '履约'];

export default function FormulaSection() {
  return (
    <section id="shift" className="relative bg-white py-24 md:py-32">
      {/* 数学稿纸点阵：公式是这一页的证明题 */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:28px_28px] opacity-70 [mask-image:radial-gradient(ellipse_70%_65%_at_50%_45%,black_25%,transparent_78%)]"
      />

      <div className="relative mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
        <p className="font-mono text-xs tracking-[0.2em] text-gray-500">01 / 范式转移</p>
        <h2 className="mt-4 text-3xl font-semibold tracking-tight text-gray-950 md:text-4xl">
          私域的公式，变了。
        </h2>

        <div className="mt-16 space-y-16 md:mt-20 md:space-y-20">
          {/* 旧私域 */}
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-gray-200 px-3 py-1 text-xs font-medium text-gray-500">
              旧私域
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-3">
              {OLD_TERMS.map((term, i) => (
                <span key={term} className="flex items-center gap-3">
                  {i > 0 && <Op variant="old" />}
                  <Term variant="old">{term}</Term>
                </span>
              ))}
              <span aria-hidden className="font-mono text-gray-300">
                →
              </span>
              <span className="text-xl text-gray-500 md:text-2xl">复购</span>
            </div>
            <p className="mt-5 text-sm leading-relaxed text-gray-500">
              用触达次数换交易——而关系，止于下一次群发。
            </p>
          </div>

          <div className="flex items-center gap-4" aria-hidden>
            <span className="h-px flex-1 bg-gray-200" />
            <span className="font-mono text-xs tracking-[0.3em] text-gray-400">取而代之</span>
            <span className="h-px flex-1 bg-gray-200" />
          </div>

          {/* AI 原生私域 */}
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-brand-600/30 bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">
              AI 原生私域
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-3.5 gap-y-3">
              {NEW_TERMS.map((term, i) => (
                <span key={term} className="flex items-center gap-3.5">
                  {i > 0 && <Op variant="new" />}
                  <Term variant="new">{term}</Term>
                </span>
              ))}
              <span aria-hidden className="font-mono text-brand-600">
                →
              </span>
              <span className="font-serif text-2xl text-brand-700 md:text-3xl">持续关系</span>
            </div>
            <p className="mt-5 max-w-2xl text-sm leading-relaxed text-gray-600">
              理解够深、时机对了，交易自然发生——并沉淀为下一段关系的开始。
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
