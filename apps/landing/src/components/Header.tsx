'use client';

import Image from 'next/image';

const NAV = [
  { href: '/#paradigm', label: '新范式' },
  { href: '/#architecture', label: '系统架构' },
  { href: '/#highlights', label: '核心亮点' },
  { href: '/#workflow', label: '运营全程' },
  { href: '/#boundaries', label: '衡量与边界' },
];

export default function Header() {
  return (
    <header className="sticky top-0 z-40 border-b border-parchment-border bg-parchment/90 backdrop-blur-md transition-all">
      <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6 lg:px-12">
        {/* 品牌铭牌 */}
        <a href="/" className="group flex items-center gap-3.5">
          <Image
            src="/logo-mark.png"
            alt="如故 Remo"
            width={40}
            height={40}
            className="h-10 w-10 object-contain transition-transform group-hover:scale-105"
          />
          <div className="flex flex-col">
            <div className="flex items-baseline gap-2">
              <span className="font-serif text-xl font-medium tracking-tight text-espresso">
                如故
              </span>
              <span className="font-mono text-xs font-medium tracking-widest text-olive">Remo</span>
            </div>
            <span className="text-[11px] tracking-wider text-espresso-muted">
              AI 原生私域运营系统
            </span>
          </div>
        </a>

        <nav
          className="hidden items-center gap-8 text-[14px] tracking-wide text-espresso-soft md:flex"
          aria-label="主导航"
        >
          {NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="py-1 transition-colors hover:text-terracotta"
            >
              {item.label}
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}
