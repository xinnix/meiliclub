'use client';

import { useRef, useState } from 'react';

/**
 * 「商家的账」演示视频（intro-video v9）：替老板把账算清楚的那支片子。
 * 播放器结构与 HeroSection 的介绍视频同款（poster 图层固定封面 + 点击播放）。
 */
export default function RoiVideo() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoStarted, setVideoStarted] = useState(false);

  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="shadow-card-lg relative overflow-hidden rounded-2xl border border-canvas-border bg-canvas-deep">
        <video
          ref={videoRef}
          src="/videos/remo-roi.mp4"
          poster="/videos/remo-roi-poster.jpg"
          controls
          playsInline
          preload="metadata"
          aria-label="如故 Remo 商家的账：替一家美妆小店把账算清楚"
          className="aspect-video w-full"
          onPlay={() => setVideoStarted(true)}
        />
        {/* 封面覆盖层：Chromium 预载后会用视频首帧盖掉 poster 属性，故用图层固定封面 */}
        {!videoStarted && (
          <button
            type="button"
            aria-label="播放商家的账演示视频"
            onClick={() => videoRef.current?.play()}
            className="group absolute inset-0 flex items-center justify-center"
          >
            <img
              src="/videos/remo-roi-poster.jpg"
              alt=""
              className="absolute inset-0 h-full w-full object-cover"
            />
            <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-accent/95 opacity-100 shadow-card-lg transition-opacity duration-200 lg:opacity-0 lg:group-hover:opacity-100">
              <svg viewBox="0 0 24 24" className="ml-1 h-6 w-6 fill-canvas">
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          </button>
        )}
      </div>
      <p className="mt-3 text-center font-mono text-xs tracking-widest text-ink-muted">
        50 秒视频 · 替你把账算一遍
      </p>
    </div>
  );
}
