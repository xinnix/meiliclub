/** 内层手风琴节头：label + 右对齐 meta + chevron，整行可点（客户动态记忆四节与身份卡画像节共用） */
export default function SubHead({
  label,
  meta,
  open,
  onClick,
}: {
  label: string;
  meta?: string;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button className={`cx-sub-head${open ? ' open' : ''}`} aria-expanded={open} onClick={onClick}>
      <span className="cx-label">{label}</span>
      {meta && <span className="cx-record-meta">{meta}</span>}
      <svg
        className="cx-sub-chevron"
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
    </button>
  );
}
