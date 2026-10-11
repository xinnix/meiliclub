'use client';

import QrExperienceCard from '@/components/QrExperienceCard';
import { useWechatKf } from '@/hooks/useWechatKf';

/**
 * 每篇文章统一的文末钩子。
 * 公众号版由 dbs-wechat-html 生成时单独附加二维码；
 * landing 版微信内直接唤起客服会话，普通浏览器展示二维码体验卡。
 */
export default function ArticleCta() {
  const { inWechat, openKf } = useWechatKf();

  return (
    <section className="border-t border-canvas-border pt-12">
      <div className="rounded-2xl border border-canvas-border bg-canvas-deep p-8 sm:p-10">
        <p className="font-mono text-xs uppercase tracking-widest text-accent">如故 Remo</p>
        <h2 className="mt-3 text-2xl font-semibold leading-snug text-ink sm:text-3xl">
          群发是旧的私域。
          <br />
          <span className="text-accent">记住每一位客户，是新的私域。</span>
        </h2>
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-ink-soft sm:text-base">
          微信扫码，体验 AI 客服如何有礼有节地接纳第一声垂询，并把上下文记下来；
          之后的每一次对话，都是接着上次聊的。
        </p>
        <div className="mt-8 w-full max-w-xs">
          <QrExperienceCard inWechat={inWechat} onOpen={openKf} variant="finale" />
        </div>
      </div>
    </section>
  );
}
