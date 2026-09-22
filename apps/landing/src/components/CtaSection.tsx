'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import { useWechatKf } from '@/hooks/useWechatKf';

export default function CtaSection() {
  const { inWechat, openKf } = useWechatKf();

  return (
    <section className="bg-grain relative overflow-hidden bg-parchment py-28 text-center">
      <div className="relative z-10 mx-auto flex max-w-3xl flex-col items-center px-6">
        <span className="mb-3 font-serif text-xs uppercase tracking-widest text-terracotta">
          理解在前 · 交易在后
        </span>
        <h2 className="mb-5 max-w-2xl font-serif text-3xl font-normal leading-tight tracking-tight text-espresso sm:text-5xl">
          把优惠券退居二线，让信任、记忆和时机成为新的私域货币。
        </h2>
        <p className="mx-auto mb-10 max-w-xl font-serif text-base text-espresso-muted sm:text-lg">
          微信扫码，体验 AI 客服如何有礼有节地接纳你的第一声垂询；若在微信内浏览本页，亦可顺畅入局。
        </p>

        <div className="w-full max-w-xs">
          <QrExperienceCard inWechat={inWechat} onOpen={openKf} variant="finale" />
        </div>
      </div>
    </section>
  );
}
