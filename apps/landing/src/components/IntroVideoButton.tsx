'use client';

import { useEffect, useState } from 'react';

/**
 * 首屏视频入口：一行轻量按钮（播放圆钮 + 文字），点击后全屏遮罩播放。
 * 视频源只在打开时渲染（关闭即卸载、停止播放），不点击零流量。
 */
export default function IntroVideoButton() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group -ml-2 mt-6 inline-flex items-center gap-3 rounded-full py-2 pr-5 pl-2 transition-colors hover:bg-parchment-deep"
      >
        <span
          aria-hidden
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-olive transition-transform group-hover:scale-105"
        >
          <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4 fill-parchment">
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
        <span className="text-sm text-espresso-soft transition-colors group-hover:text-espresso">
          <span className="font-medium">80 秒视频</span>
          <span className="text-espresso-muted">，看懂如故 Remo</span>
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="系统整体介绍视频"
          className="fixed inset-0 z-50 flex items-center justify-center bg-espresso/85 p-4 backdrop-blur-sm sm:p-8"
          onClick={() => setOpen(false)}
        >
          <div className="w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3">
              <span className="font-mono text-xs tracking-widest text-parchment/80">
                如故 Remo · 系统整体介绍
              </span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭视频"
                className="px-2 py-1 font-mono text-xl leading-none text-parchment/80 transition-colors hover:text-parchment"
              >
                ×
              </button>
            </div>
            <video
              src="/videos/remo-intro.mp4"
              controls
              autoPlay
              playsInline
              className="shadow-editorial-lg aspect-video w-full rounded-pebble border border-parchment/20 bg-black"
            />
          </div>
        </div>
      )}
    </>
  );
}
