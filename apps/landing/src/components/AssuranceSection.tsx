import { ThumbUp, BadgeCard, MenuBook, DoorOpen, PersonCheck, LockClock } from '@/components/icons';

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
    <section id="boundaries" className="border-t border-parchment-border bg-parchment-deep py-24">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <div className="mb-14 max-w-2xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
            05 / 衡量与边界
          </span>
          <h2 className="mt-2 mb-4 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-4xl">
            换一把尺子，守一条底线。
          </h2>
          <p className="font-serif text-base leading-relaxed text-espresso-muted">
            旧的标尺只贪恋打扰的频次；新的度量关切关系的质量，而能力越强，边界越须清澈。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
          {/* 左：度量之尺 */}
          <div className="flex flex-col">
            <div className="mb-5 flex flex-wrap items-center gap-2 font-serif text-xs text-espresso-muted">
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
                  className="flex items-baseline gap-4 border-b border-parchment-border/60 py-3 last:border-0"
                >
                  <span className="font-mono text-xs font-semibold text-olive">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="w-36 shrink-0 font-serif text-sm font-medium text-espresso">
                    {m.name}
                  </span>
                  <span className="text-xs leading-relaxed text-espresso-muted sm:text-sm">
                    {m.gloss}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* 右：边界与克制 */}
          <div className="flex flex-col gap-3">
            {COMMITMENTS.map((c) => (
              <div
                key={c.title}
                className="flex items-start gap-4 rounded-pebble-sm border border-parchment-border bg-parchment-card p-5"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-olive-tint text-olive">
                  <c.icon className="h-[18px] w-[18px]" />
                </div>
                <div>
                  <h3 className="font-serif text-sm font-medium text-espresso">{c.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-espresso-muted">{c.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 誓约横条 */}
        <div className="mt-12 flex flex-col items-start justify-between gap-4 rounded-pebble bg-olive p-7 text-parchment shadow-editorial sm:flex-row sm:items-center sm:p-8">
          <div className="flex items-center gap-3">
            <LockClock className="h-5 w-5 shrink-0 text-parchment/80" />
            <p className="font-serif text-lg font-light leading-snug sm:text-xl">
              「没有授权，就没有长期记忆；没有长期记忆，就没有真正的私域。」
            </p>
          </div>
          <span className="shrink-0 font-mono text-[11px] uppercase tracking-widest text-parchment/70">
            我们不做更高效的骚扰
          </span>
        </div>
      </div>
    </section>
  );
}
