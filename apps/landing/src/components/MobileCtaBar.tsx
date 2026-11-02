'use client';

import { useEffect, useState } from 'react';
import { useWechatKf } from '@/hooks/useWechatKf';

/**
 * 移动端悬浮 CTA 条：左「回顶」右「在线咨询」。
 * 微信内走企微客服接洽（openKf）；普通浏览器滚动到收尾体验区（#experience）。
 */
export default function MobileCtaBar() {
  const { inWechat, openKf } = useWechatKf();
  const [showTop, setShowTop] = useState(false);
  const [barHidden, setBarHidden] = useState(false);

  // 滚过一屏后浮现「回顶」，平滑滚动交由全局 CSS，reduced-motion 下自动降级为瞬跳
  useEffect(() => {
    const onScroll = () => {
      setShowTop(window.scrollY > window.innerHeight);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // 到达体验区后整条淡出:收尾卡自带转化件,悬浮条退场
  useEffect(() => {
    const target = document.getElementById('experience');
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setBarHidden(entry.isIntersecting), {
      threshold: 0.15,
    });
    io.observe(target);
    return () => io.disconnect();
  }, []);

  const toTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const consult = () => {
    if (inWechat) {
      openKf();
      return;
    }
    document.getElementById('experience')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div
      className={`fixed inset-x-0 bottom-0 z-40 border-t border-canvas-border bg-canvas/90 backdrop-blur-md transition-opacity duration-300 md:hidden ${
        barHidden ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-6 py-3">
        <button
          type="button"
          onClick={toTop}
          aria-label="回到顶部"
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-canvas-border bg-white text-ink-soft transition-opacity duration-300 hover:text-accent ${
            showTop ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>

        <a
          href="#experience"
          onClick={(e) => {
            e.preventDefault();
            consult();
          }}
          className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-accent px-6 text-sm font-medium tracking-wide text-canvas transition-colors hover:bg-accent-light"
        >
          在线咨询
        </a>
      </div>
      {/* iOS 安全区：Home 指示条不遮挡 */}
      <div className="bg-canvas/90" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} />
    </div>
  );
}
