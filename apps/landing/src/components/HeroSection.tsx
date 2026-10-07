'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import IntroVideoButton from '@/components/IntroVideoButton';
import { useWechatKf } from '@/hooks/useWechatKf';
import { HandRaised, BookOpen, ClockAnalog, ArrowRight, Receipt } from '@/components/icons';

const BADGES = [
  { icon: BookOpen, tone: 'text-accent', label: '记得住客户' },
  { icon: ClockAnalog, tone: 'text-accent', label: '抓得住时机' },
  { icon: HandRaised, tone: 'text-accent', label: '服务赢复购' },
];

export default function HeroSection() {
  const { inWechat, openKf } = useWechatKf();

  return (
    <section className="bg-grain relative overflow-hidden pb-24 pt-16 lg:pb-36 lg:pt-24">
      {/* 蓝色氛围光 */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-32 left-1/4 h-[500px] w-[500px] rounded-full bg-accent/5 blur-[120px]" />
        <div className="absolute right-10 top-1/2 h-[450px] w-[450px] rounded-full bg-accent/5 blur-[140px]" />
      </div>

      <div className="relative z-10 mx-auto max-w-7xl px-6 lg:px-12">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-14">
          {/* 主张 */}
          <div className="flex flex-col items-start lg:col-span-7">
            <p className="mb-5 font-mono text-xs tracking-[0.3em] text-accent">
              AI 原生私域运营系统
            </p>

            <h1 className="mb-8 text-4xl font-semibold leading-[1.25] text-ink sm:text-5xl lg:text-[58px]">
              理解在前，
              <br />
              <span className="text-accent">交易在后。</span>
            </h1>

            {/* 两类客户的对号入座 */}
            <p className="mb-6 max-w-xl border-l-2 border-dashed border-ink/20 pl-4 text-sm leading-relaxed text-ink-muted sm:text-base">
              在抖音、小红书，客户买完就走，每一单都要重新买流量；
              <br />
              在微信里，好友加了一堆，能做的只有群发和优惠券。
            </p>

            <p className="mb-5 max-w-xl text-xl font-medium leading-relaxed text-ink sm:text-2xl">
              把一次性的流量，沉淀为一段会生长的关系——
            </p>

            <p className="mb-8 max-w-xl text-base font-normal leading-relaxed text-ink-soft sm:text-lg">
              <strong className="font-medium text-ink">复购不靠优惠</strong>
              ，靠记得和理解每一位客户的偏好、顾虑、周期与承诺，
              <br />
              在对的时机递上用心的服务与成交。
            </p>

            {/* 价值三徽章 */}
            <div className="mb-8 flex flex-wrap items-center gap-3">
              {BADGES.map(({ icon: Icon, tone, label }) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-1.5 rounded-full border border-canvas-border bg-canvas-deep px-4 py-1.5 text-[13px] text-ink-soft"
                >
                  <Icon className={`h-4 w-4 ${tone}`} />
                  {label}
                </span>
              ))}
            </div>

            <div className="flex w-full flex-wrap items-center gap-4 sm:w-auto">
              <a
                href="/solutions"
                className="shadow-card inline-flex items-center gap-2 rounded-full bg-accent px-7 py-3.5 text-sm font-medium tracking-wide text-canvas transition-all hover:bg-accent-light"
              >
                <span>查看行业案例</span>
                <ArrowRight className="h-4 w-4" />
              </a>
              <a
                href="/benefits"
                className="inline-flex items-center gap-2 rounded-full border border-ink/20 px-7 py-3.5 text-sm font-medium tracking-wide text-ink-soft transition-all hover:border-accent hover:text-accent"
              >
                <Receipt className="h-4 w-4" />
                <span>算一笔自己的账</span>
              </a>
            </div>

            {/* 视频入口：轻量一行，点击弹出全屏播放 */}
            <IntroVideoButton />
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
