import { useState } from 'react';

/** 风险要点判定（从严）：过敏原/成分禁忌/孕产相关——只做视觉强调，误判不丢信息 */
const RISK_RE = /过敏|不耐受|忌口|禁忌|不能吃|不能碰|雷区|孕|哺乳|备孕|产后/;

/** 画像段落 → 要点行：生成段内以分号/句号/换行区分主题，按此拆分；拆不开则整段一条 */
function splitPoints(summary: string): string[] {
  const parts = summary
    .split(/[；;\n。]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [summary.trim()];
}

/** 首页默认只保留 1 条要点（风险置顶），其余折叠，手动展开 */
const VISIBLE_POINTS = 1;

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

/**
 * 画像区（身份卡内，单源）：画像段落的分层展示，纯只读。
 * 拆要点行——风险要点（过敏/禁忌/孕产）红色置顶，首页默认只保留 1 条，其余折叠展开；
 * 拆不开的老数据降级为整段 clamp。画像由服务端随咨询/下单事件自动更新，无手动入口。
 */
export default function ProfileBrief({ profileSummary }: { profileSummary: string | null }) {
  const [expanded, setExpanded] = useState(false);

  const points = profileSummary ? splitPoints(profileSummary) : [];
  const ranked = [
    ...points.filter((p) => RISK_RE.test(p)),
    ...points.filter((p) => !RISK_RE.test(p)),
  ];
  const shown = expanded ? ranked : ranked.slice(0, VISIBLE_POINTS);
  // 拆不开的长段落（老数据一整句）：降级为整段 clamp，不出要点行
  const asParagraph = points.length === 1 && points[0].length > 90;

  return (
    <div className="cx-profile">
      {profileSummary ? (
        asParagraph ? (
          <p className={`cx-profile-para${expanded ? ' open' : ''}`}>{profileSummary}</p>
        ) : (
          <ul className="cx-points">
            {shown.map((p, i) => (
              <li key={i} className={`cx-point${RISK_RE.test(p) ? ' risk' : ''}`}>
                {p}
              </li>
            ))}
          </ul>
        )
      ) : (
        <p className="ghost">暂无画像：随客户咨询/下单自动生成</p>
      )}
      {profileSummary && ranked.length > VISIBLE_POINTS && (
        <button
          className={`link cx-points-toggle${expanded ? ' open' : ''}`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起' : `展开其余 ${ranked.length - VISIBLE_POINTS} 条`}
          <ToggleChevron />
        </button>
      )}
      {profileSummary && asParagraph && (
        <button
          className={`link cx-points-toggle${expanded ? ' open' : ''}`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起' : '展开全部'}
          <ToggleChevron />
        </button>
      )}
    </div>
  );
}
