import { BookOpen, ChatBubble, Receipt, ArrowRight } from '@/components/icons';
import ProductShowcase from '@/components/ProductShowcase';

const ENDS = [
  {
    icon: BookOpen,
    tone: 'bg-olive-tint text-olive',
    role: '小程序',
    title: '意图流第一入口 + 服务界面',
    points: ['浏览、搜索、加购、试妆', '售后、会员、预约顾问', '支付与履约的轻盈闭环'],
  },
  {
    icon: ChatBubble,
    tone: 'bg-olive-tint text-olive',
    role: '企微',
    title: '关系沉淀 + 对话补充 + 触达出口',
    points: ['一对一顾问优先，群做广场', '会话存档回流后台', '销售 Copilot 的工作现场'],
  },
  {
    icon: Receipt,
    tone: 'bg-olive-tint text-olive',
    role: '后台',
    title: '意图流处理中心',
    points: ['OneID · 事件流 · 记忆库', 'Agent 编排 · 授权管理', '数据主权在企业自有后台'],
  },
];

const MIDDLEWARE = ['OneID', '事件流', '记忆库', 'Agent 编排', '授权管理'];

export default function ArchitectureSection() {
  return (
    <section id="architecture" className="border-y border-parchment-border bg-parchment-deep py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <div className="mb-16 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
            02 / 系统架构
          </span>
          <h2 className="mt-2 mb-4 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-4xl">
            三端一体，中间层把它们变成系统。
          </h2>
          <p className="font-serif text-base leading-relaxed text-espresso-muted">
            没有中间层，三块只是工具；有了中间层，才是系统。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {ENDS.map((e) => (
            <div
              key={e.role}
              className="flex flex-col rounded-pebble border border-parchment-border bg-parchment-card p-8 shadow-editorial"
            >
              <div className="mb-5 flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-full ${e.tone}`}
                >
                  <e.icon className="h-5 w-5" />
                </div>
                <h3 className="font-serif text-xl font-medium text-espresso">{e.role}</h3>
              </div>
              <p className="mb-5 font-serif text-sm font-medium leading-relaxed text-olive">
                {e.title}
              </p>
              <ul className="flex flex-col gap-2.5 border-t border-parchment-border pt-5">
                {e.points.map((pt) => (
                  <li key={pt} className="flex items-start gap-2 text-sm text-espresso-soft">
                    <span
                      aria-hidden
                      className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-terracotta"
                    />
                    {pt}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* 中间层 */}
        <div className="mt-6 rounded-pebble border border-olive/25 bg-olive p-8 text-parchment shadow-editorial sm:p-10">
          <div className="flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
            <div>
              <span className="mb-2 block font-mono text-xs uppercase tracking-widest text-parchment/70">
                Agent 中间层
              </span>
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs sm:text-sm">
                {MIDDLEWARE.map((m, i) => (
                  <span key={m} className="flex items-center gap-2">
                    {i > 0 && (
                      <span aria-hidden className="text-parchment/50">
                        ·
                      </span>
                    )}
                    <span className="rounded-lg bg-parchment/10 px-3 py-1.5">{m}</span>
                  </span>
                ))}
              </div>
            </div>
            <p className="max-w-sm font-serif text-sm leading-relaxed text-parchment/90 sm:text-base">
              把三端串成一个系统——记忆在端与端之间流动，服务在合适的时机发生。
            </p>
          </div>
        </div>

        {/* 架构一句话 */}
        <p className="mt-10 flex flex-wrap items-center justify-center gap-2 text-center font-serif text-lg text-espresso sm:text-xl">
          小程序抓意图，企微做关系，后台建记忆
          <ArrowRight className="h-5 w-5 text-terracotta" />
          <span className="font-medium text-olive">Agent 驱动服务。</span>
        </p>

        {/* 产品实景（整体介绍视频 + Tab 切换三个模块） */}
        <div className="mt-16 border-t border-parchment-border pt-14">
          <div className="mb-2 flex items-baseline gap-3">
            <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
              实景
            </span>
            <h3 className="font-serif text-2xl font-normal tracking-tight text-espresso">
              从一次温和咨询，到一段长久陪伴。
            </h3>
          </div>
          <p className="mb-6 font-serif text-sm leading-relaxed text-espresso-muted sm:text-base">
            先用 80
            秒看一遍系统全貌，再切换查看三个模块如何协同——它们守护着同一个温存的顾客记忆档案。
          </p>

          {/* 整体介绍视频 */}
          <figure className="overflow-hidden rounded-pebble border border-parchment-border bg-parchment-card shadow-editorial">
            <video
              controls
              preload="metadata"
              playsInline
              src="/videos/remo-intro.mp4"
              className="aspect-video w-full"
            />
            <figcaption className="flex items-center justify-between gap-4 border-t border-parchment-border px-6 py-3.5">
              <span className="font-mono text-xs tracking-widest text-espresso-muted">
                如故 Remo · 系统整体介绍
              </span>
              <span className="font-mono text-xs text-espresso-muted">80 秒</span>
            </figcaption>
          </figure>

          <div className="mt-12">
            <ProductShowcase />
          </div>
        </div>
      </div>
    </section>
  );
}
