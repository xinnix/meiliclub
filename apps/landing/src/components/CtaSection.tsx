'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import { useWechatKf } from '@/hooks/useWechatKf';

export default function CtaSection() {
  const { inWechat, openKf } = useWechatKf();

  return (
    <section
      id="experience"
      className="relative overflow-hidden bg-night-950 py-24 text-white md:py-32"
    >
      {/* 与 Hero 呼应的光晕，收束全页 */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute inset-x-0 bottom-0 h-[420px] bg-[radial-gradient(60%_100%_at_50%_100%,rgba(37,99,235,0.24),transparent_70%)]" />
      </div>

      <div className="relative mx-auto max-w-2xl px-5 text-center sm:px-6">
        <p className="font-serif text-xl text-brand-200 md:text-2xl">理解在前，交易在后。</p>
        <h2 className="mt-6 text-3xl font-semibold tracking-tight md:text-4xl">
          现在，让它开始理解你的顾客。
        </h2>
        <p className="mt-4 text-sm leading-relaxed text-brand-100/75 md:text-base">
          微信扫码，AI 客服现场接待你的第一条咨询；微信内打开本页，可直接进入会话。
        </p>

        <div className="mx-auto mt-10 max-w-xs">
          <QrExperienceCard inWechat={inWechat} onOpen={openKf} />
        </div>
      </div>
    </section>
  );
}
