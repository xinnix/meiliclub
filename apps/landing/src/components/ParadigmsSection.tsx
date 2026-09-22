const PARADIGMS = [
  {
    dim: '01 / 私域本体',
    from: '从「冷冰冰的好友总数」',
    to: '到「可调用的用户上下文」',
    body: '真正的私域，是顾客愿意授权你记住他的偏好、历史、场景、禁忌、预算与生命周期。',
  },
  {
    dim: '02 / 触达逻辑',
    from: '从「机械的节日群发」',
    to: '到「事件驱动的适时关照」',
    body: '奶粉快喝完、护肤品空瓶、孩子迈入新的成长阶段——细致识别信号，提供恰当方案，优惠券退居二线。',
  },
  {
    dim: '03 / 运营对象',
    from: '从「呆板的静态标签」',
    to: '到「流动的动态意图」',
    body: '不是粗暴的「25–35 岁宝妈」，而是「她最近在审慎对比成分、担忧过敏，预算适中，三天后即将出行」。',
  },
  {
    dim: '04 / 内容与商品',
    from: '从「千人一面的单向物料」',
    to: '到「实时构筑的专属建议」',
    body: '绝非将同一张海报倾倒一万次，而是「根据你目前的处境，我真诚建议你这样选、这样用」。',
  },
  {
    dim: '05 / 组织协同',
    from: '从「枯燥机械的运营 SOP」',
    to: '到「赋能人的机智协同」',
    body: 'AI 沉稳构思方案，真人全心定夺决策。运营者的职责，从「发券的人」跃升为「信任体验的营造师」。',
  },
  {
    dim: '06 / 关系终局',
    from: '从「企业单方的 CRM」',
    to: '到「温和对等的双向服务」',
    body: '未来，顾客的个人 Agent 将造访品牌的服务空间——品牌必须预先备好被深刻理解与尊重的接口。',
  },
];

export default function ParadigmsSection() {
  return (
    <section id="philosophy" className="border-t border-parchment-border bg-parchment-deep py-28">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <div className="mb-20 max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
            03 / 精神信条
          </span>
          <h2 className="mt-2 mb-4 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-4xl">
            六个范式之变，照亮每一次抉择。
          </h2>
          <p className="font-serif text-base leading-relaxed text-espresso-muted">
            这并非浮夸的口号，而是千面策在每一行代码、每一次功能交互中所恪守的取舍之道。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
          {PARADIGMS.map((p) => (
            <div
              key={p.dim}
              className="flex flex-col justify-between rounded-pebble border border-parchment-border bg-parchment-card p-8 shadow-editorial transition-all hover:border-olive/40"
            >
              <div>
                <span className="mb-3 block font-mono text-xs font-semibold text-olive">
                  {p.dim}
                </span>
                <div className="mb-4 flex flex-col gap-1">
                  <span className="font-serif text-xs text-espresso-muted line-through">
                    {p.from}
                  </span>
                  <span className="font-serif text-lg font-medium text-espresso">{p.to}</span>
                </div>
              </div>
              <p className="border-t border-parchment-border pt-4 font-serif text-xs leading-relaxed text-espresso-soft sm:text-sm">
                {p.body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
