const FOOTER_NAV = [
  { href: '/#paradigm', label: '新范式' },
  { href: '/#architecture', label: '系统架构' },
  { href: '/#highlights', label: '核心亮点' },
  { href: '/#workflow', label: '运营全程' },
  { href: '/#boundaries', label: '衡量与边界' },
];

/** 独立页面与专栏：与首页锚点分栏分开排布 */
const FOOTER_PAGE_NAV = [
  { href: '/benefits', label: '商家的账' },
  { href: '/solutions', label: '行业方案' },
  { href: '/articles', label: '思考', accent: true },
  { href: '/decks/remo-product-deck.pdf', label: '产品讲解 PDF' },
];

const FOOTER_LEGAL_NAV = [
  { href: '#', label: '服务协议' },
  { href: '#', label: '隐私权承诺' },
];

export default function Footer() {
  return (
    <footer className="w-full border-t border-canvas-border bg-canvas-deep">
      <div className="mx-auto max-w-7xl px-6 py-16 lg:px-12">
        <div className="flex flex-col items-start justify-between gap-8 border-b border-canvas-border pb-10 md:flex-row md:items-center">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span className="text-lg font-medium text-ink">如故 Remo</span>
              <span className="rounded-full border border-canvas-border bg-white px-2.5 py-0.5 font-mono text-xs text-accent">
                Humanist AI
              </span>
            </div>
            <p className="text-xs text-ink-muted sm:text-sm">
              记住每一个具体的你 — 让私域回归人与人之间朴素而真实的共鸣
            </p>
            <p className="font-mono text-[11px] tracking-wider text-ink-muted">
              Remo，取自 <span className="text-accent">Re</span>·memory ——
              再次记起；如同故人重逢，一切如故。
            </p>
          </div>

          <nav
            className="flex flex-wrap items-center gap-x-4 gap-y-3 text-xs text-ink-soft sm:gap-x-5"
            aria-label="页脚导航"
          >
            {FOOTER_NAV.map((item) => (
              <a key={item.label} href={item.href} className="transition-colors hover:text-accent">
                {item.label}
              </a>
            ))}
            <span aria-hidden className="mx-1 h-3 w-px bg-canvas-border" />
            {FOOTER_PAGE_NAV.map((item) => (
              <a
                key={item.label}
                href={item.href}
                className={`transition-colors hover:text-accent ${
                  item.accent ? 'font-medium text-accent' : ''
                }`}
              >
                {item.label}
              </a>
            ))}
            <span aria-hidden className="mx-1 h-3 w-px bg-canvas-border" />
            {FOOTER_LEGAL_NAV.map((item) => (
              <a key={item.label} href={item.href} className="transition-colors hover:text-accent">
                {item.label}
              </a>
            ))}
          </nav>
        </div>

        <div className="flex flex-col items-center justify-between gap-4 pt-8 font-mono text-xs text-ink-muted sm:flex-row">
          <div>© {new Date().getFullYear()} 如故 Remo · 润物细无声</div>
          <div className="flex items-center gap-4">
            <span>严格遵循行业合规与数据安全隔离准则</span>
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            <span>节点静谧运转</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
