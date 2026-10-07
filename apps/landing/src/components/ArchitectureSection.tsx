import { BookOpen, ChatBubble, Receipt, ArrowRight } from '@/components/icons';
import ProductShowcase from '@/components/ProductShowcase';
import Reveal from '@/components/Reveal';

const ENDS = [
  {
    icon: BookOpen,
    tone: 'bg-accent-tint text-accent',
    role: '小程序',
    title: '意图流第一入口 + 服务界面',
    points: ['浏览、搜索、加购、试妆', '售后、会员、预约顾问', '支付与履约的轻盈闭环'],
  },
  {
    icon: ChatBubble,
    tone: 'bg-accent-tint text-accent',
    role: '企微',
    title: '关系沉淀 + 对话补充 + 触达出口',
    points: ['一对一顾问优先，群做广场', '会话存档回流后台', '销售 Copilot 的工作现场'],
  },
  {
    icon: Receipt,
    tone: 'bg-accent-tint text-accent',
    role: '后台',
    title: '意图流处理中心',
    points: ['OneID · 事件流 · 记忆库', 'Agent 编排 · 授权管理', '数据主权在企业自有后台'],
  },
];

const MIDDLEWARE = ['OneID', '事件流', '记忆库', 'Agent 编排', '授权管理'];

export default function ArchitectureSection() {
  return (
    <section id="architecture" className="border-y border-canvas-border bg-canvas-deep py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-16 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            02 / 系统架构
          </span>
          <h2 className="mt-2 mb-4 text-3xl font-semibold text-ink sm:text-4xl">
            三端一体，中间层把它们变成系统。
          </h2>
          <p className="text-base leading-relaxed text-ink-muted">
            没有中间层，三块只是工具；有了中间层，才是系统。
          </p>
        </Reveal>

        <Reveal stagger className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {ENDS.map((e) => (
            <div
              key={e.role}
              className="flex flex-col rounded-2xl border border-canvas-border bg-canvas-card p-8 shadow-card"
            >
              <div className="mb-5 flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-full ${e.tone}`}
                >
                  <e.icon className="h-5 w-5" />
                </div>
                <h3 className="text-xl font-medium text-ink">{e.role}</h3>
              </div>
              <p className="mb-5 text-sm font-medium leading-relaxed text-accent">{e.title}</p>
              <ul className="flex flex-col gap-2.5 border-t border-canvas-border pt-5">
                {e.points.map((pt) => (
                  <li key={pt} className="flex items-start gap-2 text-sm text-ink-soft">
                    <span aria-hidden className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent" />
                    {pt}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Reveal>

        {/* 中间层 */}
        <Reveal className="mt-6 rounded-2xl bg-ink p-8 text-canvas shadow-card sm:p-10">
          <div className="flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
            <div>
              <span className="mb-2 block font-mono text-xs uppercase tracking-widest text-canvas/70">
                Agent 中间层
              </span>
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs sm:text-sm">
                {MIDDLEWARE.map((m, i) => (
                  <span key={m} className="flex items-center gap-2">
                    {i > 0 && (
                      <span aria-hidden className="text-canvas/50">
                        ·
                      </span>
                    )}
                    <span className="rounded-lg bg-canvas/10 px-3 py-1.5">{m}</span>
                  </span>
                ))}
              </div>
            </div>
            <p className="max-w-sm text-sm leading-relaxed text-canvas/90 sm:text-base">
              把三端串成一个系统——记忆在端与端之间流动，服务在合适的时机发生。
            </p>
          </div>
        </Reveal>

        {/* 架构一句话 */}
        <Reveal className="mt-10">
          <p className="flex flex-wrap items-center justify-center gap-2 text-center text-lg text-ink sm:text-xl">
            小程序抓意图，企微做关系，后台建记忆
            <ArrowRight className="h-5 w-5 text-accent" />
            <span className="font-medium text-accent">Agent 驱动服务。</span>
          </p>
        </Reveal>

        {/* 产品实景（整体介绍视频 + Tab 切换三个模块） */}
        <div className="mt-16 border-t border-canvas-border pt-14">
          <Reveal>
            <div className="mb-2 flex items-baseline gap-3">
              <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
                实景
              </span>
              <h3 className="text-2xl font-semibold text-ink">从一次温和咨询，到一段长久陪伴。</h3>
            </div>
            <p className="mb-6 text-sm leading-relaxed text-ink-muted sm:text-base">
              先用 80
              秒看一遍系统全貌，再切换查看三个模块如何协同——它们守护着同一个温存的顾客记忆档案。
            </p>
          </Reveal>

          {/* 整体介绍视频 */}
          <Reveal>
            <figure className="overflow-hidden rounded-2xl border border-canvas-border bg-canvas-card shadow-card">
              <video
                controls
                preload="metadata"
                playsInline
                src="/videos/remo-intro.mp4"
                className="aspect-video w-full"
              />
              <figcaption className="flex items-center justify-between gap-4 border-t border-canvas-border px-6 py-3.5">
                <span className="font-mono text-xs tracking-widest text-ink-muted">
                  如故 Remo · 系统整体介绍
                </span>
                <span className="font-mono text-xs text-ink-muted">80 秒</span>
              </figcaption>
            </figure>
          </Reveal>

          <Reveal className="mt-12">
            <ProductShowcase />
          </Reveal>
        </div>
      </div>
    </section>
  );
}
