import { ThumbUp, BadgeCard, MenuBook, DoorOpen, PersonCheck, LockClock } from '@/components/icons';

const COMMITMENTS = [
  {
    icon: ThumbUp,
    tone: 'bg-olive-tint text-olive',
    title: '授权坦荡透明',
    desc: '每一条被记录的过往记忆，皆牢固筑立在顾客明晰、自愿的授权之上。',
  },
  {
    icon: BadgeCard,
    tone: 'bg-olive-tint text-olive',
    title: '数据归属清晰',
    desc: '谁的数据、谁能调阅、如何调用，其边界如白纸黑字般明白清澈。',
  },
  {
    icon: MenuBook,
    tone: 'bg-olive-tint text-olive',
    title: '记忆可阅、可随时修正',
    desc: 'AI 铭记了什么，顾客随时清晰可见；若是体会偏颇，指尖轻点即可修正。',
  },
  {
    icon: DoorOpen,
    tone: 'bg-terracotta-soft text-terracotta',
    title: '随心自如退出',
    desc: '授权随时可撤回，记忆随时可一键抹净，不设任何隐秘机关或挽留阻碍。',
  },
  {
    icon: PersonCheck,
    tone: 'bg-olive-tint text-olive',
    title: '发送必由真人确认',
    desc: '每一句最终到达顾客视线的消息，必须经过真实顾问的人心确认与把关。',
  },
];

export default function TrustSection() {
  return (
    <section id="boundaries" className="border-t border-parchment-border bg-parchment-deep py-28">
      <div className="mx-auto max-w-7xl px-6 lg:px-12">
        <div className="mb-20 max-w-3xl">
          <span className="font-mono text-xs font-medium uppercase tracking-widest text-terracotta">
            05 / 边界与克制
          </span>
          <h2 className="mt-2 mb-4 font-serif text-3xl font-normal tracking-tight text-espresso sm:text-4xl">
            能力越是强大，边界越须清澈。
          </h2>
          <p className="font-serif text-base leading-relaxed text-espresso-muted">
            技术当以人为本，敬畏每一次授权，捍卫每个人的安宁。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
          {COMMITMENTS.map((c) => (
            <div
              key={c.title}
              className="flex flex-col justify-between rounded-pebble border border-parchment-border bg-parchment-card p-7 shadow-editorial"
            >
              <div>
                <div
                  className={`mb-4 flex h-10 w-10 items-center justify-center rounded-full ${c.tone}`}
                >
                  <c.icon className="h-5 w-5" />
                </div>
                <h3 className="mb-2 font-serif text-lg font-medium text-espresso">{c.title}</h3>
              </div>
              <p className="font-serif text-xs leading-relaxed text-espresso-muted sm:text-sm">
                {c.desc}
              </p>
            </div>
          ))}

          {/* 第六格：所有边界条款的底色——誓约 */}
          <div className="relative flex flex-col justify-between overflow-hidden rounded-pebble bg-olive p-7 text-parchment shadow-editorial">
            <div>
              <span className="mb-3 block font-mono text-xs uppercase tracking-widest text-parchment/70">
                我们的誓约
              </span>
              <div className="font-serif text-2xl font-light leading-snug">
                「我们不做更高效的骚扰，只做更深沉的陪伴。」
              </div>
            </div>
            <div className="mt-6 flex items-center gap-2 text-xs text-parchment/80">
              <LockClock className="h-4 w-4" />
              <span>恪守企业级代码伦理合规准则</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
