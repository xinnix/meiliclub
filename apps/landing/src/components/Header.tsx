const NAV = [
  { href: '#product', label: '产品' },
  { href: '#paradigms', label: '范式' },
  { href: '#trust', label: '边界' },
];

export default function Header() {
  return (
    <header className="fixed inset-x-0 top-0 z-40 border-b border-white/10 bg-night-950/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5 sm:px-6 md:h-16 lg:px-8">
        <a href="/" className="flex items-baseline gap-2.5">
          <span className="text-base font-semibold tracking-tight text-white">千面策 wesale</span>
          <span className="hidden text-xs text-brand-300/80 sm:inline">AI 原生私域系统</span>
        </a>

        <nav className="hidden items-center gap-8 md:flex" aria-label="主导航">
          {NAV.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-sm text-brand-100/70 transition-colors hover:text-white"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <a
          href="#experience"
          className="rounded-lg bg-white px-4 py-1.5 text-sm font-medium text-night-950 transition-colors hover:bg-brand-50 active:scale-95"
        >
          体验入口
        </a>
      </div>
    </header>
  );
}
