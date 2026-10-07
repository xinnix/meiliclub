'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import IntroVideoButton from '@/components/IntroVideoButton';
import { useWechatKf } from '@/hooks/useWechatKf';
import { ArrowRight, Receipt } from '@/components/icons';

export default function HeroSection() {
  const { inWechat, openKf } = useWechatKf();

  return (
    <section className="relative flex min-h-[calc(100vh-5rem)] items-center overflow-hidden py-14 lg:py-20">
      {/* 背景：氛围光漂移 + 品牌轨道系统（环上光点运行） */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="animate-hero-drift-a absolute -top-32 left-1/4 h-[500px] w-[500px] rounded-full bg-accent/10 blur-[120px]" />
        <div className="animate-hero-drift-b absolute right-4 top-1/3 h-[450px] w-[450px] rounded-full bg-accent/10 blur-[140px]" />
        <div className="absolute -bottom-40 left-1/2 h-[380px] w-[620px] -translate-x-1/2 rounded-full bg-accent/5 blur-[130px]" />

        {/* 轨道系统：三圈轨道 + 光点反向环绕，内环偏心呼应 logo */}
        <div className="absolute inset-0 hidden items-center justify-center lg:flex">
          <div className="relative h-[880px] w-[880px]">
            <div className="absolute inset-0 rounded-full border border-accent/[0.08]" />
            <div className="absolute -inset-[170px] rounded-full border border-accent/[0.05]" />
            {/* 内环：偏心（向右上偏移），呼应 logo 的点 */}
            <div className="absolute inset-[150px] translate-x-6 -translate-y-4">
              <div className="absolute inset-0 rounded-full border border-accent/[0.11]" />
              <div className="animate-orbit-3 absolute inset-0">
                <span className="absolute left-1/2 top-0 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/70 shadow-[0_0_10px_2px_rgba(0,113,227,0.35)]" />
              </div>
            </div>
            {/* 主轨道光点 */}
            <div className="animate-orbit-1 absolute inset-0">
              <span className="absolute left-1/2 top-0 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_16px_4px_rgba(0,113,227,0.45)]" />
            </div>
            {/* 外轨道光点：反向 */}
            <div className="animate-orbit-2 absolute -inset-[170px]">
              <span className="absolute left-1/2 top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/80 shadow-[0_0_12px_3px_rgba(0,113,227,0.35)]" />
            </div>
          </div>
        </div>
      </div>

      <div className="relative z-10 mx-auto max-w-7xl px-6 lg:px-12">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-14">
          {/* 主张 */}
          <div className="flex flex-col items-start lg:col-span-7">
            <h1 className="mb-6 text-4xl font-semibold leading-[1.25] text-ink sm:text-5xl lg:text-[56px]">
              理解在前，
              <br />
              <span className="text-accent">交易在后。</span>
            </h1>

            <p className="mb-9 max-w-xl text-base leading-relaxed sm:text-lg">
              <span className="font-medium text-ink">把一次性的流量，沉淀为一段会生长的关系。</span>
              <span className="text-ink-muted">
                复购不靠优惠，靠记得和理解每一位客户——在对的时机，递上用心的服务与成交。
              </span>
            </p>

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
                className="inline-flex items-center gap-2 rounded-full border border-canvas-border px-7 py-3.5 text-sm font-medium tracking-wide text-ink-soft transition-all hover:border-accent hover:text-accent"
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
