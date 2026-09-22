const STEPS = [
  { title: '引入连接', body: '抖音订单、包裹卡、门店、直播——领积分 + 绑定 + 授权' },
  { title: '授权建档', body: 'OneID 归一，初始上下文入库，记忆库随之建立' },
  { title: '首触激活', body: '欢迎语、使用指导、个性化内容、首单激励' },
  { title: '顾问服务', body: 'Agent 处理标准咨询，人处理高价值异议' },
  { title: '复购经营', body: '消耗周期、场景变化、行为信号触发服务' },
  { title: '召回推荐', body: '沉默预警、低打扰召回、KOC 培育、老客推荐' },
];

const SCENARIOS = [
  { tag: '成分顾虑', flow: '搜「敏感肌」「孕妇可用」→ Agent 调取过敏史 → 顾问式回应' },
  { tag: '色号犹豫', flow: '反复切换色号 / AR 试妆未加购 → 色号匹配辅助，给出试色建议' },
  { tag: '复购临近', flow: '精华 / 面霜 / 防晒周期将至 → 先问使用情况，再给补货建议' },
  { tag: '售后预警', flow: '提到「过敏」「刺痛」→ 人工优先接入，Agent 同步完整上下文' },
  { tag: 'KOC 培育', flow: '高质量反馈 → 邀请试用新品 → 鼓励小红书真实分享' },
];

export default function JourneySection() {
  return (
    <section id="workflow" className="py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <div className="mb-14 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
            04 / 运营全程
          </span>
          <h2 className="mt-2 mb-4 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-4xl">
            六个环节，贯穿关系的一生。
          </h2>
          <p className="text-base leading-relaxed text-espresso-muted">
            引入的核心不是发积分，是拿到授权和初始上下文。
          </p>
        </div>

        {/* 六环节 stepper */}
        <ol className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-6">
          {STEPS.map((s, i) => (
            <li key={s.title} className="border-t-2 border-olive/30 pt-4">
              <span className="font-mono text-xs font-semibold text-olive">
                {String(i + 1).padStart(2, '0')}
              </span>
              <h3 className="mt-1 font-serif text-base font-medium text-espresso">{s.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-espresso-muted">{s.body}</p>
            </li>
          ))}
        </ol>

        {/* 二级展开：行业场景 */}
        <details
          id="scenario"
          className="group mt-12 rounded-pebble-sm border border-parchment-border bg-parchment-card"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between px-6 py-4 font-serif text-sm font-medium text-espresso [&::-webkit-details-marker]:hidden">
            <span>
              展开：以化妆品行业为例
              <span className="ml-3 font-sans text-xs font-normal text-espresso-muted">
                母婴、健康、健身、高客单耐消同理
              </span>
            </span>
            <span
              aria-hidden
              className="font-mono text-xs text-espresso-muted transition-transform group-open:rotate-45"
            >
              ＋
            </span>
          </summary>
          <div className="grid grid-cols-1 gap-4 border-t border-parchment-border p-6 md:grid-cols-2 lg:grid-cols-3">
            {SCENARIOS.map((s) => (
              <div
                key={s.tag}
                className="rounded-pebble-sm border border-parchment-border bg-parchment-deep p-5"
              >
                <span className="rounded-full bg-olive-tint px-3 py-1 font-serif text-xs font-medium text-olive">
                  {s.tag}
                </span>
                <p className="mt-3 font-serif text-sm leading-relaxed text-espresso-soft">
                  {s.flow}
                </p>
              </div>
            ))}
            <div className="rounded-pebble-sm border border-terracotta/20 bg-terracotta-soft p-5">
              <span className="rounded-full bg-white px-3 py-1 font-serif text-xs font-medium text-terracotta">
                效果
              </span>
              <p className="mt-3 font-serif text-sm leading-relaxed text-espresso-soft">
                降低买错率、退货率、投诉率；提升复购率、客单价、信任 NPS。
              </p>
            </div>
          </div>
          <a
            href="/solutions"
            className="flex items-center justify-between border-t border-parchment-border px-6 py-4 font-serif text-sm font-medium text-olive transition-colors hover:bg-parchment-deep hover:text-terracotta"
          >
            <span>看完整的 8 个化妆品场景：老私域怎么做 → 新系统怎么做 → 核心差异</span>
            <span aria-hidden>→</span>
          </a>
        </details>
      </div>
    </section>
  );
}
