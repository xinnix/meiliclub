'use client';

import { useEffect, useState } from 'react';
import { useWechatKf } from '@/hooks/useWechatKf';
import LogoMark from '@/components/LogoMark';

/** 首页内锚点分栏：思考/企业主页是独立页面，不与分栏混排 */
const SECTION_NAV = [
  { href: '/#personas', label: '看懂如故' },
  { href: '/#paradigm', label: '新范式' },
  { href: '/#architecture', label: '系统架构' },
  { href: '/#highlights', label: '核心亮点' },
  { href: '/#workflow', label: '运营全程' },
  { href: '/#boundaries', label: '衡量与边界' },
];

/** 独立页面导航：思考为内容专栏 */
const PAGE_NAV = [{ href: '/articles', label: '思考', accent: true }];

export default function Header() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showCta, setShowCta] = useState(false);
  const [atExperience, setAtExperience] = useState(false);
  const { inWechat, openKf } = useWechatKf();

  // 开抽屉时锁定 body 滚动
  useEffect(() => {
    document.body.style.overflow = drawerOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [drawerOpen]);

  // Esc 关闭
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  // 滚过首屏后显现「在线咨询」:桌面端全程可见的转化位
  useEffect(() => {
    const onScroll = () => setShowCta(window.scrollY > window.innerHeight);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // 「在线咨询」进入转化终点区(#experience)后隐去，避免与区内 CTA 双主按钮
  useEffect(() => {
    const el = document.getElementById('experience');
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setAtExperience(entry.isIntersecting), {
      threshold: 0.15,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const consult = () => {
    if (inWechat) {
      openKf();
      return;
    }
    document.getElementById('experience')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <header className="sticky top-0 z-40 border-b border-canvas-border bg-canvas/90 backdrop-blur-md transition-all">
      <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6 lg:px-12">
        {/* 品牌铭牌 */}
        <a href="/" className="group flex items-center gap-3">
          <LogoMark className="h-10 w-10 transition-transform group-hover:scale-105" />
          <div className="flex flex-col">
            <div className="flex items-baseline gap-2">
              <span className="text-xl font-semibold text-ink">如故</span>
              <span
                className="font-mono text-xs font-medium tracking-widest text-accent"
                title="Remo = Re·memory，再次记起"
              >
                Remo
              </span>
            </div>
            <span className="flex items-center gap-2 text-xs tracking-wider text-ink-muted">
              AI 原生私域运营系统
              {/* 词源：Remo = Re·memory，再次记起（大屏常显，窄屏避让） */}
              <span className="hidden items-center gap-2 xl:inline-flex">
                <span aria-hidden className="h-3 w-px bg-canvas-border" />
                <span className="font-mono tracking-widest">
                  <span className="text-accent">Re</span>·memory，再次记起
                </span>
              </span>
            </span>
          </div>
        </a>

        <nav
          className="hidden items-center gap-7 text-sm tracking-wide text-ink-soft md:flex"
          aria-label="主导航"
        >
          {SECTION_NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="py-1 transition-colors hover:text-accent"
            >
              {item.label}
            </a>
          ))}
          <span aria-hidden className="h-4 w-px bg-canvas-border" />
          {PAGE_NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              {...(item.href.startsWith('http')
                ? { target: '_blank', rel: 'noopener noreferrer' }
                : {})}
              className={`py-1 transition-colors hover:text-accent ${
                item.accent ? 'font-medium text-accent' : ''
              }`}
            >
              {item.label}
            </a>
          ))}
        </nav>

        {/* 桌面端转化位：滚过首屏后显现的 pill 主 CTA */}
        <a
          href="#experience"
          onClick={(e) => {
            e.preventDefault();
            consult();
          }}
          className={`hidden md:inline-flex h-11 items-center rounded-full px-6 text-sm font-medium tracking-wide transition-all duration-300 ${
            showCta && !atExperience
              ? 'bg-accent text-canvas shadow-card translate-y-0'
              : 'pointer-events-none invisible opacity-0 -translate-y-1'
          }`}
        >
          在线咨询
        </a>

        {/* 移动端汉堡：md 以下唯一导航入口 */}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="打开导航"
          aria-expanded={drawerOpen}
          className="flex h-11 w-11 items-center justify-center rounded-full text-ink transition-colors hover:text-accent md:hidden"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
      </div>

      {/* 移动端下拉抽屉：顶部落下，点遮罩/Esc/链接关闭 */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="导航菜单"
        >
          <div
            className="absolute inset-0 bg-ink/40 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="absolute inset-x-0 top-0 border-b border-canvas-border bg-canvas shadow-card-lg">
            <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6">
              <div className="flex items-center gap-3">
                <LogoMark className="h-10 w-10" />
                <span className="text-xl font-semibold text-ink">如故</span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="关闭导航"
                className="flex h-11 w-11 items-center justify-center rounded-full text-ink transition-colors hover:text-accent"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <nav className="flex flex-col px-6 pb-10 pt-2" aria-label="移动导航">
              {SECTION_NAV.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setDrawerOpen(false)}
                  className="border-b border-canvas-border py-3.5 text-base text-ink-soft transition-colors hover:text-accent"
                >
                  {item.label}
                </a>
              ))}
              <span aria-hidden className="my-2 h-px bg-canvas-border" />
              {PAGE_NAV.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setDrawerOpen(false)}
                  className="border-b border-canvas-border py-3.5 text-base font-medium text-accent transition-colors hover:text-accent-light"
                >
                  {item.label}
                </a>
              ))}
              <a
                href="#experience"
                onClick={(e) => {
                  e.preventDefault();
                  setDrawerOpen(false);
                  consult();
                }}
                className="mt-6 inline-flex items-center justify-center gap-2 rounded-full bg-accent px-6 py-3.5 text-sm font-medium tracking-wide text-canvas transition-colors hover:bg-accent-light"
              >
                在线咨询
              </a>
              <a
                href="/solutions"
                onClick={() => setDrawerOpen(false)}
                className="mt-2.5 inline-flex items-center justify-center gap-2 rounded-full bg-accent-tint px-6 py-3.5 text-sm font-medium tracking-wide text-accent transition-colors hover:bg-[#dcebff]"
              >
                查看行业案例
              </a>
            </nav>
          </div>
        </div>
      )}
    </header>
  );
}
