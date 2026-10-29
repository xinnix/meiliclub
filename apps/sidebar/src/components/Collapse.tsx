import { useState, type ReactNode } from 'react';

interface Props {
  title: ReactNode;
  /** 折叠头右侧弱信息（数量/时间等），销售不展开也能扫到 */
  extra?: ReactNode;
  defaultOpen?: boolean;
  /** 受控模式（可选）：传 open 时以外部状态为准（如 ESCALATION 卡「查看会话上下文」联动展开） */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}

/** 白卡折叠组：客户页查询区二级收纳，头 = 箭头 + 标题 + 右侧 meta */
export default function Collapse({
  title,
  extra,
  defaultOpen = false,
  open,
  onOpenChange,
  children,
}: Props) {
  const [innerOpen, setOpen] = useState(defaultOpen);
  const isControlled = open !== undefined;
  const expanded = isControlled ? open : innerOpen;
  const toggle = () => {
    if (isControlled) onOpenChange?.(!expanded);
    else setOpen(!expanded);
  };
  return (
    <section className={`section collapse${expanded ? ' open' : ''}`}>
      <button className="collapse-head" aria-expanded={expanded} onClick={toggle}>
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
      {expanded && <div className="collapse-body">{children}</div>}
    </section>
  );
}
