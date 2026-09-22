'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import { useWechatKf } from '@/hooks/useWechatKf';
import { ChatBubble, HandRaised, BookOpen, ArrowRight } from '@/components/icons';

const PILLARS = [
  { icon: ChatBubble, tone: 'text-olive', label: '微信客服 · 7×24 即刻真诚接待' },
  { icon: HandRaised, tone: 'text-terracotta', label: '企微侧边栏 · 销售顾问终身裁量权' },
  { icon: BookOpen, tone: 'text-ochre', label: '会员积分账本与意图留痕' },
];

export default function HeroSection() {
  const { inWechat, openKf } = useWechatKf();

  return (
    <section className="bg-grain relative overflow-hidden pb-24 pt-16 lg:pb-36 lg:pt-24">
      {/* 有机暖色氛围 */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-32 left-1/4 h-[500px] w-[500px] rounded-full bg-terracotta/5 blur-[120px]" />
        <div className="absolute right-10 top-1/2 h-[450px] w-[450px] rounded-full bg-olive/5 blur-[140px]" />
      </div>

      <div className="relative z-10 mx-auto max-w-7xl px-6 lg:px-12">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-14">
          {/* 诗性主张 */}
          <div className="flex flex-col items-start lg:col-span-7">
            <div className="mb-8 inline-flex items-center gap-2.5 rounded-full border border-parchment-border bg-parchment-deep px-4 py-1.5">
              <span className="h-2 w-2 rounded-full bg-terracotta" />
              <span className="font-serif text-xs tracking-wider text-espresso-soft">
                静水深流 · 面向商家的有度私域
              </span>
            </div>

            <h1 className="mb-8 font-serif text-4xl font-normal leading-[1.25] tracking-tight text-espresso sm:text-5xl lg:text-[58px]">
              慢下来，
              <br />
              <span className="font-light text-terracotta">去真正理解</span>
              一个人。
            </h1>

            <p className="mb-6 max-w-xl font-serif text-base font-normal leading-relaxed text-espresso-soft sm:text-lg">
              千面策 wesale 是面向品牌与私域商家的 AI 原生经营系统。
              <br className="hidden sm:inline" />
              在顾客的庄严授权下，让每一次触达，都如故人来访——
              <strong className="font-medium text-espresso">理解在前，交易在后。</strong>
            </p>

            <blockquote className="mb-10 border-l-2 border-terracotta/60 pl-4 text-sm text-espresso-muted sm:text-base">
              「理解够深、时机对了，交易自然发生，并沉淀为下一段关系的坦然开始。」
            </blockquote>

            <div className="mb-12 flex w-full flex-wrap items-center gap-4 sm:w-auto">
              <a
                href="#matrix"
                className="shadow-editorial inline-flex items-center gap-2 rounded-full bg-espresso px-7 py-3.5 text-sm font-medium tracking-wide text-parchment transition-all hover:bg-olive"
              >
                <span>步入产品原境</span>
                <ArrowRight className="h-4 w-4" />
              </a>
              <a
                href="#shift"
                className="inline-flex items-center gap-2 rounded-full border border-parchment-border bg-parchment-card px-6 py-3.5 text-sm font-medium text-espresso-soft transition-all hover:border-espresso-muted"
              >
                <span>品阅范式演变</span>
              </a>
            </div>

            {/* 温情基石刻印 */}
            <div className="flex w-full flex-col gap-3 border-t border-parchment-border pt-8">
              <span className="font-mono text-[11px] uppercase tracking-widest text-espresso-muted">
                静心构建的温情基石
              </span>
              <div className="flex flex-wrap items-center gap-3 text-xs text-espresso-soft">
                {PILLARS.map(({ icon: Icon, tone, label }) => (
                  <span
                    key={label}
                    className="inline-flex items-center gap-1.5 rounded-full border border-parchment-border bg-parchment-deep px-3 py-1"
                  >
                    <Icon className={`h-3.5 w-3.5 ${tone}`} />
                    {label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* 体验入口：倾听的入口 */}
          <div id="experience" className="flex justify-center lg:col-span-5 lg:justify-end">
            <div className="w-full max-w-md">
              <QrExperienceCard inWechat={inWechat} onOpen={openKf} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
