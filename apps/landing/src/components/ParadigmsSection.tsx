const PARADIGMS = [
  {
    dim: '私域本体',
    from: '从「好友数」',
    to: '到「可调用的用户上下文」',
    body: '真正的私域，是用户愿意授权你记住他的偏好、历史、场景、禁忌、预算与生命周期。',
  },
  {
    dim: '触达逻辑',
    from: '从「群发促销」',
    to: '到「事件驱动服务」',
    body: '奶粉快喝完、护肤品空瓶、宝宝进入新阶段——识别信号，判断时机，给出方案。优惠券退居二线。',
  },
  {
    dim: '运营对象',
    from: '从「静态标签」',
    to: '到「动态意图流」',
    body: '不是「25–35 岁宝妈」，而是「她最近在比较成分、担心过敏，预算 300 以内，三天后要出行」。',
  },
  {
    dim: '内容与商品',
    from: '从「固定物料」',
    to: '到「实时生成的方案」',
    body: '不是同一张海报发一万遍，而是「根据你的情况，建议这样买、这样用」。',
  },
  {
    dim: '组织协同',
    from: '从「运营 SOP」',
    to: '到「人机协同」',
    body: 'AI 出方案，人做决策。运营的角色，从「发券的人」变成「Agent 体验设计师」。',
  },
  {
    dim: '关系形态',
    from: '从「企业单方 CRM」',
    to: '到「双向服务」',
    body: '未来，用户的 Agent 会来调用品牌的服务能力——品牌要准备好被理解的接口。',
  },
];

export default function ParadigmsSection() {
  return (
    <section id="paradigms" className="border-y border-gray-100 bg-gray-50/70 py-24 md:py-28">
      <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
        <p className="font-mono text-xs tracking-[0.2em] text-gray-500">03 / 理念</p>
        <h2 className="mt-4 text-3xl font-semibold tracking-tight text-gray-950 md:text-4xl">
          六个范式转变。
        </h2>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-gray-600">
          这六个判断，决定了千面策 wesale 的每一次功能取舍。
        </p>

        <div className="mt-14 grid gap-x-12 gap-y-12 md:grid-cols-2">
          {PARADIGMS.map((p, i) => (
            <div key={p.dim} className="border-t border-gray-200 pt-6">
              <p className="flex items-baseline gap-3">
                <span className="font-mono text-xs text-gray-400">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="text-sm font-medium tracking-wide text-brand-700">{p.dim}</span>
              </p>
              <p className="mt-4 text-base text-gray-500">{p.from}</p>
              <p className="mt-1 font-serif text-xl leading-snug text-gray-950 md:text-2xl">
                {p.to}
              </p>
              <p className="mt-3.5 text-sm leading-relaxed text-gray-600">{p.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
