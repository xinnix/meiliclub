import type { ComponentPropsWithoutRef, ReactNode } from 'react';

type IconProps = ComponentPropsWithoutRef<'svg'>;

/**
 * 内联线性图标集（替代 Material Symbols 字体）。
 * 字体方案在图标缺字时会渲染出英文单词文本，且字体源不可达，故全部手绘为 stroke SVG。
 */

function Svg({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      {children}
    </svg>
  );
}

/** 怀表（原 nest_clock_farsight_analog） */
export function ClockAnalog(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9 2.75h6" />
      <circle cx="12" cy="13.5" r="7.75" />
      <path d="M12 10v3.5l2.5 1.5" />
      <path d="M12 5.75v1" />
    </Svg>
  );
}

/** 圆中人（原 account_circle） */
export function AccountCircle(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.25" />
      <circle cx="12" cy="10" r="2.6" />
      <path d="M6.8 18.2c.9-2.1 2.9-3.4 5.2-3.4s4.3 1.3 5.2 3.4" />
    </Svg>
  );
}

export function ArrowRight(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 12h15" />
      <path d="m13.5 6 6 6-6 6" />
    </Svg>
  );
}

/** 对话气泡（原 chat_bubble_outline） */
export function ChatBubble(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 4.25c-4.7 0-8.25 3.1-8.25 7.1 0 1.8.75 3.4 2 4.65-.2 1.1-.75 2.2-1.7 2.95 1.5.25 3-.1 4.15-.85 1.15.45 2.45.7 3.8.7 4.7 0 8.25-3.1 8.25-7.1S16.7 4.25 12 4.25Z" />
    </Svg>
  );
}

/** 抬起的手掌（原 pan_tool_alt） */
export function HandRaised(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M18 11V6a1.75 1.75 0 0 0-3.5 0v4.5" />
      <path d="M14.5 10V4a1.75 1.75 0 0 0-3.5 0v6" />
      <path d="M11 10.5V6a1.75 1.75 0 0 0-3.5 0v8" />
      <path d="M18 8.25a1.75 1.75 0 0 1 3.5 0V14a7.5 7.5 0 0 1-7.5 7.5h-1.5c-2.5 0-4-.8-5.3-2.1l-3.1-3.1a1.75 1.75 0 0 1 2.47-2.47L7.5 15" />
    </Svg>
  );
}

/** 摊开的书（原 auto_stories） */
export function BookOpen(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.75 4.5h5.5a3.5 3.5 0 0 1 3.5 3.5v12a2.75 2.75 0 0 0-2.75-2.75H2.75Z" />
      <path d="M21.25 4.5h-5.5A3.5 3.5 0 0 0 12 8v12a2.75 2.75 0 0 1 2.75-2.75h6.5Z" />
    </Svg>
  );
}

/** 六瓣花（原 filter_vintage） */
export function FlowerMark(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="2.25" />
      {[0, 60, 120, 180, 240, 300].map((deg) => (
        <ellipse key={deg} cx="12" cy="6.4" rx="1.9" ry="3" transform={`rotate(${deg} 12 12)`} />
      ))}
    </Svg>
  );
}

/** 盾牌对勾（原 verified） */
export function ShieldCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.5 5 6.2v5.05c0 4.6 2.97 8.2 7 9.75 4.03-1.55 7-5.15 7-9.75V6.2L12 3.5Z" />
      <path d="m9.25 12 2 2 3.5-4" />
    </Svg>
  );
}

/** 书页笔记（原 menu_book） */
export function MenuBook(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.75 4.5h5.5a3.5 3.5 0 0 1 3.5 3.5v12a2.75 2.75 0 0 0-2.75-2.75H2.75Z" />
      <path d="M21.25 4.5h-5.5A3.5 3.5 0 0 0 12 8v12a2.75 2.75 0 0 1 2.75-2.75h6.5Z" />
      <path d="M6 8.75h2.5M6 12h2.5M15.5 8.75H18M15.5 12H18" />
    </Svg>
  );
}

/** 盘坐冥想（原 self_improvement） */
export function Meditation(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="4.75" r="1.9" />
      <path d="M12 8.5v4.75" />
      <path d="M12 13.25c-2.4 0-4.3.9-4.3 2.6 0 .55.2 1 .55 1.4" />
      <path d="M12 13.25c2.4 0 4.3.9 4.3 2.6 0 .55-.2 1-.55 1.4" />
      <path d="M12.6 17.25h4.15c1.5 0 2.75.7 3.25 1.85-2.4 1.2-5.1 1.65-8 1.65s-5.6-.45-8-1.65c.5-1.15 1.75-1.85 3.25-1.85h1.3" />
    </Svg>
  );
}

/** 票据（原 receipt_long） */
export function Receipt(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.75 3.75h12.5v16.5l-2.1-1.4-2.05 1.4-2.1-1.4-2.1 1.4-2.05-1.4-2.1 1.4Z" />
      <path d="M9.25 8.5h5.5M9.25 12h5.5M9.25 15.5h3" />
    </Svg>
  );
}

/** 日历（原 calendar_today） */
export function Calendar(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4" y="5.25" width="16" height="15" rx="1.75" />
      <path d="M4 10h16" />
      <path d="M8.25 3v4M15.75 3v4" />
    </Svg>
  );
}

/** 点赞（原 thumb_up） */
export function ThumbUp(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M7.25 10.5v9.75" />
      <path d="M7.25 20.25H5a1.75 1.75 0 0 1-1.75-1.75v-6.5A1.75 1.75 0 0 1 5 10.25h2.25" />
      <path d="M7.25 10.5 11.1 2.9a2.75 2.75 0 0 1 2.65 3.4l-.75 3.2h4.85a1.75 1.75 0 0 1 1.7 2.2l-1.9 7a1.75 1.75 0 0 1-1.7 1.3H7.25" />
    </Svg>
  );
}

/** 证件（原 badge） */
export function BadgeCard(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4.75" y="4.25" width="14.5" height="15.5" rx="1.75" />
      <circle cx="12" cy="10" r="2" />
      <path d="M8.5 16c.7-1.2 2-1.9 3.5-1.9s2.8.7 3.5 1.9" />
      <path d="M8 4.25V2.75M16 4.25V2.75" />
    </Svg>
  );
}

/** 开着的门（原 door_open） */
export function DoorOpen(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13.5 4.25h4.25a1.5 1.5 0 0 1 1.5 1.5v14.5" />
      <path d="M2.75 20.25h18.5" />
      <path d="M13.5 4.8v14.9a.9.9 0 0 1-1.13.87l-5.5-1.4A1.5 1.5 0 0 1 5.75 17.7V6.36a1.5 1.5 0 0 1 1.13-1.45l5.5-1.4a.9.9 0 0 1 1.12.87Z" />
      <path d="M10.4 11.9v1.2" />
    </Svg>
  );
}

/** 人与对勾（原 person_check） */
export function PersonCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="9.5" cy="7.75" r="3.25" />
      <path d="M3.25 20.25c.55-3.2 3.05-5.25 6.25-5.25 1.2 0 2.3.28 3.25.8" />
      <path d="m14.75 16.25 2.25 2.25 4-4.5" />
    </Svg>
  );
}

/** 锁与钟（原 lock_clock） */
export function LockClock(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.25" y="10.75" width="11" height="9.5" rx="1.75" />
      <path d="M5.75 10.75V8.25a3 3 0 0 1 6 0v2.5" />
      <circle cx="17.75" cy="16.75" r="4.5" />
      <path d="M17.75 14.9v1.85l1.3.9" />
    </Svg>
  );
}
