'use client';

import { useRef, useState } from 'react';

import { ArrowRight, Receipt } from '@/components/icons';

export default function HeroSection() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoStarted, setVideoStarted] = useState(false);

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
        <div className="grid grid-cols-1 items-stretch gap-12 lg:grid-cols-12 lg:gap-14">
          {/* 主张 */}
          <div className="flex flex-col items-start lg:col-span-6 lg:justify-between">
            <h1 className="mb-6 text-4xl font-semibold leading-[1.25] text-ink sm:text-5xl lg:text-[56px]">
              <span className="text-accent">理解在前</span>，
              <br />
              交易在后。
            </h1>

            <p className="mb-5 max-w-xl text-base leading-relaxed sm:text-lg">
              <span className="font-medium text-ink">把一次性的流量，沉淀为一段会生长的关系。</span>
              <span className="text-ink-soft">
                复购不靠优惠，靠记得和理解每一位客户——在对的时机，递上用心的服务与成交。
              </span>
            </p>

            <p className="mb-9 font-mono text-xs tracking-wider text-ink-soft">
              微信客服 AI 接待 · 企微智能副驾 · 小程序会员运营 —— 跑在商家自有的微信生态里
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
                <span>算一笔商家的账</span>
              </a>
            </div>
          </div>

          {/* 介绍视频：首屏右侧直接可播；上下端与左栏对齐 */}
          <div className="flex justify-center lg:col-span-6 lg:justify-end">
            <div className="flex w-full max-w-2xl flex-col justify-between">
              <div className="shadow-card-lg relative overflow-hidden rounded-2xl border border-canvas-border bg-canvas-deep">
                <video
                  ref={videoRef}
                  src="/videos/remo-intro.mp4"
                  poster="/videos/remo-title-card.jpg"
                  controls
                  playsInline
                  preload="metadata"
                  aria-label="如故 Remo 系统整体介绍视频"
                  className="aspect-video w-full"
                  onPlay={() => setVideoStarted(true)}
                />
                {/* 封面覆盖层：Chromium 预载后会用视频首帧盖掉 poster 属性，故用图层固定封面 */}
                {!videoStarted && (
                  <button
                    type="button"
                    aria-label="播放介绍视频"
                    onClick={() => videoRef.current?.play()}
                    className="group absolute inset-0 flex items-center justify-center"
                  >
                    <img
                      src="/videos/remo-title-card.jpg"
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                    <div
                      aria-hidden
                      className="absolute inset-0 bg-gradient-to-t from-ink/30 via-ink/10 to-ink/5"
                    />
                    <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-accent/95 shadow-card-lg transition-transform duration-200 group-hover:scale-105">
                      <svg viewBox="0 0 24 24" className="ml-1 h-6 w-6 fill-canvas">
                        <path d="M8 5v14l11-7z" />
                      </svg>
                    </span>
                  </button>
                )}
              </div>
              <p className="mt-3 text-center font-mono text-xs tracking-widest text-ink-muted">
                90 秒视频 · 看懂如故 Remo
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
