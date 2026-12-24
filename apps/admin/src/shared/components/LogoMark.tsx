/**
 * 品牌标：圆角方容器 + 品牌紫对角渐变 + 白色轨道环与点。
 * 「环 = 长期记忆的循环，点 = 环上的用户」——系统始终围绕用户运转。
 */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 96 96"
      width={size}
      height={size}
      role="img"
      aria-label="美丽俱乐部"
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id="meiliclub-mark-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#9474E8" />
          <stop offset="1" stopColor="#6E4BC4" />
        </linearGradient>
      </defs>
      <rect width="96" height="96" rx="22" fill="url(#meiliclub-mark-gradient)" />
      <circle cx="46" cy="50" r="19" fill="none" stroke="#fff" strokeWidth="7" />
      <circle cx="52.5" cy="43.5" r="6" fill="#fff" />
    </svg>
  );
}
