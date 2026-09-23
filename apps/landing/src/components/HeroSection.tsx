'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import { useWechatKf } from '@/hooks/useWechatKf';
import { ShieldCheck, BookOpen, ClockAnalog, ArrowRight } from '@/components/icons';

const BADGES = [
  { icon: BookOpen, tone: 'text-terracotta', label: '记得住' },
  { icon: ClockAnalog, tone: 'text-ochre', label: '抓得住' },
  { icon: ShieldCheck, tone: 'text-olive', label: '不骚扰' },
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
          {/* 主张 */}
          <div className="flex flex-col items-start lg:col-span-7">
            <p className="mb-5 font-mono text-xs tracking-[0.3em] text-olive">
              AI 原生私域运营系统
            </p>

            <h1 className="mb-8 font-serif text-4xl font-normal leading-[1.25] tracking-tight text-espresso sm:text-5xl lg:text-[58px]">
              让每个客户，
              <br />
              <span className="font-light text-terracotta">都聊得像老朋友。</span>
            </h1>

            <p className="mb-8 max-w-xl font-serif text-base font-normal leading-relaxed text-espresso-soft sm:text-lg">
              记得住细节，抓得住时机。
              <strong className="font-medium text-espresso">客户不流失，复购自然来。</strong>
            </p>

            {/* 价值三徽章 */}
            <div className="mb-8 flex flex-wrap items-center gap-3">
              {BADGES.map(({ icon: Icon, tone, label }) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-1.5 rounded-full border border-parchment-border bg-parchment-deep px-4 py-1.5 text-[13px] text-espresso-soft"
                >
                  <Icon className={`h-4 w-4 ${tone}`} />
                  {label}
                </span>
              ))}
            </div>

            <div className="flex w-full flex-wrap items-center gap-4 sm:w-auto">
              <a
                href="/solutions"
                className="shadow-editorial inline-flex items-center gap-2 rounded-full bg-espresso px-7 py-3.5 text-sm font-medium tracking-wide text-parchment transition-all hover:bg-olive"
              >
                <span>获取行业方案</span>
                <ArrowRight className="h-4 w-4" />
              </a>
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
