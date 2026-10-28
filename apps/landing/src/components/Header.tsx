'use client';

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

/** 独立页面导航：思考为内容专栏，企业主页为外链 */
const PAGE_NAV = [
  { href: '/articles', label: '思考', accent: true },
  { href: 'https://classmaster.cn', label: '企业主页' },
];

export default function Header() {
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
            <span className="flex items-center gap-2 text-[11px] tracking-wider text-ink-muted">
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
          className="hidden items-center gap-7 text-[14px] tracking-wide text-ink-soft md:flex"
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
      </div>
    </header>
  );
}
