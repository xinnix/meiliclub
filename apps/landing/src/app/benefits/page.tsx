import type { Metadata } from 'next';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import CtaSection from '@/components/CtaSection';
import RoiCalculator from '@/components/RoiCalculator';
import RoiVideo from '@/components/RoiVideo';

/**
 * 收益卡的机制句必须对应 HighlightsSection 里真实存在的能力，禁止无中生有。
 * 文案红线：全页禁用「客户实测」「平均提升 X%」「高达」——本页不编客户故事，
 * 只摊机制、亮算式（见下方口径 details）。
 */
const BENEFITS = [
  {
    no: '01',
    title: '人不必多招，接得住',
    body: 'AI 客服自动承接首轮咨询与标准问题——查订单、问用法、催发货——夜间、高峰、节假日也在接。同样的人手，可承接的会话量成倍增长。',
    value: '深夜的咨询，也有「人」在认真接。',
  },
  {
    no: '02',
    title: '旺季不加临时工',
    body: '标准咨询由 AI 承担后，同样的咨询量不再需要同比的客服席位；大促旺季不必临时加人、加培训、加管理成本。',
    value: '账上每月，少一笔固定支出。',
  },
  {
    no: '03',
    title: '顾问少打字，多成交',
    body: '企微侧边栏把客户档案、应答草稿、时机建议递到手边，顾问不再翻系统、想话术，把时间花在异议处理与高价值成交上。',
    value: '她打开侧边栏，客户的来龙去脉都在眼前。',
  },
  {
    no: '04',
    title: '复购是服务出来的',
    body: '消耗周期、换季、售后节点自动触发服务型触达——先问用得怎么样，再谈补货。原本会静静睡去的客户，被一句「刚刚好」的问候唤醒。',
    value: '她还没想起要买，服务已经到了。',
  },
];

export const metadata: Metadata = {
  title: '商家的账 — 如故 Remo',
  description:
    '收益不讲故事，摊成一本账：省人力、省费用、提效率、提复购，四笔账对应的机制，再用你店里的数字亲手算一遍。',
};

export default function BenefitsPage() {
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
              商家的账 · 收益与测算
            </p>
            <h1 className="mt-3 text-4xl font-semibold leading-[1.25] text-ink sm:text-5xl">
              收益不讲故事，
              <br />
              <span className="text-accent">摊成一本账。</span>
            </h1>
            <p className="mt-6 max-w-2xl text-base leading-relaxed text-ink-soft sm:text-lg">
              我们没有「平均提升 300%」这类数字可讲——产品还年轻，不编客户故事。
              首屏说「复购不靠优惠」，落到经营上，是四笔账。
              选你的行业，账已按这行的常例摆好；再用你店里的数字，亲手算一遍。
            </p>
          </div>
        </section>

        {/* 四笔账：机制 → 收益 */}
        <div className="mx-auto max-w-7xl px-6 pb-24 lg:px-12">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
            {BENEFITS.map((b) => (
              <div
                key={b.no}
                className="flex flex-col rounded-xl border border-canvas-border bg-canvas-card p-6 shadow-card transition-all hover:border-accent/40"
              >
                <span className="font-mono text-xs font-semibold text-accent">{b.no}</span>
                <h2 className="mt-2 text-lg font-medium leading-snug text-ink">{b.title}</h2>
                <p className="mt-3 mb-4 text-xs leading-relaxed text-ink-muted sm:text-sm">
                  {b.body}
                </p>
                <p className="mt-auto border-t border-canvas-border pt-3 text-xs font-medium leading-relaxed text-accent">
                  {b.value}
                </p>
              </div>
            ))}
          </div>

          {/* 先看替你算：算账视频 → 再亲手算 */}
          <div className="mt-20">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
              <div>
                <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
                  先看我们算
                </span>
                <h2 className="mt-2 text-2xl font-semibold text-ink">50 秒，替你把账算一遍。</h2>
              </div>
              <p className="max-w-md text-xs leading-relaxed text-ink-muted sm:text-sm">
                按美妆行的常例代入，两笔账当面算完、口径摊开。
                你的店不同——下面的测算器，换你的数字再算一遍。
              </p>
            </div>
            <RoiVideo />
          </div>

          {/* 测算器 */}
          <div className="mt-16">
            <RoiCalculator />
          </div>

          {/* 口径说明：账是怎么算的 */}
          <details className="group mt-8 rounded-xl border border-canvas-border bg-canvas-card">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-5 transition-colors hover:bg-canvas-deep/60 [&::-webkit-details-marker]:hidden">
              <span className="flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-accent-tint px-3 py-1 text-xs font-medium text-accent">
                  7 条口径
                </span>
                <span className="text-sm font-medium text-ink">这套账是怎么算的</span>
              </span>
              <span
                aria-hidden
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-canvas-border text-sm text-ink-muted transition-all group-open:rotate-45 group-open:border-accent group-open:text-accent"
              >
                ＋
              </span>
            </summary>
            <div className="border-t border-canvas-border px-6 py-5 sm:px-8">
              <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm leading-relaxed text-ink-muted">
                <li>
                  用后所需客服 = 咨询量 × 40% ÷
                  1500。假设十次咨询里六次是查订单、问用法这类标准问题，AI 直接承接；1500
                  是一个熟练客服每月（约 22
                  个工作日）能接的会话数。你的问题构成不同，可自行心算调整。
                </li>
                <li>
                  精简人数封顶「在编 −
                  1」——账算得再省，也要留人处理复杂问题与售后。现状人数以你在编数为准，我们不替你反推。
                </li>
                <li>
                  唤醒率的意思是：每 100
                  个老客里，几位因为「在对的时候被问了一句」而多下一次单。默认取最低的保守档 1%。
                </li>
                <li>
                  行业预设（美妆 / 母婴 / 服装 /
                  零食）取该行业腰部店铺的典型经营参数，只是帮你省去逐项拖动——你的店不同，改滑杆即可。
                </li>
                <li>
                  算式不分行业：标准问题占比、人均接待量、唤醒率三处假设刻意全局统一，不因行业调整——账算得诚实，比算得好看重要。
                </li>
                <li>
                  我们不把「省下的钱」和「多赚的钱」加在一起——它们不是一回事；回捞的金额是营业额，不是利润。
                </li>
                <li>等有了真实客户，我们再回来更新这一页。</li>
              </ol>
            </div>
          </details>
        </div>

        <CtaSection />
      </main>
      <Footer />
    </>
  );
}
