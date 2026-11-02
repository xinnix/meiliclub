import Reveal from '@/components/Reveal';

const HIGHLIGHTS = [
  {
    no: '01',
    title: 'OneID 全域身份归一',
    body: '打通抖音订单、小程序、企微、会员、售后——同一个身份在各端自由流动。',
    value: '同一个人，不再散落在五个系统里。',
  },
  {
    no: '02',
    title: '实时意图流引擎',
    body: '行为、对话、交易、售后统一成事件流，实时刻画「他现在想什么、犹豫什么」。',
    value: '不是看标签，而是看当下的意图。',
  },
  {
    no: '03',
    title: '用户长期记忆库',
    body: '肤质、过敏史、预算、色号、周期、历史承诺——可调用的上下文，而非一堆标签。',
    value: '顾问打开客户，看到的是关系摘要。',
  },
  {
    no: '04',
    title: '智能副驾',
    body: 'AI 像副驾一样坐在顾问手边：企微侧边栏上下文卡、话术生成、时机建议、异议处理，全程人工确认发出。',
    value: '让一线从「发券的人」变成「被信任的顾问」。',
  },
  {
    no: '05',
    title: '多 Agent 协同',
    body: '洞察、内容、触达、销售、客服、合规各司其职，各 Agent 在边界内自主执行。',
    value: '人负责目标、边界、异常；Agent 负责记忆、判断、执行。',
  },
  {
    no: '06',
    title: '事件驱动服务与复购',
    body: '复购周期、换季、加购未付、售后风险、会员节点自动触发服务建议。',
    value: '从「该发券了」变成「她可能需要帮助了」。',
  },
  {
    no: '07',
    title: '全生命周期状态机',
    body: '陌生 → 已连接 → 已授权 → 首购 → 活跃复购 → 沉默 → 流失 → 推荐者。',
    value: '不按时间群发，按状态和事件驱动。',
  },
  {
    no: '08',
    title: '授权、合规与数据主权',
    body: '双告知、可续期、可撤回，数据存于企业自有后台。',
    value: '数据在你的后台，不在平台手里。',
  },
];

export default function HighlightsSection() {
  return (
    <section id="highlights" className="border-y border-canvas-border bg-canvas-deep py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-16 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            04 / 核心亮点
          </span>
          <h2 className="mt-2 mb-4 text-3xl font-semibold text-ink sm:text-4xl">
            八个能力，构成一台操作系统。
          </h2>
          <p className="text-base leading-relaxed text-ink-soft">
            每一个亮点都回答同一个问题：如何让关系成为资产。
          </p>
        </Reveal>

        <Reveal stagger className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {HIGHLIGHTS.map((h) => (
            <div
              key={h.no}
              className={`flex flex-col rounded-xl p-6 shadow-card transition-all ${h.no === '04' ? 'bg-ink text-canvas' : 'border border-canvas-border bg-canvas-card hover:border-accent/40'}`}
            >
              <span
                className={`font-mono text-xs font-semibold ${h.no === '04' ? 'text-canvas/60' : 'text-accent'}`}
              >
                {h.no}
              </span>
              <h3
                className={`mt-2 text-lg font-medium leading-snug ${h.no === '04' ? 'text-canvas' : 'text-ink'}`}
              >
                {h.title}
              </h3>
              <p
                className={`mt-3 mb-4 text-xs leading-relaxed sm:text-sm ${h.no === '04' ? 'text-canvas/70' : 'text-ink-soft'}`}
              >
                {h.body}
              </p>
              <p
                className={`mt-auto border-t pt-3 text-xs font-medium leading-relaxed ${h.no === '04' ? 'border-white/20 text-canvas' : 'border-canvas-border text-accent'}`}
              >
                {h.value}
              </p>
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  );
}
