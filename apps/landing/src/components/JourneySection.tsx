import Reveal from '@/components/Reveal';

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
        <Reveal className="mb-14 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            05 / 运营全程
          </span>
          <h2 className="mt-2 mb-4 text-3xl font-semibold text-ink sm:text-4xl">
            六个环节，贯穿关系的一生。
          </h2>
          <p className="text-base leading-relaxed text-ink-soft">
            引入的核心不是发积分，是拿到授权和初始上下文。
          </p>
        </Reveal>

        {/* 六环节 stepper */}
        <Reveal
          stagger
          as="ol"
          className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-6"
        >
          {STEPS.map((s, i) => (
            <li key={s.title} className="border-t-2 border-accent/30 pt-4">
              <span className="font-mono text-xs font-semibold text-accent">
                {String(i + 1).padStart(2, '0')}
              </span>
              <h3 className="mt-1 text-base font-medium text-ink">{s.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{s.body}</p>
            </li>
          ))}
        </Reveal>

        {/* 二级展开：行业场景 */}
        <Reveal>
          <details
            id="scenario"
            className="group mt-12 rounded-xl border border-canvas-border bg-canvas-card"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-5 transition-colors hover:bg-canvas-deep/60 [&::-webkit-details-marker]:hidden">
              <span className="flex flex-wrap items-center gap-3">
                <span className="rounded-full bg-accent-tint px-3 py-1 text-xs font-medium text-accent">
                  5 个场景示例
                </span>
                <span className="text-sm font-medium text-ink">以化妆品行业为例</span>
                <span className="text-xs font-normal text-ink-muted">
                  母婴、健康、健身、高客单耐消同理
                </span>
              </span>
              <span
                aria-hidden
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-canvas-border text-sm text-ink-muted transition-all group-open:rotate-45 group-open:border-accent group-open:text-accent"
              >
                ＋
              </span>
            </summary>
            <div className="grid grid-cols-1 gap-4 border-t border-canvas-border p-6 md:grid-cols-2 lg:grid-cols-3">
              {SCENARIOS.map((s) => (
                <div
                  key={s.tag}
                  className="rounded-xl border border-canvas-border bg-canvas-deep p-5"
                >
                  <span className="rounded-full bg-accent-tint px-3 py-1 text-xs font-medium text-accent">
                    {s.tag}
                  </span>
                  <p className="mt-3 text-sm leading-relaxed text-ink-soft">{s.flow}</p>
                </div>
              ))}
              <div className="rounded-xl border border-signal/20 bg-signal-soft p-5">
                <span className="rounded-full bg-white px-3 py-1 text-xs font-medium text-signal">
                  效果
                </span>
                <p className="mt-3 text-sm leading-relaxed text-ink-soft">
                  降低买错率、退货率、投诉率；提升复购率、客单价、信任 NPS。
                </p>
              </div>
            </div>
            <a
              href="/solutions"
              className="flex items-center justify-between border-t border-canvas-border px-6 py-4 text-sm font-medium text-accent transition-colors hover:bg-canvas-deep hover:text-accent"
            >
              <span>看完整的 8 个化妆品场景：老私域怎么做 → 新系统怎么做 → 核心差异</span>
              <span aria-hidden>→</span>
            </a>
          </details>
        </Reveal>
      </div>
    </section>
  );
}
