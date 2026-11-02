'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import Reveal from '@/components/Reveal';
import { MenuBook } from '@/components/icons';
import { useWechatKf } from '@/hooks/useWechatKf';

export default function CtaSection() {
  const { inWechat, openKf } = useWechatKf();

  return (
    <section
      id="experience"
      className="scroll-mt-24 bg-grain relative overflow-hidden bg-canvas py-28 text-center"
    >
      <Reveal className="relative z-10 mx-auto flex max-w-3xl flex-col items-center px-6">
        <span className="mb-3 text-xs uppercase tracking-widest text-accent">
          理解在前 · 交易在后
        </span>
        <h2 className="mb-5 max-w-2xl text-3xl font-semibold leading-tight text-ink sm:text-5xl">
          券会过期，记忆不会。
        </h2>
        <p className="mx-auto mb-10 max-w-xl text-base text-ink-soft sm:text-lg">
          微信扫码，体验 AI
          客服如何有礼有节地接纳你的第一声垂询，或直接逛逛小程序商城；若在微信内浏览本页，亦可顺畅入局。
        </p>

        <div className="w-full max-w-sm">
          <QrExperienceCard inWechat={inWechat} onOpen={openKf} variant="finale" />
        </div>

        <a
          href="/decks/remo-product-deck.pdf"
          download
          className="group mt-8 inline-flex items-center gap-2 rounded-full border border-ink/15 px-5 py-2.5 text-sm text-ink-muted transition-colors hover:border-accent hover:text-accent"
        >
          <MenuBook className="h-4 w-4 transition-transform group-hover:-translate-y-0.5" />
          下载《产品讲解》PDF · 15 页
        </a>
      </Reveal>
    </section>
  );
}
