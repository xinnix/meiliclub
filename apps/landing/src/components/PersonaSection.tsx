import Reveal from '@/components/Reveal';

/** 01 三个角度，看懂如故：顶部三角度 slogan（不做代际对比，对比只在底部两栏）+ 三角色卡 + 四核一脑收束条 */
const PERSONAS = [
  {
    role: '顾客 · 她',
    claim: '每一次询问，都被准确接住。',
    body: '深夜的成分咨询，AI 秒回，答得有据——只按商家的知识库回答；解决不了的，稳稳转给真人顾问。第二次再来，她的偏好、顾虑、周期都还在——像回到一家认识她的店。',
    past: '询问落在无人认领的会话里，第二天才等到一句「亲，在的」。',
  },
  {
    role: '销售 · 他',
    claim: '每一位顾客，他都叫得出名字。',
    body: '掀开企微侧边栏，偏好、顾虑、周期、承诺一眼到底；三套话术已经备好——发不发，由他确认。',
    past: '八千个好友，叫得出名字的不到二十个。',
  },
  {
    role: '经营者 · 你',
    claim: '任意一笔生意，问一句就清楚。',
    body: '不必翻面板、不等周报——像问老搭档一样开口：「这周谁反复问却没下单？」答案从意图流、订单与记忆里来，长在你自己的后台。',
    past: '数据散在平台、企微、订单里，看懂生意要等周会。',
  },
];

export default function PersonaSection() {
  return (
    <section id="personas" className="py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-14 max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            01 / 三个角度，看懂如故
          </span>
          <h2 className="mt-2 mb-4 text-3xl font-semibold leading-snug text-ink sm:text-4xl">
            <span className="whitespace-nowrap">询问有回音，</span>
            <span className="whitespace-nowrap">关系有记忆，</span>
            <span className="whitespace-nowrap">生意有答案。</span>
          </h2>
          <p className="text-base leading-relaxed text-ink-muted">店开起来之后的事，交给如故。</p>
        </Reveal>

        {/* 三张角色卡 */}
        <Reveal stagger className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {PERSONAS.map((p) => (
            <div
              key={p.role}
              className="flex flex-col rounded-xl border border-canvas-border bg-canvas-card p-7 shadow-card transition-all hover:border-accent/40"
            >
              <span className="self-start rounded-full border border-accent/20 bg-accent/5 px-3 py-1 font-mono text-xs tracking-wider text-accent">
                {p.role}
              </span>
              <h3 className="mt-4 text-xl font-medium leading-snug text-ink">{p.claim}</h3>
              <p className="mt-3 mb-6 text-sm leading-relaxed text-ink-muted">{p.body}</p>
              <p className="mt-auto flex min-h-[3.5rem] items-start gap-2 border-t border-canvas-border pt-4 text-xs leading-relaxed text-ink-muted">
                <span className="shrink-0 rounded-full bg-canvas-deep px-2.5 py-0.5 font-mono text-[11px] tracking-wider">
                  过去
                </span>
                <span>{p.past}</span>
              </p>
            </div>
          ))}
        </Reveal>

        {/* 四核一脑收束条：四个画面服务同一位顾客、同一份记忆 */}
        <Reveal className="mt-6">
          <div className="rounded-2xl border border-accent/20 bg-canvas-card px-7 py-6 text-center shadow-card sm:px-10">
            <p className="text-sm leading-relaxed text-ink-soft sm:text-base">
              三个角度，是同一位顾客：客服接住她，副驾认识她，服务台记住她，问数看清她——
              <strong className="font-medium text-ink">四个画面，同一份记忆</strong>。
            </p>
            <p className="mt-2 text-sm font-medium text-accent sm:text-base">
              AI 负责记忆与判断，人负责确认与裁量。
            </p>
          </div>
        </Reveal>

        {/* 代际两栏：上一代开店工具 vs 这一代运营系统 */}
        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
          <Reveal className="rounded-2xl border border-dashed border-ink/15 bg-canvas p-6 sm:p-7">
            <span className="font-mono text-xs uppercase tracking-widest text-ink-muted">
              上一代 · 开店工具
            </span>
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">
              商城 SaaS
              把店铺、支付、优惠券搬进微信——工具完备，但驱动它的是人：配活动、群发、手动打标签。
            </p>
          </Reveal>
          <Reveal className="rounded-2xl border border-accent/25 bg-canvas-card p-6 shadow-card sm:p-7">
            <span className="font-mono text-xs uppercase tracking-widest text-accent">
              这一代 · 运营系统
            </span>
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">
              如故把记忆、意图、Agent 调度装进后台——AI 找时机，人做确认；生意怎样，问一句就知道。
            </p>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
