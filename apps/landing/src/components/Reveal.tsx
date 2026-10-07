'use client';

import { useEffect, useRef, useState } from 'react';

type Props = {
  children: React.ReactNode;
  /** 附加到容器的类名（承接原布局类：grid / flex / col-span 等） */
  className?: string;
  /** stagger：进入视口时直接子项依次浮现，而非容器整体 */
  stagger?: boolean;
  /** 容器标签：包裹列表语义元素时用（如 as="ol" 直接承接原 ol 的类与子项） */
  as?: 'div' | 'ol' | 'ul';
};

/**
 * 滚动渐入容器：进入视口时上浮显现，一次性触发。
 * stagger 模式下由 CSS nth-child 控制子项交错延迟（见 globals.css）。
 * 首屏内容不要用本组件（保证 LCP 即时渲染）。
 */
export default function Reveal({ children, className = '', stagger = false, as = 'div' }: Props) {
  const ref = useRef<HTMLElement>(null);
  const [revealed, setRevealed] = useState(false);
  const Tag = as;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 环境不支持 IO 时直接显示，内容不可缺席
    if (typeof IntersectionObserver === 'undefined') {
      setRevealed(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setRevealed(true);
          io.disconnect();
        }
      },
      // 底部预留 12% 缓冲：内容露出一线即触发，不等整块进入
      { rootMargin: '0px 0px -12% 0px', threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Tag
      ref={ref as never}
      data-revealed={revealed || undefined}
      className={stagger ? `reveal-stagger ${className}` : `reveal-item ${className}`}
    >
      {children}
    </Tag>
  );
}
