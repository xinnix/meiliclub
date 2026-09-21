const FOOTER_NAV = [
  { href: '#product', label: '产品' },
  { href: '#paradigms', label: '范式' },
  { href: '#trust', label: '边界' },
  { href: '#experience', label: '体验入口' },
];

export default function Footer() {
  return (
    <footer className="border-t border-white/10 bg-night-950 py-10">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
        <div>
          <p className="text-base font-semibold tracking-tight text-white">千面策 wesale</p>
          <p className="mt-1 text-xs text-brand-200/50">
            AI 原生私域系统 · © {new Date().getFullYear()}
          </p>
        </div>
        <nav
          className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-brand-100/60"
          aria-label="页脚导航"
        >
          {FOOTER_NAV.map((item) => (
            <a key={item.href} href={item.href} className="transition-colors hover:text-white">
              {item.label}
            </a>
          ))}
          <a href="#" className="transition-colors hover:text-white">
            服务协议
          </a>
          <a href="#" className="transition-colors hover:text-white">
            隐私政策
          </a>
        </nav>
      </div>
    </footer>
  );
}
