'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import { useWechatKf } from '@/hooks/useWechatKf';

export default function HeroSection() {
  const { inWechat, openKf } = useWechatKf();

  return (
    <section className="relative overflow-hidden bg-night-950 pb-20 pt-32 text-white md:pb-28 md:pt-44">
      {/* 氛围层：顶部品牌光晕 + 细制图网格（理解是一部逐渐变厚的档案，蓝图是它的隐喻） */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute inset-x-0 top-0 h-[480px] bg-[radial-gradient(60%_100%_at_50%_0%,rgba(37,99,235,0.28),transparent_70%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.04)_1px,transparent_1px)] [background-size:56px_56px] [mask-image:radial-gradient(ellipse_75%_65%_at_50%_35%,black_30%,transparent_78%)]" />
      </div>

      <div className="relative mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
        <div className="grid items-center gap-14 lg:grid-cols-[1.25fr_1fr] lg:gap-20">
          {/* 主张 */}
          <div>
            <p className="animate-fade-in-up font-mono text-xs tracking-[0.25em] text-brand-300/90 opacity-0">
              千面策 wesale · AI 原生私域系统
            </p>
            <h1 className="animate-fade-in-up mt-6 text-5xl font-semibold leading-[1.15] tracking-tight text-white opacity-0 [animation-delay:80ms] md:text-7xl">
              理解在前<span className="hang-punct">，</span>
              <br />
              交易在后<span className="hang-punct">。</span>
            </h1>
            <p className="animate-fade-in-up mt-7 max-w-xl text-base leading-relaxed text-brand-100/85 opacity-0 [animation-delay:160ms] md:text-lg">
              千面策 wesale 是面向电商与私域商家的 AI 原生私域系统：在顾客授权下，用 AI
              持续理解顾客、服务顾客，并在合适的时机完成交易。
            </p>

            <div className="animate-fade-in-up mt-10 flex flex-col gap-4 opacity-0 [animation-delay:240ms] sm:flex-row sm:items-center">
              {inWechat ? (
                <button
                  onClick={openKf}
                  className="inline-flex h-12 items-center justify-center rounded-lg bg-white px-7 text-base font-medium text-night-950 transition-colors hover:bg-brand-50 active:scale-[0.98]"
                >
                  立即体验 AI 接待
                </button>
              ) : (
                <a
                  href="#product"
                  className="inline-flex h-12 items-center justify-center rounded-lg bg-white px-7 text-base font-medium text-night-950 transition-colors hover:bg-brand-50 active:scale-[0.98]"
                >
                  了解产品能力
                </a>
              )}
              <a
                href="#shift"
                className="inline-flex h-12 items-center px-2 text-base font-medium text-brand-200 transition-colors hover:text-white"
              >
                先看这条公式 →
              </a>
            </div>

            <p className="animate-fade-in-up mt-9 text-xs leading-relaxed text-brand-200/70 opacity-0 [animation-delay:320ms] md:text-sm">
              微信客服 AI 全自动接待 · 企微侧边栏销售 Copilot · 会员积分与活码归因
            </p>
          </div>

          {/* 体验入口卡 */}
          <div className="animate-fade-in-up mx-auto w-full max-w-sm opacity-0 [animation-delay:320ms] lg:mx-0 lg:justify-self-end">
            <QrExperienceCard inWechat={inWechat} onOpen={openKf} />
          </div>
        </div>
      </div>
    </section>
  );
}
