import { useState, type ReactNode } from 'react';

interface Props {
  title: ReactNode;
  /** 折叠头右侧弱信息（数量/时间等），销售不展开也能扫到 */
  extra?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** 白卡折叠组：客户 Tab 查询区二级收纳，头 = 箭头 + 标题 + 右侧 meta */
export default function Collapse({ title, extra, defaultOpen = false, children }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`section collapse${open ? ' open' : ''}`}>
      <button className="collapse-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
        <span className="collapse-title">{title}</span>
        {extra != null && <span className="collapse-extra">{extra}</span>}
      </button>
      {open && <div className="collapse-body">{children}</div>}
    </section>
  );
}
