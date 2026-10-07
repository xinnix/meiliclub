import { ThumbUp, BadgeCard, MenuBook, DoorOpen, PersonCheck, LockClock } from '@/components/icons';
import Reveal from '@/components/Reveal';

const OLD_METRICS = ['加粉率', '群发打开率', '优惠券核销率', '单次粗暴 GMV'];

const NEW_METRICS = [
  { name: '记忆完整度', gloss: '对顾客的了解是否随时间愈发丰厚' },
  { name: '意图识别准确率', gloss: '是否在对的时机，听懂那句未尽之言' },
  { name: '主动服务采纳率', gloss: '给出的方案，顾客是否真心接受' },
  { name: '授权续期率', gloss: '用户是否愿意继续让你记住他' },
  { name: '信任 NPS', gloss: '关系在变深，还是在被暗中消耗' },
  { name: 'LTV / CAC', gloss: '这段关系在商业上是否良性长存' },
  { name: '退货率与投诉率', gloss: '买错的减少，是理解加深最直接的证明' },
];

const COMMITMENTS = [
  {
    icon: ThumbUp,
    title: '会话双告知，授权透明',
    desc: '每一条记忆都筑立在明确授权之上，90 天续期保持鲜活。',
  },
  {
    icon: BadgeCard,
    title: '数据主权在企业',
    desc: '企微是触点和通道，不是大脑；数据存于企业自有后台。',
  },
  {
    icon: MenuBook,
    title: '记忆可查、可改、可删',
    desc: 'AI 铭记了什么，顾客随时可见，指尖轻点即可修正。',
  },
  {
    icon: DoorOpen,
    title: '何时被联系，用户说了算',
    desc: '授权随时撤回，记忆随时抹净，不设任何挽留机关。',
  },
  {
    icon: PersonCheck,
    title: '发送必由真人确认',
    desc: '每一条到达顾客的消息，都经过真实顾问的人心把关。',
  },
];

export default function AssuranceSection() {
  return (
    <section id="boundaries" className="border-t border-canvas-border bg-canvas-deep py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <Reveal className="mb-14 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-accent">
            05 / 衡量与边界
          </span>
          <h2 className="mt-2 mb-4 text-3xl font-semibold text-ink sm:text-4xl">
            换一把尺子，守一条底线。
          </h2>
          <p className="text-base leading-relaxed text-ink-muted">
            旧的标尺只贪恋打扰的频次；新的度量关切关系的质量，而能力越强，边界越须清澈。
          </p>
        </Reveal>

        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
          {/* 左：度量之尺 */}
          <Reveal className="flex flex-col">
            <div className="mb-5 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
              <span className="font-mono text-[11px] uppercase tracking-wider">渐行渐远</span>
              {OLD_METRICS.map((m) => (
                <span key={m} className="rounded bg-white px-2 py-0.5 line-through">
                  {m}
                </span>
              ))}
            </div>
            <ul className="flex flex-col">
              {NEW_METRICS.map((m, i) => (
                <li
                  key={m.name}
                  className="flex items-baseline gap-4 border-b border-canvas-border/60 py-3 last:border-0"
                >
                  <span className="font-mono text-xs font-semibold text-accent">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="w-36 shrink-0 text-sm font-medium text-ink">{m.name}</span>
                  <span className="text-xs leading-relaxed text-ink-muted sm:text-sm">
                    {m.gloss}
                  </span>
                </li>
              ))}
            </ul>
          </Reveal>

          {/* 右：边界与克制 */}
          <Reveal stagger className="flex flex-col gap-3">
            {COMMITMENTS.map((c) => (
              <div
                key={c.title}
                className="flex items-start gap-4 rounded-xl border border-canvas-border bg-canvas-card p-5"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-tint text-accent">
                  <c.icon className="h-[18px] w-[18px]" />
                </div>
                <div>
                  <h3 className="text-sm font-medium text-ink">{c.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">{c.desc}</p>
                </div>
              </div>
            ))}
          </Reveal>
        </div>

        {/* 誓约横条 */}
        <Reveal className="mt-12 flex flex-col items-start justify-between gap-4 rounded-2xl bg-ink p-7 text-canvas shadow-card sm:flex-row sm:items-center sm:p-8">
          <div className="flex items-center gap-3">
            <LockClock className="h-5 w-5 shrink-0 text-canvas/80" />
            <p className="text-lg font-light leading-snug sm:text-xl">
              「没有授权，就没有长期记忆；没有长期记忆，就没有真正的私域。」
            </p>
          </div>
          <span className="shrink-0 font-mono text-[11px] uppercase tracking-widest text-canvas/70">
            我们不做更高效的骚扰
          </span>
        </Reveal>
      </div>
    </section>
  );
}
