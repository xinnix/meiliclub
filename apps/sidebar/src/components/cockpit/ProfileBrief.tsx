import { useState } from 'react';
import type { ProfilePoint } from '../../api/profile';
import { relativeTime } from '../../lib/reltime';

/** 风险要点判定（从严）：过敏原/成分禁忌/孕产相关——只做视觉强调，误判不丢信息 */
const RISK_RE = /过敏|不耐受|忌口|禁忌|不能吃|不能碰|雷区|孕|哺乳|备孕|产后/;

/**
 * 画像区（身份卡内，单源）：概览 + 要点条目两层，纯只读。
 * 默认=概览总结（一段连续的话，3 行内读完）；展开=全部画像条目（每条带形成时间 + 权重指示）。
 * 排序：风险置顶 → 形成时间新→旧（同轮生成保持 LLM 重要性序）。
 * 无条目数据（存量未重生成）时降级为仅概览段落 + 展开全文。
 */
export default function ProfileBrief({
  profileSummary,
  points,
}: {
  profileSummary: string | null;
  points: ProfilePoint[];
}) {
  const [expanded, setExpanded] = useState(false);

  const ranked = [...points].sort((a, b) => {
    const ra = RISK_RE.test(a.text) ? 1 : 0;
    const rb = RISK_RE.test(b.text) ? 1 : 0;
    if (ra !== rb) return rb - ra;
    return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; // at 新→旧，同轮保持原序
  });
  const hasPoints = ranked.length > 0;

  return (
    <div className="cx-profile">
      {profileSummary ? (
        <>
          <p className={`cx-profile-para${!hasPoints && expanded ? ' open' : ''}`}>
            {profileSummary}
          </p>
          {hasPoints && expanded && (
            <ul className="cx-points">
              {ranked.map((p, i) => (
                <li key={i} className={`cx-point-item${RISK_RE.test(p.text) ? ' risk' : ''}`}>
                  <div className="cx-point">{p.text}</div>
                  <div className="cx-point-meta">
                    <span>形成于 {relativeTime(p.at)}</span>
                    {(p.weight ?? 3) >= 4 && (
                      <span
                        className={`memory-weight${p.weight === 5 ? ' risk' : ''}`}
                        title={`重要性 ${p.weight}/5`}
                      >
                        <i aria-hidden />
                        {p.weight === 5 ? '红线' : '重要'}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="ghost">暂无画像：随客户咨询/下单自动生成</p>
      )}
      {profileSummary && (hasPoints || profileSummary.length > 90) && (
        <button
          className={`link cx-points-toggle${expanded ? ' open' : ''}`}
          onClick={() => setExpanded(!expanded)}
        >
          {hasPoints
            ? expanded
              ? '收起画像条目'
              : `展开画像条目（${ranked.length}）`
            : expanded
              ? '收起'
              : '展开全部'}
          <ToggleChevron />
        </button>
      )}
    </div>
  );
}

/** 收展 chevron（展开其余 N 条 / 展开全部按钮尾部） */
function ToggleChevron() {
  return (
    <svg
      className="cx-toggle-chevron"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}
